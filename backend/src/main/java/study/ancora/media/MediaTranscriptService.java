package study.ancora.media;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectResponse;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.LibraryProperties;
import study.ancora.library.pipeline.DocumentChunkService;
import study.ancora.library.pipeline.LanguageAndSearchConfigResolver;
import study.ancora.storage.StorageProperties;

/**
 * Persistenza e paginazione a blocchi di minutaggio delle trascrizioni (F-71, F-73, F-76, NF-24)
 * e generazione URL firmati con Range request per le varianti media original, low (480p) e audio (Opus)
 * (F-77, F-80, NF-05, NF-27).
 */
@Service
public class MediaTranscriptService {

    private static final Logger log = LoggerFactory.getLogger(MediaTranscriptService.class);
    private static final long DEFAULT_WINDOW_MS = 30L * 60L * 1000L; // blocchi da 30 minuti (NF-24)
    private static final int MAX_SEGMENTS_PER_BLOCK = 600;
    private static final int MAX_EXTRACTED_CHARS = 180_000;

    private final DocumentRepository documentRepository;
    private final JdbcTemplate jdbcTemplate;
    private final LanguageAndSearchConfigResolver languageResolver;
    private final DocumentChunkService documentChunkService;
    private final S3Client s3Client;
    private final S3Presigner s3Presigner;
    private final StorageProperties storageProperties;
    private final LibraryProperties libraryProperties;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    public MediaTranscriptService(
            DocumentRepository documentRepository,
            JdbcTemplate jdbcTemplate,
            LanguageAndSearchConfigResolver languageResolver,
            DocumentChunkService documentChunkService,
            S3Client s3Client,
            S3Presigner s3Presigner,
            StorageProperties storageProperties,
            LibraryProperties libraryProperties,
            PlatformTransactionManager transactionManager,
            Clock clock
    ) {
        this.documentRepository = documentRepository;
        this.jdbcTemplate = jdbcTemplate;
        this.languageResolver = languageResolver;
        this.documentChunkService = documentChunkService;
        this.s3Client = s3Client;
        this.s3Presigner = s3Presigner;
        this.storageProperties = storageProperties;
        this.libraryProperties = libraryProperties;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    @Transactional
    public MediaDtos.TranscriptWindowResponse uploadManualOrSubtitleTranscript(
            UUID userId,
            UUID documentId,
            MediaDtos.UploadTranscriptRequest request
    ) {
        DocumentEntity doc = requireOwnedMediaDocument(userId, documentId);
        String detectedFormat = TranscriptParser.detectFormat(request.format(), request.content());
        List<TranscriptParser.ParsedSegment> parsed =
                TranscriptParser.parse(detectedFormat, request.content(), doc.getDurationMs());

        String source = ("srt".equals(detectedFormat) || "vtt".equals(detectedFormat) || "sbv".equals(detectedFormat))
                ? "subtitle_file"
                : "pasted";

        saveParsedSegments(doc, parsed, source);
        return getTranscriptWindow(userId, documentId, 0L, DEFAULT_WINDOW_MS, MAX_SEGMENTS_PER_BLOCK);
    }

    @Transactional
    public void saveParsedSegments(
            DocumentEntity doc,
            List<TranscriptParser.ParsedSegment> segments,
            String transcriptSource
    ) {
        UUID userId = doc.getUserId();
        UUID documentId = doc.getId();
        Instant now = Instant.now(clock);

        StringBuilder fullText = new StringBuilder();
        for (TranscriptParser.ParsedSegment seg : segments) {
            if (fullText.length() < MAX_EXTRACTED_CHARS) {
                if (!fullText.isEmpty()) {
                    fullText.append(' ');
                }
                fullText.append(seg.text());
            }
        }
        String extracted = fullText.length() > MAX_EXTRACTED_CHARS
                ? fullText.substring(0, MAX_EXTRACTED_CHARS)
                : fullText.toString();

        String detectedLang = languageResolver.detectLanguage(extracted, doc.getLanguage());
        String searchConfig = LanguageAndSearchConfigResolver.toPostgresSearchConfig(detectedLang);

        jdbcTemplate.update(
                "DELETE FROM transcript_segments WHERE document_id = ? AND user_id = ?",
                documentId,
                userId
        );

        Timestamp createdTs = Timestamp.from(now);
        if (!segments.isEmpty()) {
            jdbcTemplate.batchUpdate(
                    """
                    INSERT INTO transcript_segments (
                        id, user_id, document_id, idx, start_ms, end_ms, text, search_config, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    new org.springframework.jdbc.core.BatchPreparedStatementSetter() {
                        @Override
                        public void setValues(java.sql.PreparedStatement ps, int i) throws java.sql.SQLException {
                            TranscriptParser.ParsedSegment s = segments.get(i);
                            ps.setObject(1, UUID.randomUUID());
                            ps.setObject(2, userId);
                            ps.setObject(3, documentId);
                            ps.setInt(4, i);
                            ps.setLong(5, s.startMs());
                            ps.setLong(6, s.endMs());
                            ps.setString(7, s.text());
                            ps.setString(8, searchConfig);
                            ps.setTimestamp(9, createdTs);
                        }

                        @Override
                        public int getBatchSize() {
                            return segments.size();
                        }
                    }
            );
        }

        if (doc.getDurationMs() == null && !segments.isEmpty()) {
            doc.setDurationMs(segments.getLast().endMs());
        }
        doc.setLanguage(detectedLang);
        doc.setSearchConfig(searchConfig);
        doc.setExtractedText(extracted);
        doc.setTranscriptStatus("ready");
        doc.setTranscriptSource(transcriptSource);
        doc.setUpdatedAt(now);
        documentRepository.save(doc);
        documentChunkService.indexMediaTranscriptChunks(userId, documentId, searchConfig);
    }

    /**
     * Ripara in modo idempotente le trascrizioni già salvate da sottotitoli YouTube OAuth o file .vtt/.srt
     * che contengono duplicati roll-up o micro-cue non normalizzati (F-71, F-73, F-183).
     * Nessun testo della trascrizione viene mai scritto nei log (NF-12).
     */
    public int repairExistingRollUpTranscripts() {
        List<UUID> candidateDocIds = jdbcTemplate.queryForList(
                """
                SELECT id
                FROM documents
                WHERE render_kind = 'media'
                  AND transcript_status = 'ready'
                  AND transcript_source IN ('youtube_oauth', 'subtitle_file')
                """,
                UUID.class
        );
        int repairedCount = 0;
        for (UUID docId : candidateDocIds) {
            try {
                List<TranscriptParser.ParsedSegment> current = loadParsedSegments(docId);
                if (current.isEmpty()) {
                    continue;
                }
                List<TranscriptParser.ParsedSegment> normalized = TranscriptParser.normalizeCueSegments(current);
                if (normalized.isEmpty() || normalized.equals(current)) {
                    continue;
                }

                Boolean repaired = transactionTemplate.execute(status -> {
                    List<UUID> locked = jdbcTemplate.queryForList(
                            "SELECT id FROM documents WHERE id = ? FOR UPDATE",
                            UUID.class,
                            docId
                    );
                    if (locked.isEmpty()) {
                        return Boolean.FALSE;
                    }
                    DocumentEntity doc = documentRepository.findById(docId).orElse(null);
                    if (doc == null
                            || !"media".equals(doc.getRenderKind())
                            || !"ready".equals(doc.getTranscriptStatus())
                            || (!"youtube_oauth".equals(doc.getTranscriptSource())
                                    && !"subtitle_file".equals(doc.getTranscriptSource()))) {
                        return Boolean.FALSE;
                    }
                    List<TranscriptParser.ParsedSegment> lockedCurrent = loadParsedSegments(docId);
                    if (lockedCurrent.isEmpty()) {
                        return Boolean.FALSE;
                    }
                    List<TranscriptParser.ParsedSegment> lockedNormalized =
                            TranscriptParser.normalizeCueSegments(lockedCurrent);
                    if (lockedNormalized.isEmpty() || lockedNormalized.equals(lockedCurrent)) {
                        return Boolean.FALSE;
                    }
                    saveParsedSegments(doc, lockedNormalized, doc.getTranscriptSource());
                    log.info("Repaired roll-up transcript documentId={} segmentsBefore={} segmentsAfter={}",
                            docId, lockedCurrent.size(), lockedNormalized.size());
                    return Boolean.TRUE;
                });
                if (Boolean.TRUE.equals(repaired)) {
                    repairedCount++;
                }
            } catch (Exception ex) {
                log.warn("Roll-up transcript repair skipped for documentId={}: {}",
                        docId, ex.getClass().getSimpleName());
            }
        }
        return repairedCount;
    }

    private List<TranscriptParser.ParsedSegment> loadParsedSegments(UUID documentId) {
        return jdbcTemplate.query(
                """
                SELECT start_ms, end_ms, text
                FROM transcript_segments
                WHERE document_id = ?
                ORDER BY idx ASC, start_ms ASC
                """,
                (rs, rowNum) -> new TranscriptParser.ParsedSegment(
                        rs.getLong("start_ms"),
                        rs.getLong("end_ms"),
                        rs.getString("text")
                ),
                documentId
        );
    }

    @Transactional(readOnly = true)
    public MediaDtos.TranscriptWindowResponse getTranscriptWindow(
            UUID userId,
            UUID documentId,
            Long fromMsParam,
            Long toMsParam,
            Integer limitParam
    ) {
        DocumentEntity doc = requireOwnedMediaDocument(userId, documentId);
        long fromMs = fromMsParam != null ? Math.max(0L, fromMsParam) : 0L;
        long toMs = toMsParam != null && toMsParam > fromMs ? toMsParam : fromMs + DEFAULT_WINDOW_MS;
        int limit = limitParam == null ? MAX_SEGMENTS_PER_BLOCK : Math.clamp(limitParam, 1, 1000);

        Integer totalObj = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM transcript_segments WHERE document_id = ? AND user_id = ?",
                Integer.class,
                documentId,
                userId
        );
        int totalSegments = totalObj != null ? totalObj : 0;

        List<MediaDtos.TranscriptSegmentDto> fetched = jdbcTemplate.query(
                """
                SELECT id, idx, start_ms, end_ms, text
                FROM transcript_segments
                WHERE document_id = ?
                  AND user_id = ?
                  AND end_ms > ?
                  AND start_ms < ?
                ORDER BY start_ms ASC, idx ASC
                LIMIT ?
                """,
                (rs, rowNum) -> new MediaDtos.TranscriptSegmentDto(
                        rs.getObject("id", UUID.class),
                        rs.getInt("idx"),
                        rs.getLong("start_ms"),
                        rs.getLong("end_ms"),
                        rs.getString("text")
                ),
                documentId,
                userId,
                fromMs,
                toMs,
                limit + 1
        );

        boolean hasMoreInWindow = fetched.size() > limit;
        List<MediaDtos.TranscriptSegmentDto> page = hasMoreInWindow ? fetched.subList(0, limit) : fetched;

        Long nextFromMs = null;
        if (hasMoreInWindow && !page.isEmpty()) {
            nextFromMs = page.getLast().endMs();
        } else {
            Long nextAfterWindow = jdbcTemplate.queryForObject(
                    """
                    SELECT MIN(start_ms)
                    FROM transcript_segments
                    WHERE document_id = ? AND user_id = ? AND start_ms >= ?
                    """,
                    Long.class,
                    documentId,
                    userId,
                    toMs
            );
            if (nextAfterWindow != null) {
                nextFromMs = nextAfterWindow;
            }
        }

        return new MediaDtos.TranscriptWindowResponse(
                documentId,
                doc.getTranscriptStatus(),
                doc.getTranscriptSource(),
                doc.getDurationMs(),
                fromMs,
                toMs,
                nextFromMs,
                totalSegments,
                page
        );
    }

    @Transactional(readOnly = true)
    public MediaDtos.TranscriptSearchResponse searchTranscriptSegments(
            UUID userId,
            UUID documentId,
            String rawQuery
    ) {
        requireOwnedMediaDocument(userId, documentId);
        String trimmed = rawQuery == null ? "" : rawQuery.trim();
        if (trimmed.length() > 200) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-search-query",
                    "Ricerca troppo lunga",
                    "Il testo cercato non può superare i 200 caratteri."
            );
        }
        if (trimmed.length() < 2) {
            return new MediaDtos.TranscriptSearchResponse(documentId, trimmed, List.of());
        }
        String likePattern = "%" + escapeLike(trimmed.toLowerCase(Locale.ROOT)) + "%";
        List<MediaDtos.TranscriptSegmentDto> hits = jdbcTemplate.query(
                """
                SELECT id, idx, start_ms, end_ms, text
                FROM transcript_segments
                WHERE user_id = ?
                  AND document_id = ?
                  AND (
                      tsv @@ websearch_to_tsquery('italian', ?)
                      OR tsv @@ websearch_to_tsquery('english', ?)
                      OR tsv @@ websearch_to_tsquery('simple', ?)
                      OR LOWER(text) LIKE ? ESCAPE '\\'
                  )
                ORDER BY start_ms ASC, idx ASC
                LIMIT 80
                """,
                (rs, rowNum) -> new MediaDtos.TranscriptSegmentDto(
                        rs.getObject("id", UUID.class),
                        rs.getInt("idx"),
                        rs.getLong("start_ms"),
                        rs.getLong("end_ms"),
                        rs.getString("text")
                ),
                userId,
                documentId,
                trimmed,
                trimmed,
                trimmed,
                likePattern
        );
        return new MediaDtos.TranscriptSearchResponse(documentId, trimmed, hits);
    }

    private static String escapeLike(String input) {
        return input
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
    }

    @Transactional
    public MediaDtos.SignedMediaVariantResponse resolveSignedMediaVariant(
            UUID userId,
            UUID documentId,
            String rawVariant
    ) {
        return resolveSignedMediaVariant(userId, documentId, rawVariant, true);
    }

    @Transactional
    public MediaDtos.SignedMediaVariantResponse resolveSignedMediaVariant(
            UUID userId,
            UUID documentId,
            String rawVariant,
            boolean recordOpen
    ) {
        DocumentEntity doc = requireOwnedMediaDocument(userId, documentId);
        if ("youtube".equalsIgnoreCase(doc.getMediaSource())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "youtube-embedded-only",
                    "Riproduzione tramite YouTube",
                    "I video YouTube si riproducono direttamente con il player incorporato ufficiale."
            );
        }
        if (!"ready".equals(doc.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "media-not-ready",
                    "Contenuto in elaborazione",
                    "Il file video o audio è ancora in elaborazione."
            );
        }

        String requested = rawVariant == null || rawVariant.isBlank()
                ? "low"
                : rawVariant.trim().toLowerCase(Locale.ROOT);
        if (!"original".equals(requested) && !"low".equals(requested) && !"audio".equals(requested)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-media-variant",
                    "Variante non valida",
                    "La variante richiesta deve essere 'original', 'low' o 'audio'."
            );
        }

        String resolvedVariant;
        String targetKey;
        String contentType;

        switch (requested) {
            case "audio" -> {
                if (doc.getAudioKey() != null && !doc.getAudioKey().isBlank()) {
                    resolvedVariant = "audio";
                    targetKey = doc.getAudioKey();
                    contentType = "audio/ogg";
                } else {
                    resolvedVariant = "original";
                    targetKey = doc.getOriginalKey();
                    contentType = contentTypeForOriginal(doc.getOriginalFormat());
                }
            }
            case "low" -> {
                // F-80: Finché la versione 480p non è pronta si riproduce l'originale!
                if (doc.getVideoLowKey() != null && !doc.getVideoLowKey().isBlank()) {
                    resolvedVariant = "low";
                    targetKey = doc.getVideoLowKey();
                    contentType = "video/mp4";
                } else {
                    resolvedVariant = "original";
                    targetKey = doc.getOriginalKey();
                    contentType = contentTypeForOriginal(doc.getOriginalFormat());
                }
            }
            default -> {
                resolvedVariant = "original";
                targetKey = doc.getOriginalKey();
                contentType = contentTypeForOriginal(doc.getOriginalFormat());
            }
        }

        if (targetKey == null || targetKey.isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "media-file-missing",
                    "File non disponibile",
                    "Il file multimediale non è più disponibile nello storage."
            );
        }

        Instant now = Instant.now(clock);
        if (recordOpen) {
            doc.setLastOpenedAt(now);
            documentRepository.save(doc);
        }

        Long exactBytes = null;
        String etag = null;
        try {
            HeadObjectResponse head = s3Client.headObject(HeadObjectRequest.builder()
                    .bucket(storageProperties.bucket())
                    .key(targetKey)
                    .build());
            if (head.contentLength() != null && head.contentLength() > 0) {
                exactBytes = head.contentLength();
            }
            if (head.eTag() != null && !head.eTag().isBlank()) {
                etag = head.eTag().trim();
            }
        } catch (Exception ignored) {
            // Best-effort: se HeadObject non risponde restituiamo comunque l'URL firmato
        }

        String signedUrl = s3Presigner.presignGetObject(GetObjectPresignRequest.builder()
                        .signatureDuration(libraryProperties.signedUrlTtl())
                        .getObjectRequest(GetObjectRequest.builder()
                                .bucket(storageProperties.bucket())
                                .key(targetKey)
                                .build())
                        .build())
                .url()
                .toString();

        return new MediaDtos.SignedMediaVariantResponse(
                signedUrl,
                requested,
                resolvedVariant,
                contentType,
                doc.getDurationMs(),
                now.plus(libraryProperties.signedUrlTtl()),
                exactBytes,
                etag
        );
    }

    public DocumentEntity requireOwnedMediaDocument(UUID userId, UUID documentId) {
        DocumentEntity doc = documentRepository.findByIdAndUserId(documentId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Contenuto non trovato",
                        "Il contenuto richiesto non esiste nella tua libreria."
                ));
        if (!"media".equals(doc.getRenderKind())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "not-a-media-document",
                    "Contenuto non multimediale",
                    "Questa operazione è disponibile solo per video e audio."
            );
        }
        return doc;
    }

    private static String contentTypeForOriginal(String format) {
        return SupportedMediaFormat.fromExtension("file." + format)
                .map(SupportedMediaFormat::contentType)
                .orElse("application/octet-stream");
    }
}
