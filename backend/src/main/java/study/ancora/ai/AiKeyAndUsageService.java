package study.ancora.ai;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.error.ApiProblemException;

/**
 * Gestione chiavi BYOK cifrate AES-256-GCM (F-40, F-41, NF-04) e registro d'uso senza testo (F-47, NF-12).
 */
@Service
public class AiKeyAndUsageService {

    private static final Logger log = LoggerFactory.getLogger(AiKeyAndUsageService.class);
    private static final List<String> FALLBACK_PROVIDER_ORDER = List.of("openrouter", "openai", "anthropic");

    private final JdbcTemplate jdbcTemplate;
    private final UserSettingsRepository settingsRepository;
    private final EncryptionService encryptionService;
    private final Clock clock;
    private final Map<String, AiProvider> providersById;

    public AiKeyAndUsageService(
            JdbcTemplate jdbcTemplate,
            UserSettingsRepository settingsRepository,
            EncryptionService encryptionService,
            List<AiProvider> providers,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.settingsRepository = settingsRepository;
        this.encryptionService = encryptionService;
        this.clock = clock;

        Map<String, AiProvider> map = new LinkedHashMap<>();
        for (AiProvider p : providers) {
            map.put(p.providerId(), p);
        }
        this.providersById = Map.copyOf(map);
    }

    @Transactional(readOnly = true)
    public AiDtos.AiKeysListResponse listKeys(UUID userId) {
        List<AiDtos.ApiKeyResponse> keys = jdbcTemplate.query(
                "SELECT provider, last4, verified_at, updated_at FROM api_keys WHERE user_id = ? ORDER BY provider ASC",
                (rs, rowNum) -> new AiDtos.ApiKeyResponse(
                        rs.getString("provider"),
                        rs.getString("last4"),
                        rs.getTimestamp("verified_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                userId
        );
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);
        return new AiDtos.AiKeysListResponse(
                keys,
                settings != null ? settings.getDefaultProvider() : null,
                settings != null ? settings.getDefaultModel() : null
        );
    }

    @Transactional
    public AiDtos.ApiKeyResponse saveAndVerifyKey(UUID userId, String rawProvider, String rawApiKey) {
        AiProvider provider = requireProvider(rawProvider);
        String cleanKey = rawApiKey == null ? "" : rawApiKey.trim();
        if (cleanKey.length() < 8) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-ai-key",
                    "Chiave API non valida",
                    "Inserisci una chiave API completa per " + provider.displayName() + "."
            );
        }

        provider.verifyKey(cleanKey);

        String last4 = cleanKey.substring(cleanKey.length() - 4);
        EncryptionService.EncryptedPayload enc = encryptionService.encrypt(cleanKey);
        Instant now = Instant.now(clock);
        Timestamp ts = Timestamp.from(now);

        jdbcTemplate.update(
                """
                INSERT INTO api_keys (id, user_id, provider, key_ciphertext, key_nonce, last4, verified_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (user_id, provider) DO UPDATE
                    SET key_ciphertext = EXCLUDED.key_ciphertext,
                        key_nonce = EXCLUDED.key_nonce,
                        last4 = EXCLUDED.last4,
                        verified_at = EXCLUDED.verified_at,
                        updated_at = EXCLUDED.updated_at
                """,
                UUID.randomUUID(),
                userId,
                provider.providerId(),
                enc.ciphertext(),
                enc.nonce(),
                last4,
                ts,
                ts,
                ts
        );

        UserSettingsEntity settings = settingsRepository.findById(userId).orElseGet(() -> {
            UserSettingsEntity s = new UserSettingsEntity();
            s.setUserId(userId);
            return s;
        });
        if (settings.getDefaultProvider() == null || settings.getDefaultProvider().isBlank()) {
            settings.setDefaultProvider(provider.providerId());
            settings.setDefaultModel(provider.defaultModel());
            settings.setUpdatedAt(now);
            settingsRepository.save(settings);
        }

