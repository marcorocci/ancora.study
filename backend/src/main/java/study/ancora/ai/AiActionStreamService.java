package study.ancora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.logging.LogSanitizer;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Streaming SSE interrompibile per azioni su selezione e capitolo (F-42..F-44, F-49, NF-11, NF-12)
 * e generazione proposte flashcard senza persistenza automatica (F-46).
 */
@Service
public class AiActionStreamService {

    private static final Logger log = LoggerFactory.getLogger(AiActionStreamService.class);

    public static final int MAX_STUDIO_RANGE_PAGES = 25;
    public static final int MAX_STUDIO_RANGE_MEDIA_SECONDS = 1800;
    public static final int MAX_STUDIO_RANGE_WORDS = 15_000;

    private static final Set<String> ALLOWED_ACTIONS = Set.of(
            "explain", "summarize", "translate", "ask", "chapter_summary", "chapter_questions"
    );

    private static final java.util.regex.Pattern VALID_IMAGE_DATA_URL =
            java.util.regex.Pattern.compile("^data:image/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\\r\\n]+$");
    private static final java.util.regex.Pattern TIMESTAMP_MARKER_PATTERN =
            java.util.regex.Pattern.compile("\\[\\d{1,2}:\\d{2}(?::\\d{2})?]");
    private static final long MEDIA_TIMESTAMP_GROUP_MS = 20_000L;

    public record ProjectTutorContext(
            String projectTitle,
            UUID primaryDocumentId,
            String primaryLanguage,
            String rangeLabel,
            String assembledText
    ) {
    }

    public interface ProjectTutorContextProvider {
        ProjectTutorContext resolveProjectTutorContext(
                UUID userId,
                UUID projectId,
                String scopeMode,
                String query
        );

        default ProjectTutorContext resolveProjectTutorContext(
                UUID userId,
                UUID projectId,
                String scopeMode,
                String query,
                boolean allowEmptyForImageSnip
        ) {
            return resolveProjectTutorContext(userId, projectId, scopeMode, query);
        }
    }

    private final AiKeyAndUsageService keyService;
    private final JdbcTemplate jdbcTemplate;
    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;
    private final DocumentRepository documentRepository;
    private final AiProperties aiProperties;
    private final ObjectMapper objectMapper;
    private final java.util.Optional<ProjectTutorContextProvider> projectTutorProvider;
    private final ExecutorService sseTasks = Executors.newVirtualThreadPerTaskExecutor();

    public AiActionStreamService(
            AiKeyAndUsageService keyService,
            JdbcTemplate jdbcTemplate,
            UserRepository userRepository,
            UserSettingsRepository settingsRepository,
            DocumentRepository documentRepository,
            AiProperties aiProperties,
            ObjectMapper objectMapper,
            java.util.Optional<ProjectTutorContextProvider> projectTutorProvider
    ) {
        this.keyService = keyService;
        this.jdbcTemplate = jdbcTemplate;
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
        this.documentRepository = documentRepository;
        this.aiProperties = aiProperties;
        this.objectMapper = objectMapper;
        this.projectTutorProvider = projectTutorProvider;
    }

    @Transactional(readOnly = true)
    public AiDtos.AiChapterEstimateResponse estimateChapter(
            UUID userId,
            AiDtos.AiChapterEstimateRequest request
    ) {
        String action = validateAction(request.action());
        if (!"chapter_summary".equals(action) && !"chapter_questions".equals(action)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-chapter-action",
                    "Azione capitolo non valida",
                    "Specifica chapter_summary o chapter_questions."
            );
        }

        DocumentEntity doc = loadOwnedDoc(userId, request.documentId());
        AiKeyAndUsageService.ResolvedKey resolved =
                keyService.resolveForEstimate(userId, request.provider(), request.model());

        String body = resolveChapterTextForDocument(request.chapterText(), doc);
        List<String> slices = AiContextTextSplitter.chunkChapterByWords(body, aiProperties.chapterChunkWords());
        int words = AiContextTextSplitter.wordCount(body);
        int chunks = Math.max(1, slices.size());

        int inTok = OpenAiCompatibleSupport.estimateTokens(body.length()) + (chunks * 120)
                + (chunks > 1 ? chunks * 340 : 0);
        int outTok = chunks > 1 ? (chunks * 320 + 500) : 550;

