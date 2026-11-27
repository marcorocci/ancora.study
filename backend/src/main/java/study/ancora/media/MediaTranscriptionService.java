package study.ancora.media;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.ai.AiKeyAndUsageService;
import study.ancora.ai.AiProperties;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.billing.BillingPlans;
import study.ancora.billing.ProAiBudgetService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.storage.StorageProperties;

/**
 * Trascrizione automatica su richiesta con OpenAI gpt-transcribe e chiave BYOK dell'utente:
 * stima preventiva del costo (dryRun=true, F-74), verifica presenza chiave OpenAI (F-75),
 * consenso esplicito alla prima trascrizione (NF-13), suddivisione audio in pezzi entro il limite
 * dell'API, riallineamento dei minutaggi e registro in ai_requests senza testo (NF-12).
 */
@Service
public class MediaTranscriptionService {

    public static final String JOB_TYPE_TRANSCRIBE_MEDIA = "TRANSCRIBE_MEDIA";
    private static final Logger log = LoggerFactory.getLogger(MediaTranscriptionService.class);

    private final MediaTranscriptService transcriptService;
    private final DocumentRepository documentRepository;
    private final UserRepository userRepository;
    private final UserSettingsRepository settingsRepository;
    private final AiKeyAndUsageService aiKeyService;
    private final BillingEntitlementService entitlementService;
    private final ProAiBudgetService proAiBudgetService;
    private final FfmpegMediaProcessor ffmpegProcessor;
    private final AiProperties aiProperties;
    private final MediaProperties mediaProperties;
    private final StorageProperties storageProperties;
    private final S3Client s3Client;
    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Clock clock;

    public MediaTranscriptionService(
            MediaTranscriptService transcriptService,
            DocumentRepository documentRepository,
            UserRepository userRepository,
            UserSettingsRepository settingsRepository,
            AiKeyAndUsageService aiKeyService,
            BillingEntitlementService entitlementService,
            ProAiBudgetService proAiBudgetService,
            FfmpegMediaProcessor ffmpegProcessor,
            AiProperties aiProperties,
            MediaProperties mediaProperties,
            StorageProperties storageProperties,
            S3Client s3Client,
            JdbcTemplate jdbcTemplate,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.transcriptService = transcriptService;
        this.documentRepository = documentRepository;
        this.userRepository = userRepository;
        this.settingsRepository = settingsRepository;
        this.aiKeyService = aiKeyService;
        this.entitlementService = entitlementService;
        this.proAiBudgetService = proAiBudgetService;
        this.ffmpegProcessor = ffmpegProcessor;
        this.aiProperties = aiProperties;
        this.mediaProperties = mediaProperties;
        this.storageProperties = storageProperties;
        this.s3Client = s3Client;
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        this.clock = clock;
    }

    @Transactional
    public MediaDtos.TranscribeResponse requestOrEstimateTranscription(
            UUID userId,
            UUID documentId,
            boolean dryRun,
            MediaDtos.TranscribeRequest request
    ) {
        DocumentEntity doc = transcriptService.requireOwnedMediaDocument(userId, documentId);
        if ("youtube".equalsIgnoreCase(doc.getMediaSource())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "youtube-no-audio-download",
                    "Trascrizione AI non disponibile per YouTube",
                    "Per i video YouTube usa i sottotitoli ufficiali del tuo canale, incolla la trascrizione o carica un file .srt/.vtt (F-71)."
            );
        }

