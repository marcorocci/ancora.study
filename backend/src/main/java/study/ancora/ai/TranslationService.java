package study.ancora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import study.ancora.account.TokenHasher;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.billing.BillingPlans;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Traduzione rapida della selezione (F-36) con cache isolata per utente, definizione per parola singola,
 * uso di un modello piccolo BYOK se configurato e ripiego automatico su LibreTranslate self-hosted.
 */
@Service
public class TranslationService {

    private static final Logger log = LoggerFactory.getLogger(TranslationService.class);

    private final AiKeyAndUsageService keyService;
    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;
    private final DocumentRepository documentRepository;
    private final LibreTranslateClient libreTranslateClient;
    private final TokenHasher tokenHasher;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public TranslationService(
            AiKeyAndUsageService keyService,
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            UserSettingsRepository settingsRepository,
            DocumentRepository documentRepository,
            LibreTranslateClient libreTranslateClient,
            TokenHasher tokenHasher,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.keyService = keyService;
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
        this.documentRepository = documentRepository;
        this.libreTranslateClient = libreTranslateClient;
        this.tokenHasher = tokenHasher;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    public AiDtos.TranslateResponse translateSelection(UUID userId, AiDtos.TranslateRequest request) {
        DocumentEntity doc = null;
        if (request.documentId() != null) {
            doc = documentRepository.findByIdAndUserId(request.documentId(), userId)
                    .orElseThrow(() -> new ApiProblemException(
                            HttpStatus.NOT_FOUND,
                            "document-not-found",
                            "Contenuto non trovato",
                            "Documento inesistente nella tua libreria."
                    ));
        }

        String phrase = request.text() == null ? "" : request.text().trim().replaceAll("\\s+", " ");
        if (phrase.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "empty-translation-text",
                    "Testo vuoto",
                    "Seleziona un testo valido da tradurre."
            );
        }

        UserEntity user = userRepository.findById(userId).orElseThrow();
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);

        String sourceLang = AiContextTextSplitter.normalizeLang(
                AiContextTextSplitter.firstPresent(request.from(), doc != null ? doc.getLanguage() : null, "auto")
        );
        String targetLang = AiContextTextSplitter.normalizeLang(
                AiContextTextSplitter.firstPresent(
                        request.to(),
                        settings != null ? settings.getTranslateTo() : null,
                        user.getLocale(),
                        "it"
                )
        );
        String hash = tokenHasher.sha256Hex(phrase);

        List<AiDtos.TranslateResponse> cachedRows = jdbcTemplate.query(
                """
                SELECT translation, definition, engine
                FROM translation_cache
                WHERE user_id = ? AND text_hash = ? AND source_lang = ? AND target_lang = ?
                LIMIT 1
                """,
                (rs, rowNum) -> {
                    String eng = rs.getString("engine");
                    return new AiDtos.TranslateResponse(
                            rs.getString("translation"),
                            rs.getString("definition"),
                            sourceLang,
                            targetLang,
                            eng,
                            AiContextTextSplitter.engineLabel(eng),
                            true
                    );
                },
                userId,
                hash,
                sourceLang,
                targetLang
        );
        if (!cachedRows.isEmpty()) {
            return cachedRows.getFirst();
        }

        boolean singleTerm = phrase.length() <= 45 && !phrase.contains(" ");
        // Crediti Pro inclusi se disponibili, altrimenti BYOK; in ogni altro caso LibreTranslate self-hosted
        AiKeyAndUsageService.ResolvedKey resolvedKey = keyService.resolveForTranslationOrNull(
                userId, OpenAiCompatibleSupport.estimateTokens(phrase.length()) + 80);

        String translatedText = null;
        String lexicalDef = null;
        String chosenEngine = null;

