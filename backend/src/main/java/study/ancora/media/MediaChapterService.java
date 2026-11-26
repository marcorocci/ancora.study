package study.ancora.media;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.ai.AiKeyAndUsageService;
import study.ancora.ai.AiProvider;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;

/**
 * Gestione dell'indice dei capitoli di un video o audio:
 * importati da YouTube oppure proposti dall'AI a partire dalla trascrizione, con riassunto (F-79).
 */
@Service
public class MediaChapterService {

    private static final Logger log = LoggerFactory.getLogger(MediaChapterService.class);
    private static final int MAX_PROMPT_CHARS = 18_000;

    private final MediaTranscriptService transcriptService;
    private final AiKeyAndUsageService aiKeyService;
    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;
    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public MediaChapterService(
            MediaTranscriptService transcriptService,
            AiKeyAndUsageService aiKeyService,
            UserRepository userRepository,
            UserSettingsRepository settingsRepository,
            JdbcTemplate jdbcTemplate,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.transcriptService = transcriptService;
        this.aiKeyService = aiKeyService;
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public MediaDtos.MediaChaptersResponse listChapters(UUID userId, UUID documentId) {
        transcriptService.requireOwnedMediaDocument(userId, documentId);
        List<MediaDtos.MediaChapterDto> rows = jdbcTemplate.query(
                """
                SELECT id, idx, start_ms, end_ms, title, summary, source
                FROM media_chapters
                WHERE document_id = ? AND user_id = ?
                ORDER BY start_ms ASC, idx ASC
                """,
                (rs, rowNum) -> {
                    long rawEnd = rs.getLong("end_ms");
                    Long endMs = rs.wasNull() ? null : rawEnd;
                    return new MediaDtos.MediaChapterDto(
                            rs.getObject("id", UUID.class),
                            rs.getInt("idx"),
                            rs.getLong("start_ms"),
                            endMs,
                            rs.getString("title"),
                            rs.getString("summary"),
                            rs.getString("source")
                    );
                },
                documentId,
                userId
        );
        return new MediaDtos.MediaChaptersResponse(documentId, rows);
    }

    @Transactional
    public void saveYouTubeChapters(
            UUID userId,
            UUID documentId,
            List<TranscriptParser.ParsedChapter> chapters,
            Long totalDurationMs
    ) {
        if (chapters == null || chapters.isEmpty()) {
            return;
        }
        jdbcTemplate.update(
                "DELETE FROM media_chapters WHERE document_id = ? AND user_id = ?",
                documentId,
                userId
        );
        Timestamp nowTs = Timestamp.from(Instant.now(clock));
        for (int i = 0; i < chapters.size(); i++) {
            TranscriptParser.ParsedChapter cur = chapters.get(i);
            Long endMs = (i + 1 < chapters.size())
                    ? chapters.get(i + 1).startMs()
                    : totalDurationMs;
            jdbcTemplate.update(
                    """
                    INSERT INTO media_chapters (id, user_id, document_id, idx, start_ms, end_ms, title, summary, source, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'youtube', ?)
                    """,
                    UUID.randomUUID(),
                    userId,
                    documentId,
                    i,
                    cur.startMs(),
                    endMs,
                    truncate(cur.title(), 300),
                    nowTs
            );
        }
    }

    @Transactional
    public MediaDtos.MediaChaptersResponse suggestChaptersWithAi(
            UUID userId,
            UUID documentId,
            MediaDtos.SuggestChaptersRequest request
    ) {
        DocumentEntity doc = transcriptService.requireOwnedMediaDocument(userId, documentId);
        if (!"ready".equals(doc.getTranscriptStatus())) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "transcript-not-ready",
                    "Trascrizione richiesta",
                    "Per proporre i capitoli con l'AI serve prima una trascrizione pronta."
            );
        }

        String reqProvider = request != null ? request.provider() : null;
        String reqModel = request != null ? request.model() : null;
        // Verifica anticipata della chiave (F-48: 422 per utenti Free senza chiave) senza prenotare crediti
        aiKeyService.resolveForEstimate(userId, reqProvider, reqModel);

        List<MediaDtos.TranscriptSegmentDto> segments = jdbcTemplate.query(
                """
                SELECT id, idx, start_ms, end_ms, text
                FROM transcript_segments
                WHERE document_id = ? AND user_id = ?
                ORDER BY start_ms ASC, idx ASC
                LIMIT 1200
                """,
                (rs, rowNum) -> new MediaDtos.TranscriptSegmentDto(
                        rs.getObject("id", UUID.class),
                        rs.getInt("idx"),
                        rs.getLong("start_ms"),
                        rs.getLong("end_ms"),
                        rs.getString("text")
                ),
                documentId,
                userId
        );