        BigDecimal[] pricing = ratesPerMillion(resolved.provider().providerId(), resolved.model());
        BigDecimal cost = pricing[0].multiply(BigDecimal.valueOf(inTok))
                .add(pricing[1].multiply(BigDecimal.valueOf(outTok)))
                .divide(BigDecimal.valueOf(1_000_000L), 5, RoundingMode.HALF_UP);

        return new AiDtos.AiChapterEstimateResponse(
                words,
                chunks,
                chunks > 1,
                inTok,
                outTok,
                cost,
                resolved.publicProviderId(),
                resolved.model()
        );
    }

    public SseEmitter streamAction(UUID userId, AiDtos.AiActionRequest request) {
        String action = validateAction(request.action());
        boolean isChapterActionName = "chapter_summary".equals(action) || "chapter_questions".equals(action);
        if (isChapterActionName && request.documentId() == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "document-required",
                    "Contenuto richiesto",
                    "Specifica il contenuto da riassumere o su cui generare domande."
            );
        }
        boolean projectMultiSource = !isChapterActionName
                && request.projectId() != null
                && request.projectScopeMode() != null
                && !request.projectScopeMode().isBlank();

        DocumentEntity doc = null;
        if (request.documentId() != null) {
            doc = loadOwnedDoc(userId, request.documentId());
        } else if (!projectMultiSource) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "document-required",
                    "Contenuto richiesto",
                    "Specifica il documento o il progetto su cui eseguire l'azione AI."
            );
        }

        String normalizedImageDataUrl = normalizeImageDataUrl(request.imageDataUrl());
        boolean hasImageSnip = normalizedImageDataUrl != null;

        boolean chapterAction = isChapterActionName;
        if (!chapterAction
                && !projectMultiSource
                && !hasImageSnip
                && (request.selection() == null || request.selection().isBlank())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "selection-required",
                    "Selezione richiesta",
                    "Evidenzia un brano o ritaglia un'area della pagina per questa azione."
            );
        }
        if ("ask".equals(action) && (request.question() == null || request.question().isBlank())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "question-required",
                    "Domanda richiesta",
                    "Inserisci la domanda da porre sul passaggio o sul ritaglio."
            );
        }

        ProjectTutorContext projCtx = null;
        if (projectMultiSource) {
            ProjectTutorContextProvider provider = projectTutorProvider.orElseThrow(() ->
                    new ApiProblemException(
                            HttpStatus.BAD_REQUEST,
                            "project-ai-unavailable",
                            "Contesto progetto non disponibile",
                            "Il servizio multi-sorgente non è disponibile."
                    ));
            projCtx = provider.resolveProjectTutorContext(
                    userId,
                    request.projectId(),
                    request.projectScopeMode(),
                    request.question(),
                    hasImageSnip
            );
        }

        UserEntity user = userRepository.findById(userId).orElseThrow();
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);

        String contentLanguage = projectMultiSource && projCtx != null
                ? projCtx.primaryLanguage()
                : (doc != null ? doc.getLanguage() : null);
        String replyLang = AiContextTextSplitter.resolveReplyLanguage(
                request.responseLanguage(),
                settings != null ? settings.getAiResponseLanguage() : null,
                user.getLocale(),
                contentLanguage
        );
        String targetLang = AiContextTextSplitter.firstPresent(
                request.targetLanguage(),
                settings != null ? settings.getTranslateTo() : null,
                replyLang
        );

        UUID recordedDocId = doc != null
                ? doc.getId()
                : (projCtx != null ? projCtx.primaryDocumentId() : null);
        String contextTitle = projectMultiSource && projCtx != null
                ? projCtx.projectTitle() + " (Progetto multi-sorgente)"
                : (doc != null ? doc.getTitle() : "Progetto");

        List<String> slices;
        String boundedCtx;
        String shownPassage;
        String effectiveSelection = (request.selection() != null && !request.selection().isBlank())
                ? request.selection().trim()
                : (projectMultiSource && projCtx != null ? projCtx.rangeLabel() : "[Ritaglio visivo]");
        if (projectMultiSource && projCtx != null) {
            slices = List.of();
            boundedCtx = projCtx.assembledText();
            shownPassage = projCtx.rangeLabel();
        } else if (chapterAction && doc != null) {
            String fullChapter = resolveChapterTextForDocument(request.chapterText(), doc);
            slices = AiContextTextSplitter.chunkChapterByWords(fullChapter, aiProperties.chapterChunkWords());
            String title = AiContextTextSplitter.firstPresent(request.chapterTitle(), doc.getTitle());
            shownPassage = title + " — " + AiContextTextSplitter.limitWords(fullChapter, 28)
                    + (AiContextTextSplitter.wordCount(fullChapter) > 28 ? "…" : "");
            boundedCtx = "";
        } else {
            slices = List.of();
            boundedCtx = AiContextTextSplitter.boundedSelectionContext(
                    effectiveSelection,
                    request.context(),
                    aiProperties.maxSelectionContextWords()
            );
            shownPassage = effectiveSelection;
        }

        // Risoluzione (ed eventuale prenotazione crediti Pro/Trial) solo dopo tutte le validazioni,
        // così una richiesta rifiutata (es. modello senza Vision) non trattiene mai budget o slot di concorrenza.
        int chunkEstimate = chapterAction ? Math.max(1, slices.size()) : 1;
        int estimatedTextInputTokens = OpenAiCompatibleSupport.estimateTokens(
                effectiveSelection.length() + boundedCtx.length()
                        + slices.stream().mapToInt(String::length).sum()
                        + (request.question() != null ? request.question().length() : 0))
                + 400 + (chunkEstimate > 1 ? chunkEstimate * 120 : 0);
        int estimatedOutputTokens = 1_500 + (chunkEstimate > 1 ? chunkEstimate * 420 : 0);
        AiKeyAndUsageService.ResolvedKey resolved = keyService.resolveAndReserveForAction(
                userId, request.provider(), request.model(), action,
                estimatedTextInputTokens, estimatedOutputTokens, hasImageSnip);

        UUID reqId = UUID.randomUUID();
        SseEmitter emitter = new SseEmitter(180_000L);
        AtomicBoolean aborted = new AtomicBoolean(false);
        emitter.onCompletion(() -> aborted.set(true));
        emitter.onTimeout(() -> {
            aborted.set(true);
            emitter.complete();
        });
        emitter.onError(err -> aborted.set(true));

        int chunkCount = chunkEstimate;
        boolean multiSourceFlag = projectMultiSource;

        submitStreamTask(resolved, () -> {
            // Una sola riga ai_requests per richiesta: evita il doppio insert se l'invio di "done" fallisce
            AtomicBoolean recorded = new AtomicBoolean(false);
            int inTokens = 0;
            int outTokens = 0;
            try {
                writeEvent(emitter, "meta", new AiDtos.AiStreamMetaEvent(
                        reqId,
                        action,
                        resolved.publicProviderId(),
                        resolved.publicProviderLabel(),
                        resolved.model(),
                        replyLang,
                        shownPassage,
                        chunkCount,
                        resolved.billingSource()
                ));

                AiProvider.AiPromptSpec promptSpec;
                int maxOutputTokens = resolved.freeTrial()
                        ? Math.min(4096, keyService.trialMaxOutputTokens())
                        : 4096;
                if (chapterAction && slices.size() > 1) {
                    List<String> summaries = new ArrayList<>(slices.size());
                    for (int idx = 0; idx < slices.size(); idx++) {
                        if (aborted.get()) {
                            recordOnce(
                                    recorded, reqId, userId, recordedDocId, action,
                                    resolved,
                                    inTokens, outTokens, null, "stopped"
                            );
                            finishEmitter(emitter);
                            return;
                        }
                        String slice = slices.get(idx);
                        String timestampHint = hasTimestampMarkers(slice)
                                ? " Mantieni i riferimenti temporali principali tra parentesi quadre (es. [04:15]) accanto ai concetti."
                                : "";
                        AiProvider.AiCompletionResult partial = resolved.provider().completeSync(
                                resolved.decryptedKey(),
                                new AiProvider.AiPromptSpec(
                                        resolved.model(),
                                        "Riassumi questa sezione (" + (idx + 1) + "/" + slices.size() + ") in "
                                                + AiContextTextSplitter.langLabel(replyLang) + "." + timestampHint,
                                        slice,
                                        420,
                                        0.2
                                )
                        );
                        inTokens += partial.inputTokens();
                        outTokens += partial.outputTokens();
                        summaries.add(partial.content());
                    }
                    promptSpec = buildChapterPrompt(
                            action,
                            String.join("\n\n---\n\n", summaries),
                            AiContextTextSplitter.firstPresent(request.chapterTitle(), contextTitle),
                            replyLang,
                            resolved.model(),
                            maxOutputTokens
                    );
                } else if (chapterAction) {
                    promptSpec = buildChapterPrompt(
                            action,
                            slices.isEmpty() ? contextTitle : slices.getFirst(),
                            AiContextTextSplitter.firstPresent(request.chapterTitle(), contextTitle),
                            replyLang,
                            resolved.model(),
                            maxOutputTokens
                    );
                } else {
                    promptSpec = buildSelectionPrompt(
                            action,
                            effectiveSelection,
                            boundedCtx,
                            request.question(),
                            normalizedImageDataUrl,
                            targetLang,
                            replyLang,
                            contextTitle,
                            resolved.model(),
                            multiSourceFlag,
                            maxOutputTokens
                    );
                }

                java.util.concurrent.atomic.AtomicInteger emittedChars =
                        new java.util.concurrent.atomic.AtomicInteger(0);
                AiProvider.AiStreamResult outcome = resolved.provider().streamCompletion(
                        resolved.decryptedKey(),
                        promptSpec,
                        chunk -> {
                            if (aborted.get()) {
                                throw new AiStreamCancelledException();
                            }
                            emittedChars.addAndGet(chunk.length());
                            try {
                                writeEvent(emitter, "delta", new AiDtos.AiStreamDeltaEvent(chunk));
                            } catch (IOException ioEx) {
                                aborted.set(true);
                                throw new AiStreamCancelledException();
                            }
                        },
                        aborted::get
                );

                inTokens += outcome.inputTokens();
                outTokens += outcome.outputTokens();

                if (!outcome.stopped() && !aborted.get() && emittedChars.get() == 0) {
                    recordOnce(
                            recorded, reqId, userId, recordedDocId, action,
                            resolved,
                            inTokens, outTokens, null, "failed"
                    );
                    sendErrorEvent(
                            emitter,
                            "empty-ai-response",
                            "Il modello non ha prodotto testo visibile (potrebbe aver esaurito i token nel ragionamento interno). Riprova o scegli un modello più rapido in ⚙️."
                    );
                    return;
                }

                String status = (outcome.stopped() || aborted.get()) ? "stopped" : "succeeded";

                recordOnce(
                        recorded, reqId, userId, recordedDocId, action,
                        resolved,
                        inTokens, outTokens, null, status
                );

                if (!aborted.get()) {
                    writeEvent(emitter, "done", new AiDtos.AiStreamDoneEvent(reqId, inTokens, outTokens, status));
                    emitter.complete();
                }
            } catch (AiStreamCancelledException stopEx) {
                recordOnce(
                        recorded, reqId, userId, recordedDocId, action,
                        resolved,
                        inTokens, outTokens, null, "stopped"
                );
                finishEmitter(emitter);
            } catch (ApiProblemException apiEx) {
                recordOnce(
                        recorded, reqId, userId, recordedDocId, action,
                        resolved,
                        inTokens, outTokens, null, "failed"
                );
                sendErrorEvent(emitter, apiEx.getCode(), LogSanitizer.sanitizeText(apiEx.getMessage()));
            } catch (Exception ex) {
                recordOnce(
                        recorded, reqId, userId, recordedDocId, action,
                        resolved,
                        inTokens, outTokens, null, "failed"
                );
                log.warn("AI streaming task failed requestId={} provider={}", reqId, resolved.provider().providerId());
                sendErrorEvent(emitter, "ai-stream-error", "Generazione AI interrotta per un errore imprevisto.");
            }
        });

        return emitter;
    }

    /**
     * Registra la richiesta (e chiude l'eventuale prenotazione Pro) al massimo una volta:
     * se dopo la registrazione l'invio dell'evento finale fallisce, il ramo d'errore non
     * tenta un secondo insert con lo stesso id (violazione di chiave primaria).
     */
    private void recordOnce(
            AtomicBoolean recorded,
            UUID reqId,
            UUID userId,
            UUID documentId,
            String action,
            AiKeyAndUsageService.ResolvedKey resolved,
            int inputTokens,
            int outputTokens,
            Integer audioSeconds,
            String status
    ) {
        if (recorded.compareAndSet(false, true)) {
            keyService.recordRequest(reqId, userId, documentId, action, resolved,
                    inputTokens, outputTokens, audioSeconds, status);
        }
    }

    private void submitStreamTask(AiKeyAndUsageService.ResolvedKey resolved, Runnable task) {
        try {
            sseTasks.submit(task);
        } catch (RuntimeException submitEx) {
            keyService.releaseReservation(resolved);
            throw submitEx;
        }
    }

    public AiDtos.SuggestCardsResponse suggestCards(UUID userId, AiDtos.SuggestCardsRequest request) {
        DocumentEntity doc = loadOwnedDoc(userId, request.documentId());
        if (request.highlightId() != null) {
            Integer exists = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM highlights WHERE id = ? AND user_id = ? AND document_id = ? AND deleted_at IS NULL",
                    Integer.class,
                    request.highlightId(),
                    userId,
                    doc.getId()
            );
            if (exists == null || exists == 0) {
                throw new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "highlight-not-found",
                        "Sottolineatura non trovata",
                        "Nessuna sottolineatura corrispondente nel libro."
                );
            }
        }

        UserEntity user = userRepository.findById(userId).orElseThrow();
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);
        String replyLang = AiContextTextSplitter.resolveReplyLanguage(
                request.responseLanguage(),
                settings != null ? settings.getAiResponseLanguage() : null,
                user.getLocale(),
                doc.getLanguage()
        );
        String ctx = AiContextTextSplitter.boundedSelectionContext(
                request.quote(), request.context(), Math.min(800, aiProperties.maxSelectionContextWords())
        );

        String sysPrompt = "Genera 2-3 flashcard di studio rispondendo SOLO con JSON: "
                + "{\"cards\":[{\"type\":\"qa\",\"front\":\"...\",\"back\":\"...\"}]} in "
                + AiContextTextSplitter.langLabel(replyLang) + ".";
        String userPrompt = "Titolo: " + doc.getTitle() + "\nPassaggio:\n«" + request.quote().trim() + "»"
                + (request.note() != null && !request.note().isBlank() ? "\nNota: " + request.note().trim() : "")
                + (!ctx.equals(request.quote().trim()) ? "\nContesto:\n" + ctx : "");

        AiKeyAndUsageService.ResolvedKey resolved = keyService.resolveAndReserveForAction(
                userId, request.provider(), request.model(), "suggest_cards",
                OpenAiCompatibleSupport.estimateTokens(sysPrompt.length() + userPrompt.length()), 700);
        UUID reqId = UUID.randomUUID();
        boolean recorded = false;
        try {
            AiProvider.AiCompletionResult out = resolved.provider().completeSync(
                    resolved.decryptedKey(),
                    new AiProvider.AiPromptSpec(resolved.model(), sysPrompt, userPrompt, 700, 0.2)
            );
            List<AiDtos.ProposedCardDto> proposals = parseCardList(out.content(), request.quote());
            keyService.recordRequest(
                    reqId, userId, doc.getId(), "suggest_cards",
                    resolved,
                    out.inputTokens(), out.outputTokens(), null, "succeeded"
            );
            recorded = true;
            return new AiDtos.SuggestCardsResponse(
                    resolved.publicProviderId(),
                    resolved.model(),
                    replyLang,
                    proposals
            );
        } catch (RuntimeException ex) {
            if (!recorded) {
                keyService.recordRequest(
                        reqId, userId, doc.getId(), "suggest_cards",
                        resolved,
                        0, 0, null, "failed"
                );
            }
            throw ex;
        }
    }

    private DocumentEntity loadOwnedDoc(UUID userId, UUID docId) {
        return documentRepository.findByIdAndUserId(docId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Contenuto non trovato",
                        "Il libro richiesto non appartiene al tuo account."
                ));
    }

    private String resolveChapterTextForDocument(String explicitChapterText, DocumentEntity doc) {
        if (explicitChapterText != null && !explicitChapterText.isBlank()) {
            return resolveBoundedChapterText(explicitChapterText, doc);
        }
        if ("media".equalsIgnoreCase(doc.getRenderKind()) && jdbcTemplate != null) {
            String timestamped = loadMediaTranscriptWithTimestamps(doc.getUserId(), doc.getId());
            if (!timestamped.isBlank()) {
                return resolveBoundedChapterText(timestamped, doc);
            }
        }
        return resolveBoundedChapterText(null, doc);
    }

    private String loadMediaTranscriptWithTimestamps(UUID userId, UUID documentId) {
        record Cue(long startMs, String text) {
        }
        List<Cue> cues = jdbcTemplate.query(
                """
                SELECT start_ms, text
                FROM transcript_segments
                WHERE document_id = ? AND user_id = ?
                ORDER BY start_ms ASC, idx ASC
                """,
                (rs, rowNum) -> new Cue(rs.getLong("start_ms"), rs.getString("text")),
                documentId,
                userId
        );
        if (cues.isEmpty()) {
            return "";
        }
        StringBuilder out = new StringBuilder();
        long blockStartMs = -1L;
        StringBuilder blockBuf = new StringBuilder();
        for (Cue cue : cues) {
            String clean = cue.text() == null ? "" : cue.text().trim();
            if (clean.isEmpty()) {
                continue;
            }
            if (blockStartMs < 0L) {
                blockStartMs = cue.startMs();
                blockBuf.append(clean);
            } else if (cue.startMs() - blockStartMs < MEDIA_TIMESTAMP_GROUP_MS && blockBuf.length() < 420) {
                blockBuf.append(' ').append(clean);
            } else {
                appendTimestampBlock(out, blockStartMs, blockBuf);
                blockStartMs = cue.startMs();
                blockBuf.setLength(0);
                blockBuf.append(clean);
            }
        }
        if (blockStartMs >= 0L && !blockBuf.isEmpty()) {
            appendTimestampBlock(out, blockStartMs, blockBuf);
        }
        return out.toString().trim();
    }

    private static void appendTimestampBlock(StringBuilder out, long startMs, StringBuilder blockBuf) {
        if (!out.isEmpty()) {
            out.append('\n');
        }
        out.append('[').append(formatTimestampMs(startMs)).append("] ").append(blockBuf);
    }

    private static String formatTimestampMs(long rawMs) {
        long totalSec = Math.max(0L, rawMs / 1000L);
        long hours = totalSec / 3600L;
        long minutes = (totalSec % 3600L) / 60L;
        long seconds = totalSec % 60L;
        if (hours > 0L) {
            return String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, seconds);
        }
        return String.format(Locale.ROOT, "%02d:%02d", minutes, seconds);
    }

    private static boolean hasTimestampMarkers(String text) {
        return text != null && TIMESTAMP_MARKER_PATTERN.matcher(text).find();
    }

    static String resolveBoundedChapterText(String explicitChapterText, DocumentEntity doc) {
        if (explicitChapterText != null && !explicitChapterText.isBlank()) {
            String trimmed = explicitChapterText.trim();
            int words = AiContextTextSplitter.wordCount(trimmed);
            if (words > MAX_STUDIO_RANGE_WORDS) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "range-too-large",
                        "Intervallo troppo esteso",
                        "Il testo selezionato (" + words + " parole) supera il limite di sicurezza di "
                                + MAX_STUDIO_RANGE_WORDS + " parole. Riduci l'intervallo di pagine o il capitolo."
                );
            }
            return trimmed;
        }
        String extracted = doc.getExtractedText();
        if (extracted != null && !extracted.isBlank()) {
            int words = AiContextTextSplitter.wordCount(extracted);
            if (words > MAX_STUDIO_RANGE_WORDS) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "range-too-large",
                        "Seleziona un intervallo di pagine",
                        "Il documento completo (" + words + " parole) supera il limite di sicurezza di "
                                + MAX_STUDIO_RANGE_WORDS + " parole: scegli una pagina, un capitolo o un intervallo nello Studio AI."
                );
            }
            return extracted.trim();
        }
        return doc.getTitle();
    }

    private static String normalizeImageDataUrl(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if (!VALID_IMAGE_DATA_URL.matcher(trimmed).matches()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-image-snip",
                    "Immagine del ritaglio non valida",
                    "Il ritaglio deve essere in formato PNG, JPEG o WebP valido."
            );
        }
        if (trimmed.startsWith("data:image/jpg;")) {
            return "data:image/jpeg;" + trimmed.substring("data:image/jpg;".length());
        }
        return trimmed;
    }

    private static AiProvider.AiPromptSpec buildSelectionPrompt(
            String action,
            String selection,
            String boundedCtx,
            String question,
            String imageDataUrl,
            String targetLang,
            String replyLang,
            String docTitle,
            String model,
            boolean multiSource,
            int maxOutputTokens
    ) {
        String langName = AiContextTextSplitter.langLabel("translate".equals(action) ? targetLang : replyLang);
        boolean hasImage = imageDataUrl != null && !imageDataUrl.isBlank();
        String multiRule = multiSource
                ? "Stai ragionando su più sorgenti dello stesso progetto di studio: cita SEMPRE ogni fonte usando il suo marcatore esatto tra parentesi quadre (es. [S1 · Titolo, p. X]). "
                : "";
        String sys = "Sei il Tutor universitario personale di Ancora: aiuti lo studente a comprendere il materiale didattico di sua proprietà (appunti, dispense e pagine caricate per lo studio). "
                + "Dai del tu, spiega con chiarezza rigorosa e intuitiva rimanendo fedele alle fonti fornite. "
                + multiRule
                + "Quando scrivi formule, simboli o equazioni matematiche usa SEMPRE la sintassi LaTeX standard ($...$ in linea e $$...$$ per blocchi di equazioni). "
                + "Rispondi solo in " + langName + ".";

        if (hasImage) {
            String userInstruction = switch (action) {
                case "summarize" -> "Lo studente sta studiando questo estratto visivo dai propri documenti. Riassumi in punti chiari i concetti, i passaggi o le formule presenti nell'immagine allegata.";
                case "translate" -> "Lo studente sta studiando questo estratto visivo dai propri documenti in una lingua straniera. Leggi attentamente il testo visibile nell'immagine allegata e aiutalo a comprenderlo traducendolo fedelmente in "
                        + langName + " (mantenendo formule, simboli e termini tecnici). Se qualche parola è poco leggibile, segnalalo invece di inventare.";
                case "ask" -> "Lo studente sta studiando l'estratto visivo allegato dai propri documenti. Osserva attentamente l'immagine (testo, formule, tabelle o grafici) e rispondi in modo chiaro e didattico a questa domanda:\n«"
                        + question.trim() + "»";
                default -> "Lo studente sta studiando l'estratto visivo allegato dai propri documenti. Analizza attentamente l'immagine (testo, formule matematiche, teoremi, tabelle, figure o pseudocodice) e spiega passo-passo il contenuto, chiarendo il significato di ogni termine o simbolo.";
            };
            String usr = userInstruction
                    + "\n\nFonte / Progetto: " + docTitle
                    + "\nRiferimento: " + selection
                    + (!boundedCtx.isBlank() && !boundedCtx.equals(selection)
                    ? "\nContesto testuale (utile per la notazione dei simboli e il confronto tra fonti):\n" + boundedCtx
                    : "");
            return new AiProvider.AiPromptSpec(model, sys, usr, imageDataUrl, maxOutputTokens, 0.25);
        }

        String verb = switch (action) {
            case "explain" -> "Spiega passo-passo il senso, i concetti chiave ed eventuali formule a partire dalle fonti qui sotto:";
            case "summarize" -> "Sintetizza in pochi punti chiari i contenuti qui sotto:";
            case "translate" -> "Traduci fedelmente in " + langName + " questo brano:";
            case "ask" -> "Rispondi a «" + question.trim() + "» basandoti sulle fonti qui sotto:";
            default -> "Commenta questo brano:";
        };
        String usr = verb + "\n\nFonte / Progetto: " + docTitle + "\nAmbito:\n«" + selection + "»"
                + (!boundedCtx.isBlank() && !boundedCtx.equals(selection) ? "\n\nPassaggi delle sorgenti:\n" + boundedCtx : "");
        return new AiProvider.AiPromptSpec(model, sys, usr, null, maxOutputTokens, 0.3);
    }

    private static AiProvider.AiPromptSpec buildChapterPrompt(
            String action,
            String content,
            String chapterHeading,
            String replyLang,
            String model,
            int maxOutputTokens
    ) {
        String langName = AiContextTextSplitter.langLabel(replyLang);
        String timestampRule = hasTimestampMarkers(content)
                ? " Cita sempre i minutaggi chiave tra parentesi quadre (es. [04:15]) accanto ai punti principali."
                : "";
        String sys = "Tutor di studio Ancora: dai del tu, stile limpido, usa LaTeX ($...$, $$...$$) per eventuali formule."
                + timestampRule + " Rispondi solo in " + langName + ".";
        String verb = "chapter_questions".equals(action)
                ? "Scrivi 5 domande di verifica con sintetica risposta per «" + chapterHeading + "»:"
                : "Scrivi un riassunto ordinato dei punti chiave di «" + chapterHeading + "»:";
        return new AiProvider.AiPromptSpec(model, sys, verb + "\n\n" + content, null, maxOutputTokens, 0.3);
    }

    private List<AiDtos.ProposedCardDto> parseCardList(String content, String quote) {
        String text = TranslationService.cleanFence(content);
        try {
            JsonNode root = objectMapper.readTree(text);
            JsonNode arr = root.isArray() ? root : root.get("cards");
            if (arr != null && arr.isArray()) {
                List<AiDtos.ProposedCardDto> cards = new ArrayList<>();
                for (JsonNode item : arr) {
                    String kind = "cloze".equalsIgnoreCase(item.path("type").asText("qa")) ? "cloze" : "qa";
                    String q = item.path("front").asText("").trim();
                    String a = item.path("back").asText("").trim();
                    if (!q.isEmpty() && !a.isEmpty()) {
                        cards.add(new AiDtos.ProposedCardDto(kind, q, a));
                    }
                }
                if (!cards.isEmpty()) {
                    return cards;
                }
            }
        } catch (Exception ignored) {
        }
        return List.of(new AiDtos.ProposedCardDto(
                "qa",
                "Qual è l'idea centrale di «" + AiContextTextSplitter.limitWords(quote, 15) + "»?",
                text.isBlank() ? quote.trim() : AiContextTextSplitter.limitWords(text, 60)
        ));
    }

    private void writeEvent(SseEmitter emitter, String name, Object payload) throws IOException {
        emitter.send(SseEmitter.event().name(name).data(objectMapper.writeValueAsString(payload)));
    }

    private void sendErrorEvent(SseEmitter emitter, String code, String msg) {
        try {
            writeEvent(emitter, "error", new AiDtos.AiStreamErrorEvent(code, msg));
        } catch (IOException ignored) {
        } finally {
            finishEmitter(emitter);
        }
    }

    private static void finishEmitter(SseEmitter emitter) {
        try {
            emitter.complete();
        } catch (Exception ignored) {
        }
    }

    private static String validateAction(String raw) {
        if (raw != null) {
            String normalized = raw.trim().toLowerCase(Locale.ROOT);
            if (ALLOWED_ACTIONS.contains(normalized)) {
                return normalized;
            }
        }
        throw new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "unsupported-ai-action",
                "Azione AI non supportata",
                "Scegli una delle azioni: explain, summarize, translate, ask, chapter_summary, chapter_questions."
        );
    }

    static int estimateImageTokensForModel(String model) {
        String low = model == null ? "" : model.toLowerCase(Locale.ROOT);
        if (low.contains("gpt-4o-mini")) {
            return 28_000;
        }
        if (low.contains("gemini")) {
            return 500;
        }
        return 1_500;
    }

    private static BigDecimal[] ratesPerMillion(String provider, String model) {
        String low = model == null ? "" : model.toLowerCase(Locale.ROOT);
        if (low.contains("gemini-2.5-flash-lite") || low.contains("claude-haiku-5")) {
            return new BigDecimal[]{new BigDecimal("0.10"), new BigDecimal("0.40")};
        }
        if (low.contains("mini") || low.contains("flash")) {
            return new BigDecimal[]{new BigDecimal("0.15"), new BigDecimal("0.60")};
        }
        if (low.contains("haiku")) {
            return new BigDecimal[]{new BigDecimal("0.80"), new BigDecimal("4.00")};
        }
        if ("anthropic".equals(provider) || low.contains("sonnet") || low.contains("claude")) {
            return new BigDecimal[]{new BigDecimal("2.00"), new BigDecimal("10.00")};
        }
        return new BigDecimal[]{new BigDecimal("2.50"), new BigDecimal("10.00")};
    }
}
