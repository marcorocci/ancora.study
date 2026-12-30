package study.ancora.library;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.core.ResponseBytes;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.Delete;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectResponse;
import software.amazon.awssdk.services.s3.model.ObjectIdentifier;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.pipeline.LanguageAndSearchConfigResolver;
import study.ancora.storage.StorageProperties;

/**
 * Libreria personale dell'utente: ricerca full-text IT/EN, filtri, metadati, tag,
 * posizione di lettura sincronizzata, avanzamento, eliminazione completa e URL firmati
 * con scadenza di 5 minuti (F-12..F-15, F-20..F-23, NF-05, NF-21, NF-22, NF-24, NF-34).
 */
@Service
public class LibraryService {

    private static final Logger log = LoggerFactory.getLogger(LibraryService.class);
    private static final int DEFAULT_PAGE_LIMIT = 30;
    private static final int MAX_PAGE_LIMIT = 100;
    private static final Set<String> VALID_LOCATOR_KINDS = Set.of("pdf", "ebook", "media");
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };

    private final DocumentRepository documentRepository;
    private final UserRepository userRepository;
    private final JdbcTemplate jdbcTemplate;
    private final S3Client s3Client;
    private final S3Presigner s3Presigner;
    private final StorageProperties storageProperties;
    private final LibraryProperties libraryProperties;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public LibraryService(
            DocumentRepository documentRepository,
            UserRepository userRepository,
            JdbcTemplate jdbcTemplate,
            S3Client s3Client,
            S3Presigner s3Presigner,
            StorageProperties storageProperties,
            LibraryProperties libraryProperties,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.documentRepository = documentRepository;
        this.userRepository = userRepository;
        this.jdbcTemplate = jdbcTemplate;
        this.s3Client = s3Client;
        this.s3Presigner = s3Presigner;
        this.storageProperties = storageProperties;
        this.libraryProperties = libraryProperties;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public LibraryDtos.DocumentPageResponse listDocuments(
            UUID userId,
            String q,
            List<UUID> tagIds,
            String format,
            String category,
            String sort,
            String cursor,
            Integer limit
    ) {
        return listDocuments(userId, q, tagIds, format, category, false, sort, cursor, limit);
    }

    @Transactional(readOnly = true)
    public LibraryDtos.DocumentPageResponse listDocuments(
            UUID userId,
            String q,
            List<UUID> tagIds,
            String format,
            String category,
            boolean includeGrouped,
            String sort,
            String cursor,
            Integer limit
    ) {
        int effectiveLimit = limit == null ? DEFAULT_PAGE_LIMIT : Math.clamp(limit, 1, MAX_PAGE_LIMIT);
        String normalizedSort = normalizeSort(sort);

        StringBuilder where = new StringBuilder(" WHERE d.user_id = ? AND d.hidden_at IS NULL");
        List<Object> filterParams = new ArrayList<>();
        filterParams.add(userId);

        if (q != null && !q.isBlank()) {
            String trimmedQ = q.trim();
            String likePattern = "%" + escapeLike(trimmedQ.toLowerCase(Locale.ROOT)) + "%";
            where.append("""
                     AND (
                         d.tsv @@ websearch_to_tsquery('italian', ?)
                         OR d.tsv @@ websearch_to_tsquery('english', ?)
                         OR d.tsv @@ websearch_to_tsquery('simple', ?)
                         OR LOWER(d.title) LIKE ? ESCAPE '\\'
                         OR LOWER(COALESCE(d.author, '')) LIKE ? ESCAPE '\\'
                     )
                    """);
            filterParams.add(trimmedQ);
            filterParams.add(trimmedQ);
            filterParams.add(trimmedQ);
            filterParams.add(likePattern);
            filterParams.add(likePattern);
        }

        if (tagIds != null && !tagIds.isEmpty()) {
            Set<UUID> uniqueTags = new LinkedHashSet<>(tagIds);
            for (UUID tagId : uniqueTags) {
                if (tagId != null) {
                    where.append(" AND EXISTS (SELECT 1 FROM document_tags dt WHERE dt.document_id = d.id AND dt.tag_id = ?)");
                    filterParams.add(tagId);
                }
            }
        }

        if (format != null && !format.isBlank()) {
            where.append(" AND d.original_format = ?");
            filterParams.add(format.trim().toLowerCase(Locale.ROOT));
        }

        if (category != null && !category.isBlank() && !"all".equalsIgnoreCase(category)) {
            switch (category.trim().toLowerCase(Locale.ROOT)) {
                case "book" -> where.append(" AND d.original_format IN ('epub', 'mobi', 'azw3', 'fb2', 'cbz')");
                case "document" -> where.append(" AND d.original_format IN ('pdf', 'docx', 'odt', 'rtf', 'txt', 'md', 'html')");
                case "media" -> where.append(" AND d.render_kind = 'media'");
                default -> {
                }
            }
        }

        boolean hasExplicitSearchOrFilter = (q != null && !q.isBlank())
                || (tagIds != null && !tagIds.isEmpty())
                || (format != null && !format.isBlank() && !"all".equalsIgnoreCase(format))
                || (category != null && !category.isBlank() && !"all".equalsIgnoreCase(category));

        // F-182: nella vista predefinita senza filtri, nasconde i singoli episodi YouTube raggruppati nei Progetti
        if (!includeGrouped && !hasExplicitSearchOrFilter) {
            where.append("""
                     AND NOT EXISTS (
                         SELECT 1 FROM study_project_sources sps
                         JOIN study_projects sp ON sp.id = sps.project_id AND sp.user_id = d.user_id
                         WHERE sps.document_id = d.id AND sps.grouped_in_project = TRUE
                     )
                    """);
        }

        Long totalCountObj = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM documents d" + where,
                Long.class,
                filterParams.toArray()
        );
        long totalCount = totalCountObj != null ? totalCountObj : 0L;

        StringBuilder pageWhere = new StringBuilder(where);
        List<Object> pageParams = new ArrayList<>(filterParams);

        if (cursor != null && !cursor.isBlank()) {
            DecodedCursor decoded = decodeCursor(cursor);
            switch (normalizedSort) {
                case "title" -> {
                    pageWhere.append(" AND (LOWER(d.title), d.id) > (?, ?)");
                    pageParams.add(decoded.key());
                    pageParams.add(decoded.id());
                }
                case "created_at" -> {
                    Instant ts = parseCursorInstant(decoded.key());
                    pageWhere.append(" AND (d.created_at, d.id) < (?, ?)");
                    pageParams.add(OffsetDateTime.ofInstant(ts, ZoneOffset.UTC));
                    pageParams.add(decoded.id());
                }
                default -> {
                    Instant ts = parseCursorInstant(decoded.key());
                    pageWhere.append(" AND (COALESCE(d.last_opened_at, d.created_at), d.id) < (?, ?)");
                    pageParams.add(OffsetDateTime.ofInstant(ts, ZoneOffset.UTC));
                    pageParams.add(decoded.id());
                }
            }
        }

        String orderBy = switch (normalizedSort) {
            case "title" -> " ORDER BY LOWER(d.title) ASC, d.id ASC";
            case "created_at" -> " ORDER BY d.created_at DESC, d.id DESC";
            default -> " ORDER BY COALESCE(d.last_opened_at, d.created_at) DESC, d.id DESC";
        };

        pageParams.add(effectiveLimit + 1);
        String selectSql = """
                SELECT d.id, d.user_id, d.title, d.author, d.language, d.search_config,
                       d.original_format, d.render_kind, d.original_key, d.render_key, d.cover_key,
                       d.size_bytes, d.page_count, d.status, d.error,
                       d.media_source, d.youtube_video_id, d.source_url, d.duration_ms,
                       d.audio_key, d.video_low_key, d.transcript_status, d.transcript_source,
                       d.ocr_status, d.ocr_language, d.ocr_pages_missing_text, d.ocr_pages_done,
                       d.ocr_cancel_requested, d.ocr_force,
                       d.ocr_error, d.ocr_completed_at, d.render_version, d.sample_key,
                       d.last_opened_at, d.created_at, d.updated_at,
                       COALESCE(rp.progress, 0.0) AS reading_progress,
                       rp.locator::text AS reading_locator_json
                FROM documents d
                LEFT JOIN reading_positions rp
                       ON rp.document_id = d.id AND rp.user_id = d.user_id
                """ + pageWhere + orderBy + " LIMIT ?";

        List<RowWithPosition> fetched = jdbcTemplate.query(selectSql, (rs, rowNum) -> {
            DocumentEntity d = new DocumentEntity();
            d.setId(rs.getObject("id", UUID.class));
            d.setUserId(rs.getObject("user_id", UUID.class));
            d.setTitle(rs.getString("title"));
            d.setAuthor(rs.getString("author"));
            d.setLanguage(rs.getString("language"));
            d.setSearchConfig(rs.getString("search_config"));
            d.setOriginalFormat(rs.getString("original_format"));
            d.setRenderKind(rs.getString("render_kind"));
            d.setOriginalKey(rs.getString("original_key"));
            d.setRenderKey(rs.getString("render_key"));
            d.setCoverKey(rs.getString("cover_key"));
            d.setSizeBytes(rs.getLong("size_bytes"));
            int pages = rs.getInt("page_count");
            d.setPageCount(rs.wasNull() ? null : pages);
            d.setStatus(rs.getString("status"));
            d.setError(rs.getString("error"));
            d.setMediaSource(rs.getString("media_source"));
            d.setYoutubeVideoId(rs.getString("youtube_video_id"));
            d.setSourceUrl(rs.getString("source_url"));
            long durMs = rs.getLong("duration_ms");
            d.setDurationMs(rs.wasNull() ? null : durMs);
            d.setAudioKey(rs.getString("audio_key"));
            d.setVideoLowKey(rs.getString("video_low_key"));
            d.setTranscriptStatus(rs.getString("transcript_status"));
            d.setTranscriptSource(rs.getString("transcript_source"));
            d.setOcrStatus(rs.getString("ocr_status"));
            d.setOcrLanguage(rs.getString("ocr_language"));
            d.setOcrPagesMissingText(rs.getInt("ocr_pages_missing_text"));
            d.setOcrPagesDone(rs.getInt("ocr_pages_done"));
            d.setOcrCancelRequested(rs.getBoolean("ocr_cancel_requested"));
            d.setOcrForce(rs.getBoolean("ocr_force"));
            d.setOcrError(rs.getString("ocr_error"));
            OffsetDateTime ocrCompleted = rs.getObject("ocr_completed_at", OffsetDateTime.class);
            d.setOcrCompletedAt(ocrCompleted != null ? ocrCompleted.toInstant() : null);
            d.setRenderVersion(rs.getInt("render_version"));
            d.setSampleKey(rs.getString("sample_key"));
            OffsetDateTime lastOpened = rs.getObject("last_opened_at", OffsetDateTime.class);
            d.setLastOpenedAt(lastOpened != null ? lastOpened.toInstant() : null);
            OffsetDateTime createdAt = rs.getObject("created_at", OffsetDateTime.class);
            d.setCreatedAt(createdAt != null ? createdAt.toInstant() : null);
            OffsetDateTime updatedAt = rs.getObject("updated_at", OffsetDateTime.class);
            d.setUpdatedAt(updatedAt != null ? updatedAt.toInstant() : null);

            double progress = rs.getDouble("reading_progress");
            Map<String, Object> locator = parseLocatorJson(rs.getString("reading_locator_json"));
            return new RowWithPosition(d, progress, locator);
        }, pageParams.toArray());

        boolean hasMore = fetched.size() > effectiveLimit;
        List<RowWithPosition> pageRows = hasMore ? fetched.subList(0, effectiveLimit) : fetched;

        List<UUID> docIds = pageRows.stream().map(r -> r.doc().getId()).toList();
        List<UUID> mediaReadyTranscriptIds = pageRows.stream()
                .map(RowWithPosition::doc)
                .filter(d -> "media".equals(d.getRenderKind()) && "ready".equals(d.getTranscriptStatus()))
                .map(DocumentEntity::getId)
                .toList();
        Map<UUID, List<LibraryDtos.TagSummary>> tagsByDoc = loadTagsForDocuments(userId, docIds);
        Map<UUID, Long> highlightsByDoc = loadActiveCountsByDocument(userId, docIds, "highlights");
        Map<UUID, Long> notesByDoc = loadActiveCountsByDocument(userId, docIds, "notes");
        Map<UUID, Long> cardsByDoc = loadActiveCountsByDocument(userId, docIds, "cards");
        Map<UUID, Instant> transcriptUpdatedByDoc = loadTranscriptUpdatedAtByDocument(userId, mediaReadyTranscriptIds);

        List<LibraryDtos.DocumentResponse> items = pageRows.stream()
                .map(r -> LibraryDtos.DocumentResponse.fromEntity(
                        r.doc(),
                        tagsByDoc.getOrDefault(r.doc().getId(), List.of()),
                        r.progress(),
                        r.locator(),
                        highlightsByDoc.getOrDefault(r.doc().getId(), 0L),
                        notesByDoc.getOrDefault(r.doc().getId(), 0L),
                        cardsByDoc.getOrDefault(r.doc().getId(), 0L),
                        transcriptUpdatedByDoc.get(r.doc().getId())
                ))
                .toList();

        String nextCursor = null;
        if (hasMore && !pageRows.isEmpty()) {
            DocumentEntity last = pageRows.get(pageRows.size() - 1).doc();
            nextCursor = encodeCursor(normalizedSort, last);
        }

        return new LibraryDtos.DocumentPageResponse(items, nextCursor, totalCount);
    }

    @Transactional(readOnly = true)
    public LibraryDtos.DocumentResponse getDocument(UUID userId, UUID documentId) {
        DocumentEntity doc = requireUserDocument(userId, documentId);
        return buildDocumentResponseWithPosition(userId, doc);
    }

    @Transactional
    public LibraryDtos.DocumentResponse patchDocument(
            UUID userId,
            UUID documentId,
            LibraryDtos.PatchDocumentRequest request
    ) {
        DocumentEntity doc = requireUserDocument(userId, documentId);

        if (request.title() != null) {
            String trimmedTitle = request.title().trim();
            if (trimmedTitle.isEmpty()) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-title",
                        "Titolo non valido",
                        "Il titolo del documento non può essere vuoto."
                );
            }
            doc.setTitle(trimmedTitle);
        }

        if (request.author() != null) {
            String trimmedAuthor = request.author().trim();
            doc.setAuthor(trimmedAuthor.isEmpty() ? null : trimmedAuthor);
        }

        if (request.language() != null) {
            String normalizedLang = normalizeLanguageCode(request.language());
            String nextSearchConfig = LanguageAndSearchConfigResolver.toPostgresSearchConfig(normalizedLang);
            doc.setLanguage(normalizedLang);
            doc.setSearchConfig(nextSearchConfig);
            jdbcTemplate.update(
                    "UPDATE highlights SET search_config = ? WHERE document_id = ? AND user_id = ?",
                    nextSearchConfig,
                    documentId,
                    userId
            );
            jdbcTemplate.update(
                    "UPDATE notes SET search_config = ? WHERE document_id = ? AND user_id = ?",
                    nextSearchConfig,
                    documentId,
                    userId
            );
            jdbcTemplate.update(
                    "UPDATE transcript_segments SET search_config = ? WHERE document_id = ? AND user_id = ?",
                    nextSearchConfig,
                    documentId,
                    userId
            );
        }

        doc.setUpdatedAt(Instant.now(clock));
        documentRepository.save(doc);

        return buildDocumentResponseWithPosition(userId, doc);
    }

    @Transactional
    public LibraryDtos.DocumentResponse assignDocumentTags(
            UUID userId,
            UUID documentId,
            LibraryDtos.AssignTagsRequest request
    ) {
        DocumentEntity doc = requireUserDocument(userId, documentId);
        Set<UUID> uniqueTagIds = new LinkedHashSet<>();
        for (UUID tagId : request.tagIds()) {
            if (tagId != null) {
                uniqueTagIds.add(tagId);
            }
        }

        if (!uniqueTagIds.isEmpty()) {
            String placeholders = String.join(",", Collections.nCopies(uniqueTagIds.size(), "?"));
            List<Object> args = new ArrayList<>();
            args.add(userId);
            args.addAll(uniqueTagIds);
            Long ownedCount = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM tags WHERE user_id = ? AND id IN (" + placeholders + ")",
                    Long.class,
                    args.toArray()
            );
            if (ownedCount == null || ownedCount != uniqueTagIds.size()) {
                throw new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "tag-not-found",
                        "Tag non trovato",
                        "Uno o più tag indicati non appartengono al tuo account."
                );
            }
        }

        jdbcTemplate.update("DELETE FROM document_tags WHERE document_id = ?", documentId);
        for (UUID tagId : uniqueTagIds) {
            jdbcTemplate.update(
                    "INSERT INTO document_tags (document_id, tag_id) VALUES (?, ?)",
                    documentId,
                    tagId
            );
        }

        return buildDocumentResponseWithPosition(userId, doc);
    }

    @Transactional(readOnly = true)
    public LibraryDtos.ReadingPositionResponse getReadingPosition(UUID userId, UUID documentId) {
        requireUserDocument(userId, documentId);
        return queryReadingPosition(userId, documentId);
    }

    @Transactional
    public LibraryDtos.ReadingPositionResponse saveReadingPosition(
            UUID userId,
            UUID documentId,
            LibraryDtos.SavePositionRequest request
    ) {
        DocumentEntity doc = requireUserDocument(userId, documentId);

        Object kindObj = request.locator().get("kind");
        String kind = kindObj instanceof String s ? s.trim().toLowerCase(Locale.ROOT) : "";
        if (!VALID_LOCATOR_KINDS.contains(kind)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-locator",
                    "Posizione non valida",
                    "Il campo locator.kind deve essere 'pdf', 'ebook' o 'media'."
            );
        }

        String locatorJson;
        try {
            locatorJson = objectMapper.writeValueAsString(request.locator());
        } catch (Exception ex) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-locator",
                    "Posizione non valida",
                    "Impossibile serializzare la posizione di lettura."
            );
        }

        Instant now = Instant.now(clock);
        Instant effectiveUpdatedAt = (request.clientUpdatedAt() != null && request.clientUpdatedAt().isBefore(now))
                ? request.clientUpdatedAt()
                : now;

        jdbcTemplate.update(
                """
                INSERT INTO reading_positions (user_id, document_id, locator, progress, updated_at)
                VALUES (?, ?, ?::jsonb, ?, ?)
                ON CONFLICT (user_id, document_id) DO UPDATE
                SET locator = EXCLUDED.locator,
                    progress = EXCLUDED.progress,
                    updated_at = EXCLUDED.updated_at
                WHERE reading_positions.updated_at <= EXCLUDED.updated_at
                """,
                userId,
                documentId,
                locatorJson,
                request.progress(),
                Timestamp.from(effectiveUpdatedAt)
        );

        doc.setLastOpenedAt(now);
        documentRepository.save(doc);

        return queryReadingPosition(userId, documentId);
    }

    @Transactional
    public void deleteDocument(UUID userId, UUID documentId) {
        DocumentEntity doc = requireUserDocument(userId, documentId);
        purgeDocumentStorageAndRow(doc);
    }

    @Transactional
    public void purgeDocumentByAdmin(DocumentEntity doc) {
        purgeDocumentStorageAndRow(doc);
    }

    private void purgeDocumentStorageAndRow(DocumentEntity doc) {
        UUID userId = doc.getUserId();
        UUID documentId = doc.getId();

        Set<String> uniqueKeys = new LinkedHashSet<>();
        if (doc.getOriginalKey() != null && !doc.getOriginalKey().isBlank()) {
            uniqueKeys.add(doc.getOriginalKey());
        }
        if (doc.getRenderKey() != null && !doc.getRenderKey().isBlank()) {
            uniqueKeys.add(doc.getRenderKey());
        }
        if (doc.getCoverKey() != null && !doc.getCoverKey().isBlank()) {
            uniqueKeys.add(doc.getCoverKey());
        }
        if (doc.getAudioKey() != null && !doc.getAudioKey().isBlank()) {
            uniqueKeys.add(doc.getAudioKey());
        }
        if (doc.getVideoLowKey() != null && !doc.getVideoLowKey().isBlank()) {
            uniqueKeys.add(doc.getVideoLowKey());
        }
        List<ObjectIdentifier> s3Objects = uniqueKeys.stream()
                .map(k -> ObjectIdentifier.builder().key(k).build())
                .toList();

        if (!s3Objects.isEmpty()) {
            try {
                s3Client.deleteObjects(DeleteObjectsRequest.builder()
                        .bucket(storageProperties.bucket())
                        .delete(Delete.builder().objects(s3Objects).quiet(true).build())
                        .build());
            } catch (Exception ex) {
                log.warn("S3 object deletion warning for documentId={}: {}",
                        documentId, ex.getClass().getSimpleName());
            }
        }

        UserEntity user = userRepository.findById(userId).orElse(null);
        if (user != null && doc.getSizeBytes() > 0) {
            if ("media".equals(doc.getRenderKind())) {
                user.setVideoUsedBytes(Math.max(0L, user.getVideoUsedBytes() - doc.getSizeBytes()));
            } else {
                user.setStorageUsedBytes(Math.max(0L, user.getStorageUsedBytes() - doc.getSizeBytes()));
            }
            userRepository.save(user);
        }

        documentRepository.delete(doc);
        log.info("Deleted document and released quota userId={} documentId={} freedBytes={}",
                userId, documentId, doc.getSizeBytes());
    }

    @Transactional
    public String presignContentUrl(UUID userId, UUID documentId, boolean original) {
        return presignContentUrl(userId, documentId, original, true);
    }

    @Transactional
    public String presignContentUrl(UUID userId, UUID documentId, boolean original, boolean recordOpen) {
        DocumentEntity doc = requireUserDocument(userId, documentId);

        if (!original && !"ready".equals(doc.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "document-not-ready",
                    "Documento non ancora pronto",
                    "Il documento è ancora in elaborazione o si è verificato un errore."
            );
        }

        String targetKey = original
                ? doc.getOriginalKey()
                : (doc.getRenderKey() != null && !doc.getRenderKey().isBlank() ? doc.getRenderKey() : doc.getOriginalKey());

        if (targetKey == null || targetKey.isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "document-file-missing",
                    "File non disponibile",
                    "Il file associato al documento non è più presente sullo storage."
            );
        }

        if (recordOpen) {
            doc.setLastOpenedAt(Instant.now(clock));
            documentRepository.save(doc);
        }

        GetObjectRequest getReq = GetObjectRequest.builder()
                .bucket(storageProperties.bucket())
                .key(targetKey)
                .build();

        return s3Presigner.presignGetObject(GetObjectPresignRequest.builder()
                        .signatureDuration(libraryProperties.signedUrlTtl())
                        .getObjectRequest(getReq)
                        .build())
                .url()
                .toString();
    }

    @Transactional
    public LibraryDtos.SignedContentUrlResponse buildSignedContentUrlResponse(
            UUID userId,
            UUID documentId,
            boolean original
    ) {
        return buildSignedContentUrlResponse(userId, documentId, original, true);
    }

    @Transactional
    public LibraryDtos.SignedContentUrlResponse buildSignedContentUrlResponse(
            UUID userId,
            UUID documentId,
            boolean original,
            boolean recordOpen
    ) {
        DocumentEntity doc = requireUserDocument(userId, documentId);
        String signedUrl = presignContentUrl(userId, documentId, original, recordOpen);
        String targetKey = original
                ? doc.getOriginalKey()
                : (doc.getRenderKey() != null && !doc.getRenderKey().isBlank() ? doc.getRenderKey() : doc.getOriginalKey());

        long exactBytes = doc.getSizeBytes();
        String etag = null;
        if (targetKey != null && !targetKey.isBlank()) {
            try {
                HeadObjectResponse head = s3Client.headObject(HeadObjectRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(targetKey)
                        .build());
                Long headLen = head.contentLength();
                if (headLen != null && headLen > 0) {
                    exactBytes = headLen;
                }
                if (head.eTag() != null && !head.eTag().isBlank()) {
                    etag = head.eTag().trim();
                }
            } catch (Exception ignored) {
                // Fallback su sizeBytes salvato sul documento se HeadObject non è disponibile
            }
        }

        Instant expiresAt = Instant.now(clock).plus(libraryProperties.signedUrlTtl());
        return new LibraryDtos.SignedContentUrlResponse(
                signedUrl,
                doc.getRenderKind(),
                doc.getOriginalFormat(),
                exactBytes,
                expiresAt,
                etag
        );
    }

    @Transactional(readOnly = true)
    public byte[] loadCoverWebp(UUID userId, UUID documentId) {
        DocumentEntity doc = requireUserDocument(userId, documentId);
        if (doc.getCoverKey() == null || doc.getCoverKey().isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "cover-not-found",
                    "Copertina non disponibile",
                    "La copertina di questo documento non è ancora pronta."
            );
        }

        try {
            ResponseBytes<GetObjectResponse> bytes = s3Client.getObjectAsBytes(GetObjectRequest.builder()
                    .bucket(storageProperties.bucket())
                    .key(doc.getCoverKey())
                    .build());
            return bytes.asByteArray();
        } catch (Exception ex) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "cover-not-found",
                    "Copertina non disponibile",
                    "Impossibile leggere la copertina dallo storage."
            );
        }
    }

    private LibraryDtos.DocumentResponse buildDocumentResponseWithPosition(UUID userId, DocumentEntity doc) {
        List<UUID> single = List.of(doc.getId());
        List<LibraryDtos.TagSummary> tags = loadTagsForDocuments(userId, single)
                .getOrDefault(doc.getId(), List.of());
        long highlightCount = loadActiveCountsByDocument(userId, single, "highlights")
                .getOrDefault(doc.getId(), 0L);
        long noteCount = loadActiveCountsByDocument(userId, single, "notes")
                .getOrDefault(doc.getId(), 0L);
        long cardCount = loadActiveCountsByDocument(userId, single, "cards")
                .getOrDefault(doc.getId(), 0L);
        Instant transcriptUpdatedAt = ("media".equals(doc.getRenderKind()) && "ready".equals(doc.getTranscriptStatus()))
                ? loadTranscriptUpdatedAtByDocument(userId, single).get(doc.getId())
                : null;
        LibraryDtos.ReadingPositionResponse pos = queryReadingPosition(userId, doc.getId());
        return LibraryDtos.DocumentResponse.fromEntity(
                doc,
                tags,
                pos.progress(),
                pos.locator(),
                highlightCount,
                noteCount,
                cardCount,
                transcriptUpdatedAt
        );
    }

    private Map<UUID, Instant> loadTranscriptUpdatedAtByDocument(UUID userId, List<UUID> documentIds) {
        if (documentIds.isEmpty()) {
            return Map.of();
        }
        String placeholders = String.join(",", Collections.nCopies(documentIds.size(), "?"));
        List<Object> args = new ArrayList<>();
        args.add(userId);
        args.addAll(documentIds);

        Map<UUID, Instant> updatedByDoc = new LinkedHashMap<>();
        jdbcTemplate.query(
                "SELECT document_id, MAX(created_at) AS max_created_at FROM transcript_segments"
                        + " WHERE user_id = ? AND document_id IN (" + placeholders + ") GROUP BY document_id",
                rs -> {
                    Timestamp ts = rs.getTimestamp("max_created_at");
                    if (ts != null) {
                        updatedByDoc.put(rs.getObject("document_id", UUID.class), ts.toInstant());
                    }
                },
                args.toArray()
        );
        return updatedByDoc;
    }

    private Map<UUID, Long> loadActiveCountsByDocument(UUID userId, List<UUID> documentIds, String table) {
        if (documentIds.isEmpty()) {
            return Map.of();
        }
        String safeTable = switch (table) {
            case "highlights" -> "highlights";
            case "cards" -> "cards";
            default -> "notes";
        };
        String placeholders = String.join(",", Collections.nCopies(documentIds.size(), "?"));
        List<Object> args = new ArrayList<>();
        args.add(userId);
        args.addAll(documentIds);

        Map<UUID, Long> counts = new LinkedHashMap<>();
        jdbcTemplate.query(
                "SELECT document_id, COUNT(*) AS cnt FROM " + safeTable
                        + " WHERE user_id = ? AND deleted_at IS NULL AND document_id IN (" + placeholders
                        + ") GROUP BY document_id",
                rs -> {
                    counts.put(rs.getObject("document_id", UUID.class), rs.getLong("cnt"));
                },
                args.toArray()
        );
        return counts;
    }

    private LibraryDtos.ReadingPositionResponse queryReadingPosition(UUID userId, UUID documentId) {
        List<LibraryDtos.ReadingPositionResponse> rows = jdbcTemplate.query(
                """
                SELECT locator::text AS locator_json, progress, updated_at
                FROM reading_positions
                WHERE user_id = ? AND document_id = ?
                """,
                (rs, rowNum) -> {
                    Map<String, Object> locator = parseLocatorJson(rs.getString("locator_json"));
                    double progress = rs.getDouble("progress");
                    OffsetDateTime updated = rs.getObject("updated_at", OffsetDateTime.class);
                    return new LibraryDtos.ReadingPositionResponse(
                            documentId,
                            locator,
                            progress,
                            updated != null ? updated.toInstant() : null
                    );
                },
                userId,
                documentId
        );
        return rows.isEmpty()
                ? new LibraryDtos.ReadingPositionResponse(documentId, null, 0.0, null)
                : rows.getFirst();
    }

    private Map<String, Object> parseLocatorJson(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(json, MAP_TYPE);
        } catch (Exception ex) {
            return null;
        }
    }

    private DocumentEntity requireUserDocument(UUID userId, UUID documentId) {
        return documentRepository.findByIdAndUserId(documentId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Documento non trovato",
                        "Il documento richiesto non esiste nella tua libreria."
                ));
    }

    private Map<UUID, List<LibraryDtos.TagSummary>> loadTagsForDocuments(UUID userId, List<UUID> documentIds) {
        if (documentIds.isEmpty()) {
            return Map.of();
        }
        String placeholders = String.join(",", Collections.nCopies(documentIds.size(), "?"));
        List<Object> args = new ArrayList<>(documentIds);
        args.add(userId);

        Map<UUID, List<LibraryDtos.TagSummary>> result = new LinkedHashMap<>();
        jdbcTemplate.query(
                """
                SELECT dt.document_id, t.id, t.name
                FROM document_tags dt
                JOIN tags t ON t.id = dt.tag_id
                WHERE dt.document_id IN (%s) AND t.user_id = ?
                ORDER BY LOWER(t.name) ASC
                """.formatted(placeholders),
                rs -> {
                    UUID docId = rs.getObject("document_id", UUID.class);
                    UUID tagId = rs.getObject("id", UUID.class);
                    String name = rs.getString("name");
                    result.computeIfAbsent(docId, ignored -> new ArrayList<>())
                            .add(new LibraryDtos.TagSummary(tagId, name));
                },
                args.toArray()
        );
        return result;
    }

    private static String normalizeSort(String sort) {
        if (sort == null || sort.isBlank()) {
            return "last_read";
        }
        return switch (sort.trim().toLowerCase(Locale.ROOT)) {
            case "created_at", "added_at", "recent" -> "created_at";
            case "title" -> "title";
            default -> "last_read";
        };
    }

    private static String normalizeLanguageCode(String raw) {
        String lower = raw.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("it")) {
            return "it";
        }
        if (lower.startsWith("en")) {
            return "en";
        }
        int dash = lower.indexOf('-');
        return dash > 0 ? lower.substring(0, dash) : lower;
    }

    private static String escapeLike(String value) {
        return value.replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
    }

    private static String encodeCursor(String normalizedSort, DocumentEntity last) {
        String keyPart = switch (normalizedSort) {
            case "title" -> last.getTitle().toLowerCase(Locale.ROOT);
            case "created_at" -> last.getCreatedAt().toString();
            default -> (last.getLastOpenedAt() != null ? last.getLastOpenedAt() : last.getCreatedAt()).toString();
        };
        String payload = keyPart + "\n" + last.getId();
        return Base64.getUrlEncoder().withoutPadding().encodeToString(payload.getBytes(StandardCharsets.UTF_8));
    }

    private static DecodedCursor decodeCursor(String cursor) {
        try {
            String decoded = new String(Base64.getUrlDecoder().decode(cursor.trim()), StandardCharsets.UTF_8);
            int sep = decoded.lastIndexOf('\n');
            if (sep <= 0 || sep >= decoded.length() - 1) {
                throw new IllegalArgumentException("Separatore cursore mancante");
            }
            String key = decoded.substring(0, sep);
            UUID id = UUID.fromString(decoded.substring(sep + 1));
            return new DecodedCursor(key, id);
        } catch (Exception ex) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-cursor",
                    "Cursore non valido",
                    "Il cursore di paginazione fornito non è valido."
            );
        }
    }

    private static Instant parseCursorInstant(String value) {
        try {
            return Instant.parse(value);
        } catch (Exception ex) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-cursor",
                    "Cursore non valido",
                    "Il timestamp del cursore di paginazione non è valido."
            );
        }
    }

    private record DecodedCursor(String key, UUID id) {
    }

    private record RowWithPosition(DocumentEntity doc, double progress, Map<String, Object> locator) {
    }
}