        if (segments.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "transcript-empty",
                    "Trascrizione vuota",
                    "La trascrizione non contiene segmenti utili."
            );
        }

        UserEntity user = userRepository.findById(userId).orElseThrow();
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);
        String replyLang = resolveReplyLanguage(
                settings != null ? settings.getAiResponseLanguage() : null,
                user.getLocale(),
                doc.getLanguage()
        );

        StringBuilder timeline = new StringBuilder();
        int step = Math.max(1, segments.size() / 120);
        for (int i = 0; i < segments.size() && timeline.length() < MAX_PROMPT_CHARS; i += step) {
            MediaDtos.TranscriptSegmentDto seg = segments.get(i);
            timeline.append('[').append(seg.startMs()).append("ms] ").append(seg.text()).append('\n');
        }

        String systemPrompt = "Sei un assistente didattico di Ancora. "
                + "Suddividi la trascrizione in 3–8 capitoli tematici ordinati per startMs crescente. "
                + "Rispondi ESCLUSIVAMENTE con un oggetto JSON valido nel formato: "
                + "{\"chapters\":[{\"startMs\":0,\"title\":\"...\",\"summary\":\"...\"}]} "
                + "nella lingua codice '" + replyLang + "'. Nessun testo fuori dal JSON.";

        AiKeyAndUsageService.ResolvedKey resolved = aiKeyService.resolveAndReserveForAction(
                userId, reqProvider, reqModel, "suggest_chapters",
                Math.max(1, timeline.length() / 4) + 300, 900);
        UUID reqId = UUID.randomUUID();
        boolean recorded = false;
        try {
            AiProvider.AiCompletionResult completion = resolved.provider().completeSync(
                    resolved.decryptedKey(),
                    new AiProvider.AiPromptSpec(resolved.model(), systemPrompt, timeline.toString(), 900, 0.2)
            );

            List<SuggestedChapter> parsed = parseSuggestedChaptersJson(completion.content(), segments);
            jdbcTemplate.update(
                    "DELETE FROM media_chapters WHERE document_id = ? AND user_id = ?",
                    documentId,
                    userId
            );

            Long totalDurationMs = doc.getDurationMs() != null
                    ? doc.getDurationMs()
                    : segments.getLast().endMs();
            Timestamp nowTs = Timestamp.from(Instant.now(clock));

            for (int i = 0; i < parsed.size(); i++) {
                SuggestedChapter ch = parsed.get(i);
                Long endMs = (i + 1 < parsed.size()) ? parsed.get(i + 1).startMs() : totalDurationMs;
                jdbcTemplate.update(
                        """
                        INSERT INTO media_chapters (id, user_id, document_id, idx, start_ms, end_ms, title, summary, source, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ai', ?)
                        """,
                        UUID.randomUUID(),
                        userId,
                        documentId,
                        i,
                        ch.startMs(),
                        endMs,
                        truncate(ch.title(), 300),
                        ch.summary(),
                        nowTs
                );
            }

            aiKeyService.recordRequest(
                    reqId,
                    userId,
                    documentId,
                    "suggest_chapters",
                    resolved,
                    completion.inputTokens(),
                    completion.outputTokens(),
                    null,
                    "succeeded"
            );
            recorded = true;
            log.info("Generated AI chapters documentId={} count={}", documentId, parsed.size());
            return listChapters(userId, documentId);
        } catch (RuntimeException ex) {
            if (!recorded) {
                aiKeyService.recordRequest(
                        reqId,
                        userId,
                        documentId,
                        "suggest_chapters",
                        resolved,
                        0,
                        0,
                        null,
                        "failed"
                );
            }
            throw ex;
        }
    }

    private List<SuggestedChapter> parseSuggestedChaptersJson(
            String rawText,
            List<MediaDtos.TranscriptSegmentDto> fallbackSegments
    ) {
        String cleaned = rawText.trim();
        int firstBrace = cleaned.indexOf('{');
        int lastBrace = cleaned.lastIndexOf('}');
        if (firstBrace >= 0 && lastBrace > firstBrace) {
            cleaned = cleaned.substring(firstBrace, lastBrace + 1);
        }

        List<SuggestedChapter> out = new ArrayList<>();
        try {
            JsonNode root = objectMapper.readTree(cleaned);
            JsonNode arr = root.has("chapters") ? root.get("chapters") : root;
            if (arr != null && arr.isArray()) {
                for (JsonNode node : arr) {
                    long startMs = Math.max(0L, node.path("startMs").asLong(0L));
                    String title = node.path("title").asText("").trim();
                    String summary = node.path("summary").asText("").trim();
                    if (!title.isEmpty()) {
                        out.add(new SuggestedChapter(startMs, title, summary.isEmpty() ? null : summary));
                    }
                }
            }
        } catch (Exception ignored) {
            // Fallback deterministico se il modello restituisce formato non JSON
        }

        if (out.isEmpty()) {
            long firstStart = fallbackSegments.getFirst().startMs();
            out.add(new SuggestedChapter(firstStart, "Introduzione", null));
            if (fallbackSegments.size() >= 2) {
                MediaDtos.TranscriptSegmentDto mid = fallbackSegments.get(fallbackSegments.size() / 2);
                out.add(new SuggestedChapter(mid.startMs(), "Sviluppo centrale", null));
            }
        }

        out.sort(Comparator.comparingLong(SuggestedChapter::startMs));
        return out;
    }

    private static String resolveReplyLanguage(String settingLang, String uiLocale, String docLang) {
        if ("content".equalsIgnoreCase(settingLang) && docLang != null && !docLang.isBlank()) {
            return docLang;
        }
        if (settingLang != null && !settingLang.isBlank() && !"ui".equalsIgnoreCase(settingLang)
                && !"content".equalsIgnoreCase(settingLang)) {
            return settingLang;
        }
        return (uiLocale != null && !uiLocale.isBlank()) ? uiLocale : "it";
    }

    private static String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }

    private record SuggestedChapter(long startMs, String title, String summary) {
    }
}