        if (resolvedKey != null) {
            AiProvider provider = resolvedKey.provider();
            AiKeyAndUsageService.ResolvedKey aiKey = resolvedKey.proIncluded()
                    ? resolvedKey
                    : new AiKeyAndUsageService.ResolvedKey(provider, provider.smallTranslationModel(), resolvedKey.decryptedKey());
            String model = aiKey.model();
            UUID reqId = UUID.randomUUID();
            boolean recorded = false;
            try {
                String sysInstruction = singleTerm
                        ? "Restituisci esclusivamente JSON: {\"translation\":\"...\",\"definition\":\"breve definizione\"}"
                        : "Restituisci esclusivamente JSON: {\"translation\":\"...\"}";
                String userPrompt = "Da " + AiContextTextSplitter.langLabel(sourceLang)
                        + " a " + AiContextTextSplitter.langLabel(targetLang) + ":\n" + phrase;

                AiProvider.AiCompletionResult aiResult = provider.completeSync(
                        aiKey.decryptedKey(),
                        new AiProvider.AiPromptSpec(model, sysInstruction, userPrompt, 260, 0.1)
                );
                String[] extracted = extractAiTranslationFields(aiResult.content(), singleTerm);
                boolean usable = !extracted[0].isBlank();
                if (usable) {
                    translatedText = extracted[0];
                    lexicalDef = extracted[1];
                    chosenEngine = resolvedKey.proIncluded()
                            ? BillingPlans.PRO_PROVIDER_ID
                            : provider.providerId();
                }
                keyService.recordRequest(
                        reqId, userId, doc != null ? doc.getId() : null, "translate",
                        aiKey,
                        aiResult.inputTokens(), aiResult.outputTokens(), null, usable ? "succeeded" : "failed"
                );
                recorded = true;
            } catch (Exception ex) {
                if (!recorded) {
                    keyService.recordRequest(
                            reqId, userId, doc != null ? doc.getId() : null, "translate",
                            aiKey, 0, 0, null, "failed"
                    );
                }
                log.info("AI translation failed, using LibreTranslate fallback userId={}", userId);
            }
        }

        if (translatedText == null) {
            LibreTranslateClient.TranslationOutcome fallback =
                    libreTranslateClient.translate(phrase, sourceLang, targetLang);
            translatedText = fallback.translation();
            lexicalDef = singleTerm ? fallback.definition() : null;
            chosenEngine = "libretranslate";
        }

        jdbcTemplate.update(
                """
                INSERT INTO translation_cache (id, user_id, text_hash, source_lang, target_lang, engine, translation, definition, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (user_id, text_hash, source_lang, target_lang) DO UPDATE
                    SET engine = EXCLUDED.engine,
                        translation = EXCLUDED.translation,
                        definition = EXCLUDED.definition,
                        created_at = EXCLUDED.created_at
                """,
                UUID.randomUUID(),
                userId,
                hash,
                sourceLang,
                targetLang,
                chosenEngine,
                translatedText,
                lexicalDef,
                Timestamp.from(Instant.now(clock))
        );

        return new AiDtos.TranslateResponse(
                translatedText,
                lexicalDef,
                sourceLang,
                targetLang,
                chosenEngine,
                AiContextTextSplitter.engineLabel(chosenEngine),
                false
        );
    }

    private String[] extractAiTranslationFields(String raw, boolean allowDefinition) {
        String text = cleanFence(raw);
        try {
            JsonNode root = objectMapper.readTree(text);
            if (root.isObject()) {
                String tr = root.path("translation").asText("").trim();
                String def = allowDefinition ? root.path("definition").asText("").trim() : "";
                if (!tr.isEmpty()) {
                    return new String[]{tr, def.isEmpty() ? null : def};
                }
            }
        } catch (Exception ignored) {
        }
        return new String[]{text, null};
    }

    static String cleanFence(String raw) {
        if (raw == null) {
            return "";
        }
        String trimmed = raw.trim();
        if (trimmed.startsWith("```")) {
            int firstBreak = trimmed.indexOf('\n');
            if (firstBreak > 0) {
                trimmed = trimmed.substring(firstBreak + 1);
            }
            if (trimmed.endsWith("```")) {
                trimmed = trimmed.substring(0, trimmed.length() - 3);
            }
        }
        return trimmed.trim();
    }
}