        log.info("Stored encrypted BYOK key userId={} provider={}", userId, provider.providerId());
        return new AiDtos.ApiKeyResponse(provider.providerId(), last4, now, now);
    }

    @Transactional
    public void deleteKey(UUID userId, String rawProvider) {
        AiProvider provider = requireProvider(rawProvider);
        int affected = jdbcTemplate.update(
                "DELETE FROM api_keys WHERE user_id = ? AND provider = ?",
                userId,
                provider.providerId()
        );
        if (affected == 0) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "ai-key-not-found",
                    "Chiave non trovata",
                    "Nessuna chiave registrata per " + provider.displayName() + "."
            );
        }

        settingsRepository.findById(userId).ifPresent(settings -> {
            if (provider.providerId().equals(settings.getDefaultProvider())) {
                List<String> others = jdbcTemplate.queryForList(
                        "SELECT provider FROM api_keys WHERE user_id = ? ORDER BY created_at ASC",
                        String.class,
                        userId
                );
                if (others.isEmpty()) {
                    settings.setDefaultProvider(null);
                    settings.setDefaultModel(null);
                } else {
                    AiProvider next = providersById.get(others.getFirst());
                    settings.setDefaultProvider(next.providerId());
                    settings.setDefaultModel(next.defaultModel());
                }
                settings.setUpdatedAt(Instant.now(clock));
                settingsRepository.save(settings);
            }
        });
        log.info("Removed BYOK key userId={} provider={}", userId, provider.providerId());
    }

    @Transactional(readOnly = true)
    public AiDtos.AiModelsResponse listModels(UUID userId, String requestedProvider) {
        ResolvedKey resolved = requireResolvedKey(userId, requestedProvider, null);
        return new AiDtos.AiModelsResponse(
                resolved.provider().providerId(),
                resolved.provider().listModels(resolved.decryptedKey())
        );
    }

    public ResolvedKey requireResolvedKey(UUID userId, String requestedProvider, String requestedModel) {
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);

        if (requestedProvider != null && !requestedProvider.isBlank()) {
            AiProvider p = requireProvider(requestedProvider);
            String secret = decryptKeyOrNull(userId, p.providerId());
            if (secret == null) {
                throw missingKeyException();
            }
            return new ResolvedKey(p, chooseModel(p, requestedModel, settings), secret);
        }

        ResolvedKey optional = findPreferredKeyOrNull(userId, requestedModel, settings);
        if (optional == null) {
            throw missingKeyException();
        }
        return optional;
    }

    public ResolvedKey findPreferredKeyOrNull(UUID userId, String requestedModel, UserSettingsEntity settings) {
        if (settings != null && settings.getDefaultProvider() != null && !settings.getDefaultProvider().isBlank()) {
            AiProvider pref = providersById.get(settings.getDefaultProvider().trim().toLowerCase(Locale.ROOT));
            if (pref != null) {
                String secret = decryptKeyOrNull(userId, pref.providerId());
                if (secret != null) {
                    return new ResolvedKey(pref, chooseModel(pref, requestedModel, settings), secret);
                }
            }
        }
        for (String id : FALLBACK_PROVIDER_ORDER) {
            String secret = decryptKeyOrNull(userId, id);
            if (secret != null) {
                AiProvider p = providersById.get(id);
                return new ResolvedKey(p, chooseModel(p, requestedModel, settings), secret);
            }
        }
        return null;
    }

    public void recordRequest(
            UUID id,
            UUID userId,
            UUID documentId,
            String action,
            String provider,
            String model,
            int inputTokens,
            int outputTokens,
            Integer audioSeconds,
            String status
    ) {
        jdbcTemplate.update(
                """
                INSERT INTO ai_requests (id, user_id, document_id, action, provider, model, input_tokens, output_tokens, audio_seconds, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                id,
                userId,
                documentId,
                action,
                provider,
                model,
                Math.max(0, inputTokens),
                Math.max(0, outputTokens),
                audioSeconds,
                status,
                Timestamp.from(Instant.now(clock))
        );
    }

    @Transactional(readOnly = true)
    public AiDtos.AiUsageSummaryResponse getUsage(UUID userId) {
        List<AiDtos.AiModelUsageBreakdown> byModel = jdbcTemplate.query(
                """
                SELECT provider, model,
                       COUNT(*) AS req_count,
                       COALESCE(SUM(input_tokens), 0) AS in_tok,
                       COALESCE(SUM(output_tokens), 0) AS out_tok
                FROM ai_requests
                WHERE user_id = ?
                GROUP BY provider, model
                ORDER BY req_count DESC, provider ASC
                """,
                (rs, rowNum) -> new AiDtos.AiModelUsageBreakdown(
                        rs.getString("provider"),
                        rs.getString("model"),
                        rs.getLong("req_count"),
                        rs.getLong("in_tok"),
                        rs.getLong("out_tok")
                ),
                userId
        );

        long totalReqs = byModel.stream().mapToLong(AiDtos.AiModelUsageBreakdown::requestCount).sum();
        long totalIn = byModel.stream().mapToLong(AiDtos.AiModelUsageBreakdown::inputTokens).sum();
        long totalOut = byModel.stream().mapToLong(AiDtos.AiModelUsageBreakdown::outputTokens).sum();

        List<AiDtos.AiUsageEntryDto> recent = jdbcTemplate.query(
                """
                SELECT id, document_id, action, provider, model, input_tokens, output_tokens, audio_seconds, status, created_at
                FROM ai_requests
                WHERE user_id = ?
                ORDER BY created_at DESC
                LIMIT 50
                """,
                AiKeyAndUsageService::mapUsageRow,
                userId
        );
        return new AiDtos.AiUsageSummaryResponse(totalReqs, totalIn, totalOut, byModel, recent);
    }

    @Transactional
    public int purgeOlderThan(Instant cutoff) {
        return jdbcTemplate.update("DELETE FROM ai_requests WHERE created_at < ?", Timestamp.from(cutoff));
    }

    public AiProvider requireProvider(String rawProvider) {
        if (rawProvider != null) {
            AiProvider found = providersById.get(rawProvider.trim().toLowerCase(Locale.ROOT));
            if (found != null) {
                return found;
            }
        }
        throw new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "unsupported-ai-provider",
                "Provider AI non supportato",
                "Scegli tra OpenRouter, OpenAI e Anthropic."
        );
    }

    public String findDecryptedKeyForProvider(UUID userId, String providerId) {
        return decryptKeyOrNull(userId, providerId.trim().toLowerCase(Locale.ROOT));
    }

    private String decryptKeyOrNull(UUID userId, String providerId) {
        List<EncryptionService.EncryptedPayload> rows = jdbcTemplate.query(
                "SELECT key_ciphertext, key_nonce FROM api_keys WHERE user_id = ? AND provider = ? LIMIT 1",
                (rs, rowNum) -> new EncryptionService.EncryptedPayload(
                        rs.getBytes("key_ciphertext"),
                        rs.getBytes("key_nonce")
                ),
                userId,
                providerId
        );
        if (rows.isEmpty()) {
            return null;
        }
        EncryptionService.EncryptedPayload row = rows.getFirst();
        return encryptionService.decrypt(row.ciphertext(), row.nonce());
    }

    private static String chooseModel(AiProvider provider, String requestedModel, UserSettingsEntity settings) {
        if (requestedModel != null && !requestedModel.isBlank()) {
            return requestedModel.trim();
        }
        if (settings != null
                && provider.providerId().equals(settings.getDefaultProvider())
                && settings.getDefaultModel() != null
                && !settings.getDefaultModel().isBlank()) {
            return settings.getDefaultModel().trim();
        }
        return provider.defaultModel();
    }

    private static ApiProblemException missingKeyException() {
        return new ApiProblemException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "ai-key-missing",
                "Chiave AI non configurata",
                "Aggiungi una chiave API (OpenRouter, OpenAI o Anthropic) in Profilo → AI e collegamenti."
        );
    }

    private static AiDtos.AiUsageEntryDto mapUsageRow(ResultSet rs, int rowNum) throws SQLException {
        String docStr = rs.getString("document_id");
        int audioVal = rs.getInt("audio_seconds");
        Integer audioSeconds = rs.wasNull() ? null : audioVal;
        return new AiDtos.AiUsageEntryDto(
                UUID.fromString(rs.getString("id")),
                docStr != null ? UUID.fromString(docStr) : null,
                rs.getString("action"),
                rs.getString("provider"),
                rs.getString("model"),
                rs.getInt("input_tokens"),
                rs.getInt("output_tokens"),
                audioSeconds,
                rs.getString("status"),
                rs.getTimestamp("created_at").toInstant()
        );
    }

    public record ResolvedKey(AiProvider provider, String model, String decryptedKey) {
    }
}