        UserEntity user = userRepository.findById(userId).orElseThrow();
        String openAiKey = aiKeyService.findDecryptedKeyForProvider(userId, "openai");
        boolean hasOpenAiKey = openAiKey != null && !openAiKey.isBlank();
        boolean consentAlreadyGranted = user.getTranscriptionConsentAt() != null;
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);
        String aiMode = BillingPlans.normalizeAiMode(settings != null ? settings.getAiBillingMode() : null);
        boolean canUseProCredits = entitlementService.proTranscriptionAvailable(user)
                && !BillingPlans.AI_MODE_BYOK.equals(aiMode);
        Integer proMinutesRemaining = canUseProCredits
                ? proAiBudgetService.getSnapshot(userId).transcribeMinutesRemaining()
                : null;
        String plannedBillingSource = canUseProCredits
                ? BillingPlans.BILLING_SOURCE_PRO
                : (hasOpenAiKey ? BillingPlans.BILLING_SOURCE_BYOK : null);

        long durationMs = doc.getDurationMs() != null && doc.getDurationMs() > 0
                ? doc.getDurationMs()
                : 60_000L;
        BigDecimal durationMinutes = BigDecimal.valueOf(durationMs)
                .divide(BigDecimal.valueOf(60_000L), 2, RoundingMode.CEILING);
        long chunkMs = Math.max(5_000L, mediaProperties.transcribeChunkSeconds() * 1000L);
        int estimatedChunks = (int) Math.max(1L, (durationMs + chunkMs - 1) / chunkMs);
        BigDecimal rate = mediaProperties.transcribeCostPerMinuteUsd();
        BigDecimal estimatedCost = BigDecimal.valueOf(durationMs)
                .divide(BigDecimal.valueOf(60_000L), 6, RoundingMode.HALF_UP)
                .multiply(rate)
                .setScale(4, RoundingMode.HALF_UP);

        if (dryRun) {
            return new MediaDtos.TranscribeResponse(
                    doc.getId(),
                    true,
                    doc.getTranscriptStatus(),
                    hasOpenAiKey,
                    consentAlreadyGranted,
                    durationMs,
                    durationMinutes,
                    estimatedChunks,
                    rate,
                    estimatedCost,
                    mediaProperties.transcribeModel(),
                    canUseProCredits,
                    plannedBillingSource,
                    proMinutesRemaining
            );
        }

        boolean force = request != null && Boolean.TRUE.equals(request.force());
        if (!force && "ready".equals(doc.getTranscriptStatus()) && "subtitle_file".equals(doc.getTranscriptSource())) {
            // F-73: Nessuna trascrizione AI se i sottotitoli caricati insieme al file sono già presenti
            return new MediaDtos.TranscribeResponse(
                    doc.getId(),
                    false,
                    doc.getTranscriptStatus(),
                    hasOpenAiKey,
                    consentAlreadyGranted,
                    durationMs,
                    durationMinutes,
                    estimatedChunks,
                    rate,
                    BigDecimal.ZERO.setScale(4, RoundingMode.HALF_UP),
                    mediaProperties.transcribeModel(),
                    canUseProCredits,
                    plannedBillingSource,
                    proMinutesRemaining
            );
        }

        if (!hasOpenAiKey && !canUseProCredits) {
            throw new ApiProblemException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "openai-key-required",
                    "Chiave OpenAI necessaria",
                    "Per la trascrizione automatica con gpt-transcribe serve una chiave OpenAI salvata in Profilo → AI e collegamenti. Puoi comunque caricare sottotitoli .srt o .vtt."
            );
        }

        Instant now = Instant.now(clock);
        if (!consentAlreadyGranted) {
            boolean confirmedNow = request != null && Boolean.TRUE.equals(request.consentConfirmed());
            if (!confirmedNow) {
                throw new ApiProblemException(
                        HttpStatus.PRECONDITION_REQUIRED,
                        "transcription-consent-required",
                        "Consenso alla trascrizione richiesto",
                        "Conferma il consenso esplicito all'invio dell'audio a OpenAI per avviare la tua prima trascrizione (NF-13)."
                );
            }
            user.setTranscriptionConsentAt(now);
            userRepository.save(user);
            consentAlreadyGranted = true;
        }

        // Crediti Pro inclusi: prenotazione dei secondi stimati solo dopo il consenso esplicito (NF-13)
        UUID reservationId = null;
        String billingSource = BillingPlans.BILLING_SOURCE_BYOK;
        if (canUseProCredits) {
            try {
                int estimatedSeconds = (int) Math.max(1L, Math.round(durationMs / 1000.0));
                reservationId = proAiBudgetService.reserveForTranscription(userId, null, estimatedSeconds).reservationId();
                billingSource = BillingPlans.BILLING_SOURCE_PRO;
            } catch (ApiProblemException budgetEx) {
                if (!(BillingPlans.AI_MODE_AUTO.equals(aiMode) && hasOpenAiKey)) {
                    throw budgetEx;
                }
            }
        }

        doc.setTranscriptStatus("pending");
        doc.setUpdatedAt(now);
        documentRepository.save(doc);

        UUID jobId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO jobs (id, user_id, type, document_id, status, attempts, max_attempts, run_after, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'queued', 0, 2, ?, ?, ?)
                """,
                jobId,
                userId,
                JOB_TYPE_TRANSCRIBE_MEDIA,
                doc.getId(),
                Timestamp.from(now),
                Timestamp.from(now),
                Timestamp.from(now)
        );
        if (reservationId != null) {
            proAiBudgetService.attachJob(reservationId, jobId);
        }

        log.info("Queued automatic transcription documentId={} estimatedChunks={} billingSource={}",
                doc.getId(), estimatedChunks, billingSource);
        return new MediaDtos.TranscribeResponse(
                doc.getId(),
                false,
                "pending",
                hasOpenAiKey,
                consentAlreadyGranted,
                durationMs,
                durationMinutes,
                estimatedChunks,
                rate,
                estimatedCost,
                mediaProperties.transcribeModel(),
                canUseProCredits,
                billingSource,
                proMinutesRemaining
        );
    }

    public void executeTranscriptionJob(UUID documentId) {
        DocumentEntity doc = documentRepository.findById(documentId).orElse(null);
        if (doc == null) {
            return;
        }

        UUID userId = doc.getUserId();
        int totalAudioSec = doc.getDurationMs() != null
                ? (int) Math.max(1L, Math.round(doc.getDurationMs() / 1000.0))
                : 1;

        TranscriptionBilling billing = resolveWorkerBilling(userId, documentId, totalAudioSec);
        if (billing == null) {
            markTranscriptionFailed(doc.getId());
            return;
        }
        String openAiKey = billing.apiKey();

        Path workDir = null;
        UUID aiReqId = UUID.randomUUID();

        try {
            workDir = Files.createTempDirectory("ancora-transcribe-" + documentId);
            Path opusFile = workDir.resolve("source-audio.ogg");

            if (doc.getAudioKey() != null && !doc.getAudioKey().isBlank()) {
                s3Client.getObject(
                        GetObjectRequest.builder()
                                .bucket(storageProperties.bucket())
                                .key(doc.getAudioKey())
                                .build(),
                        ResponseTransformer.toFile(opusFile)
                );
            } else {
                Path rawSource = workDir.resolve("raw-media." + doc.getOriginalFormat());
                s3Client.getObject(
                        GetObjectRequest.builder()
                                .bucket(storageProperties.bucket())
                                .key(doc.getOriginalKey())
                                .build(),
                        ResponseTransformer.toFile(rawSource)
                );
                ffmpegProcessor.extractOpusAudio(rawSource, opusFile);
            }

            long durationMs = doc.getDurationMs() != null && doc.getDurationMs() > 0
                    ? doc.getDurationMs()
                    : ffmpegProcessor.probeAndValidate(opusFile, SupportedMediaFormat.OGG).durationMs();
            totalAudioSec = (int) Math.max(1L, Math.round(durationMs / 1000.0));

            List<FfmpegMediaProcessor.AudioChunkFile> chunks = ffmpegProcessor.splitAudioIntoChunks(
                    opusFile,
                    durationMs,
                    mediaProperties.transcribeChunkSeconds()
            );

            List<TranscriptParser.ChunkSegment> rawChunkSegments = new ArrayList<>();
            for (FfmpegMediaProcessor.AudioChunkFile chunk : chunks) {
                List<TranscriptParser.ChunkSegment> part = sendChunkToOpenAi(openAiKey, chunk, doc.getLanguage());
                rawChunkSegments.addAll(part);
            }

            List<TranscriptParser.ParsedSegment> realigned =
                    TranscriptParser.realignChunks(rawChunkSegments, durationMs);
            if (realigned.isEmpty()) {
                realigned = List.of(new TranscriptParser.ParsedSegment(0L, Math.max(1000L, durationMs), "(Audio senza parlato rilevato)"));
            }

            DocumentEntity fresh = documentRepository.findById(documentId).orElseThrow();
            transcriptService.saveParsedSegments(fresh, realigned, "gpt_transcribe");

            long costMicros = billing.reservationId() != null
                    ? proAiBudgetService.settleTranscription(billing.reservationId(), totalAudioSec, true)
                    : 0L;
            aiKeyService.recordTranscriptionRequest(
                    aiReqId,
                    userId,
                    documentId,
                    mediaProperties.transcribeModel(),
                    totalAudioSec,
                    "succeeded",
                    billing.billingSource(),
                    costMicros
            );
            log.info("Completed automatic transcription documentId={} chunks={} segments={} billingSource={}",
                    documentId, chunks.size(), realigned.size(), billing.billingSource());
        } catch (Exception ex) {
            if (billing.reservationId() != null) {
                proAiBudgetService.settleTranscription(billing.reservationId(), 0, false);
            }
            aiKeyService.recordTranscriptionRequest(
                    aiReqId,
                    userId,
                    documentId,
                    mediaProperties.transcribeModel(),
                    totalAudioSec,
                    "failed",
                    billing.billingSource(),
                    0L
            );
            markTranscriptionFailed(documentId);
            log.warn("Automatic transcription failed documentId={} reason={}",
                    documentId, ex.getClass().getSimpleName());
        } finally {
            deleteQuietly(workDir);
        }
    }

    private record TranscriptionBilling(String apiKey, String billingSource, UUID reservationId) {
        @Override
        public String toString() {
            return "TranscriptionBilling[billingSource=" + billingSource + ", apiKey=[REDACTED]]";
        }
    }

    /**
     * Nel worker: usa la prenotazione Pro aperta del job, oppure (Riprova Admin F-92 o prenotazione scaduta)
     * ne apre una nuova se l'utente è ancora Pro; altrimenti ripiega sulla chiave BYOK OpenAI.
     * Restituisce null se non esiste alcuna sorgente di addebito valida.
     */
    private TranscriptionBilling resolveWorkerBilling(UUID userId, UUID documentId, int estimatedSeconds) {
        UserEntity user = userRepository.findById(userId).orElse(null);
        UserSettingsEntity settings = settingsRepository.findById(userId).orElse(null);
        String aiMode = BillingPlans.normalizeAiMode(settings != null ? settings.getAiBillingMode() : null);
        boolean proAllowed = user != null
                && entitlementService.proTranscriptionAvailable(user)
                && !BillingPlans.AI_MODE_BYOK.equals(aiMode);
        UUID openReservation = proAiBudgetService.findOpenTranscriptionReservation(documentId).orElse(null);

        if (openReservation != null && proAllowed) {
            return new TranscriptionBilling(proAiBudgetService.masterOpenAiKey(), BillingPlans.BILLING_SOURCE_PRO, openReservation);
        }
        if (openReservation != null) {
            proAiBudgetService.settleTranscription(openReservation, 0, false);
        }
        if (proAllowed) {
            try {
                UUID fresh = proAiBudgetService.reserveForTranscription(userId, null, estimatedSeconds).reservationId();
                return new TranscriptionBilling(proAiBudgetService.masterOpenAiKey(), BillingPlans.BILLING_SOURCE_PRO, fresh);
            } catch (ApiProblemException budgetEx) {
                if (!BillingPlans.AI_MODE_AUTO.equals(aiMode)) {
                    return null;
                }
            }
        }
        String byokKey = aiKeyService.findDecryptedKeyForProvider(userId, "openai");
        if (byokKey == null || byokKey.isBlank()) {
            return null;
        }
        return new TranscriptionBilling(byokKey, BillingPlans.BILLING_SOURCE_BYOK, null);
    }

    private List<TranscriptParser.ChunkSegment> sendChunkToOpenAi(
            String apiKey,
            FfmpegMediaProcessor.AudioChunkFile chunk,
            String languageHint
    ) throws IOException, InterruptedException {
        String boundary = "----AncoraAudioBoundary" + UUID.randomUUID().toString().replace("-", "");
        byte[] audioBytes = Files.readAllBytes(chunk.file());

        ByteArrayOutputStream multipart = new ByteArrayOutputStream(audioBytes.length + 1024);
        writeFormField(multipart, boundary, "model", mediaProperties.transcribeModel());
        writeFormField(multipart, boundary, "response_format", "json");
        if (languageHint != null && !languageHint.isBlank() && languageHint.length() == 2) {
            writeFormField(multipart, boundary, "language", languageHint);
        }
        writeFileField(multipart, boundary, "file", chunk.file().getFileName().toString(), "audio/ogg", audioBytes);
        multipart.writeBytes(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

        String baseUrl = aiProperties.openaiBaseUrl().endsWith("/")
                ? aiProperties.openaiBaseUrl().substring(0, aiProperties.openaiBaseUrl().length() - 1)
                : aiProperties.openaiBaseUrl();

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + "/audio/transcriptions"))
                .timeout(aiProperties.requestTimeout().multipliedBy(2))
                .header("Authorization", "Bearer " + apiKey)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(multipart.toByteArray()))
                .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            throw new IllegalStateException("OpenAI transcription HTTP " + response.statusCode());
        }

        JsonNode root = objectMapper.readTree(response.body());
        JsonNode segmentsNode = root.get("segments");
        if (segmentsNode != null && segmentsNode.isArray() && !segmentsNode.isEmpty()) {
            List<TranscriptParser.ChunkSegment> parsed = new ArrayList<>();
            for (JsonNode s : segmentsNode) {
                long localStart = Math.round(s.path("start").asDouble(0.0) * 1000.0);
                long localEnd = Math.round(s.path("end").asDouble(0.0) * 1000.0);
                String text = s.path("text").asText("").trim();
                if (!text.isEmpty()) {
                    parsed.add(new TranscriptParser.ChunkSegment(chunk.offsetMs(), localStart, localEnd, text));
                }
            }
            if (!parsed.isEmpty()) {
                return parsed;
            }
        }

        String plainText = root.path("text").asText("").trim();
        return splitPlainChunkTextProportional(chunk.offsetMs(), chunk.durationMs(), plainText);
    }

    static List<TranscriptParser.ChunkSegment> splitPlainChunkTextProportional(
            long chunkOffsetMs,
            long chunkDurationMs,
            String plainText
    ) {
        if (plainText == null || plainText.isBlank()) {
            return List.of();
        }
        String[] sentences = plainText.trim().split("(?<=[.!?])\\s+");
        int totalChars = 0;
        List<String> nonEmpty = new ArrayList<>();
        for (String s : sentences) {
            String t = s.trim();
            if (!t.isEmpty()) {
                nonEmpty.add(t);
                totalChars += t.length();
            }
        }
        if (nonEmpty.isEmpty()) {
            return List.of();
        }

        List<TranscriptParser.ChunkSegment> out = new ArrayList<>(nonEmpty.size());
        long cursorMs = 0L;
        long safeDur = Math.max(1000L, chunkDurationMs);
        for (int i = 0; i < nonEmpty.size(); i++) {
            String sentence = nonEmpty.get(i);
            long slice = (i == nonEmpty.size() - 1)
                    ? (safeDur - cursorMs)
                    : Math.max(500L, Math.round((double) sentence.length() / totalChars * safeDur));
            long end = Math.min(safeDur, cursorMs + slice);
            out.add(new TranscriptParser.ChunkSegment(chunkOffsetMs, cursorMs, Math.max(cursorMs + 500L, end), sentence));
            cursorMs = end;
        }
        return out;
    }

    @Transactional
    protected void markTranscriptionFailed(UUID documentId) {
        documentRepository.findById(documentId).ifPresent(d -> {
            d.setTranscriptStatus("failed");
            d.setUpdatedAt(Instant.now(clock));
            documentRepository.save(d);
        });
    }

    private static void writeFormField(
            ByteArrayOutputStream out,
            String boundary,
            String name,
            String value
    ) {
        String part = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n"
                + value + "\r\n";
        out.writeBytes(part.getBytes(StandardCharsets.UTF_8));
    }

    private static void writeFileField(
            ByteArrayOutputStream out,
            String boundary,
            String fieldName,
            String filename,
            String contentType,
            byte[] bytes
    ) {
        String header = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + fieldName + "\"; filename=\"" + filename + "\"\r\n"
                + "Content-Type: " + contentType + "\r\n\r\n";
        out.writeBytes(header.getBytes(StandardCharsets.UTF_8));
        out.writeBytes(bytes);
        out.writeBytes("\r\n".getBytes(StandardCharsets.UTF_8));
    }

    private static void deleteQuietly(Path dir) {
        if (dir == null || !Files.exists(dir)) {
            return;
        }
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }
}
