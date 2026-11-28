package study.ancora.annotations;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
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
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.LibraryDtos;
import study.ancora.study.CardService;
import study.ancora.study.ReviewService;
import study.ancora.study.StudyDtos;

/**
 * Servizio per sottolineature (F-30..F-32), note libere (F-33), esportazione Markdown (F-34),
 * ricerca globale in tutta la libreria (F-35, NF-34) e sincronizzazione incrementale / coda offline
 * con risoluzione conflitti last-write-wins (NF-24, NF-25).
 *
 * Privacy NF-12: citazioni, note e query di ricerca non vengono mai scritte nei log.
 */
@Service
public class AnnotationService {

    private static final Logger log = LoggerFactory.getLogger(AnnotationService.class);
    private static final Set<String> VALID_COLORS = Set.of("yellow", "green", "blue", "pink");
    private static final Set<String> DEFAULT_SEARCH_TYPES = Set.of("documents", "highlights", "notes", "transcripts");
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };
    private static final DateTimeFormatter MD_DATE_FMT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm 'UTC'").withZone(ZoneOffset.UTC);

    private final JdbcTemplate jdbcTemplate;
    private final DocumentRepository documentRepository;
    private final CardService cardService;
    private final ReviewService reviewService;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public AnnotationService(
            JdbcTemplate jdbcTemplate,
            DocumentRepository documentRepository,
            CardService cardService,
            ReviewService reviewService,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.documentRepository = documentRepository;
        this.cardService = cardService;
        this.reviewService = reviewService;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    // =========================================================================
    // Sottolineature (F-30..F-32)
    // =========================================================================

    @Transactional(readOnly = true)
    public List<AnnotationDtos.HighlightResponse> listDocumentHighlights(
            UUID userId,
            UUID documentId,
            String colorFilter
    ) {
        requireOwnedDocument(userId, documentId);
        if (colorFilter != null && !colorFilter.isBlank()) {
            String normalizedColor = normalizeColor(colorFilter);
            return jdbcTemplate.query(
                    """
                    SELECT id, document_id, color, locator::text AS locator_json, quote, note,
                           created_at, updated_at, deleted_at
                    FROM highlights
                    WHERE user_id = ? AND document_id = ? AND deleted_at IS NULL AND color = ?
                    ORDER BY created_at ASC, id ASC
                    """,
                    (rs, rowNum) -> mapHighlightRow(rs, false),
                    userId,
                    documentId,
                    normalizedColor
            );
        }

        return jdbcTemplate.query(
                """
                SELECT id, document_id, color, locator::text AS locator_json, quote, note,
                       created_at, updated_at, deleted_at
                FROM highlights
                WHERE user_id = ? AND document_id = ? AND deleted_at IS NULL
                ORDER BY created_at ASC, id ASC
                """,
                (rs, rowNum) -> mapHighlightRow(rs, false),
                userId,
                documentId
        );
    }

    @Transactional
    public AnnotationDtos.HighlightResponse createHighlight(
            UUID userId,
            AnnotationDtos.CreateHighlightRequest request
    ) {
        DocumentEntity doc = requireOwnedDocument(userId, request.documentId());
        String color = normalizeColor(request.color());
        String trimmedQuote = request.quote().trim();
        if (trimmedQuote.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-quote",
                    "Citazione non valida",
                    "Il testo selezionato non può essere vuoto."
            );
        }
        String normalizedNote = normalizeOptionalText(request.note());
        Map<String, Object> normalizedLocator = normalizeAndValidateLocator(request.locator(), trimmedQuote);
        String locatorJson = serializeJson(normalizedLocator);

        UUID highlightId = request.id() != null ? request.id() : UUID.randomUUID();
        ensureEntityIdNotOwnedByAnotherUser("highlights", highlightId, userId);

        Instant now = Instant.now(clock);
        Instant effectiveTime = effectiveClientTimestamp(request.clientUpdatedAt(), now);

        jdbcTemplate.update(
                """
                INSERT INTO highlights (
                    id, user_id, document_id, color, locator, quote, note,
                    search_config, created_at, updated_at, deleted_at
                )
                VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT (id) DO UPDATE
                SET color = EXCLUDED.color,
                    locator = EXCLUDED.locator,
                    quote = EXCLUDED.quote,
                    note = EXCLUDED.note,
                    search_config = EXCLUDED.search_config,
                    updated_at = EXCLUDED.updated_at,
                    deleted_at = NULL
                WHERE highlights.user_id = EXCLUDED.user_id
                  AND highlights.updated_at <= EXCLUDED.updated_at
                """,
                highlightId,
                userId,
                doc.getId(),
                color,
                locatorJson,
                trimmedQuote,
                normalizedNote,
                doc.getSearchConfig(),
                Timestamp.from(effectiveTime),
                Timestamp.from(effectiveTime)
        );

        log.info("Saved highlight userId={} documentId={} highlightId={}", userId, doc.getId(), highlightId);
        return requireActiveHighlight(userId, highlightId);
    }

    @Transactional
    public AnnotationDtos.HighlightResponse patchHighlight(
            UUID userId,
            UUID highlightId,
            AnnotationDtos.PatchHighlightRequest request
    ) {
        AnnotationDtos.HighlightResponse existing = requireActiveHighlight(userId, highlightId);

        String nextColor = request.color() != null && !request.color().isBlank()
                ? normalizeColor(request.color())
                : existing.color();

        String nextNote = existing.note();
        if (Boolean.TRUE.equals(request.clearNote())) {
            nextNote = null;
        } else if (request.note() != null) {
            nextNote = normalizeOptionalText(request.note());
        }

        Map<String, Object> nextLocator = request.locator() != null && !request.locator().isEmpty()
                ? normalizeAndValidateLocator(request.locator(), existing.quote())
                : existing.locator();

        Instant now = Instant.now(clock);
        Instant effectiveTime = effectiveClientTimestamp(request.clientUpdatedAt(), now);
        if (effectiveTime.isBefore(existing.updatedAt())) {
            effectiveTime = now;
        }

        jdbcTemplate.update(
                """
                UPDATE highlights
                SET color = ?, note = ?, locator = ?::jsonb, updated_at = ?
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                nextColor,
                nextNote,
                serializeJson(nextLocator),
                Timestamp.from(effectiveTime),
                highlightId,
                userId
        );

        return requireActiveHighlight(userId, highlightId);
    }

    @Transactional
    public void deleteHighlight(UUID userId, UUID highlightId) {
        Instant now = Instant.now(clock);
        int updated = jdbcTemplate.update(
                """
                UPDATE highlights
                SET deleted_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                Timestamp.from(now),
                Timestamp.from(now),
                highlightId,
                userId
        );
        if (updated == 0) {
            throw highlightNotFound();
        }
        log.info("Soft-deleted highlight userId={} highlightId={}", userId, highlightId);
    }

    // =========================================================================
    // Note libere sul libro (F-33)
    // =========================================================================

    @Transactional(readOnly = true)
    public List<AnnotationDtos.NoteResponse> listDocumentNotes(UUID userId, UUID documentId) {
        requireOwnedDocument(userId, documentId);
        return jdbcTemplate.query(
                """
                SELECT id, document_id, project_id, body, created_at, updated_at, deleted_at
                FROM notes
                WHERE user_id = ? AND document_id = ? AND deleted_at IS NULL
                ORDER BY created_at DESC, id ASC
                """,
                (rs, rowNum) -> mapNoteRow(rs, false),
                userId,
                documentId
        );
    }

    @Transactional
    public AnnotationDtos.NoteResponse createNote(
            UUID userId,
            AnnotationDtos.CreateNoteRequest request
    ) {
        DocumentEntity doc = requireOwnedDocument(userId, request.documentId());
        String trimmedBody = request.body().trim();
        if (trimmedBody.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-note",
                    "Nota non valida",
                    "Il testo della nota non può essere vuoto."
            );
        }

        UUID noteId = request.id() != null ? request.id() : UUID.randomUUID();
        ensureEntityIdNotOwnedByAnotherUser("notes", noteId, userId);

        Instant now = Instant.now(clock);
        Instant effectiveTime = effectiveClientTimestamp(request.clientUpdatedAt(), now);

        jdbcTemplate.update(
                """
                INSERT INTO notes (
                    id, user_id, document_id, body, search_config,
                    created_at, updated_at, deleted_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT (id) DO UPDATE
                SET body = EXCLUDED.body,
                    search_config = EXCLUDED.search_config,
                    updated_at = EXCLUDED.updated_at,
                    deleted_at = NULL
                WHERE notes.user_id = EXCLUDED.user_id
                  AND notes.updated_at <= EXCLUDED.updated_at
                """,
                noteId,
                userId,
                doc.getId(),
                trimmedBody,
                doc.getSearchConfig(),
                Timestamp.from(effectiveTime),
                Timestamp.from(effectiveTime)
        );

        log.info("Saved free note userId={} documentId={} noteId={}", userId, doc.getId(), noteId);
        return requireActiveNote(userId, noteId);
    }

    @Transactional
    public AnnotationDtos.NoteResponse patchNote(
            UUID userId,
            UUID noteId,
            AnnotationDtos.PatchNoteRequest request
    ) {
        AnnotationDtos.NoteResponse existing = requireActiveNote(userId, noteId);
        String trimmedBody = request.body().trim();
        if (trimmedBody.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-note",
                    "Nota non valida",
                    "Il testo della nota non può essere vuoto."
            );
        }

        Instant now = Instant.now(clock);
        Instant effectiveTime = effectiveClientTimestamp(request.clientUpdatedAt(), now);
        if (effectiveTime.isBefore(existing.updatedAt())) {
            effectiveTime = now;
        }

        jdbcTemplate.update(
                """
                UPDATE notes
                SET body = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                trimmedBody,
                Timestamp.from(effectiveTime),
                noteId,
                userId
        );

        return requireActiveNote(userId, noteId);
    }

    @Transactional
    public void deleteNote(UUID userId, UUID noteId) {
        Instant now = Instant.now(clock);
        int updated = jdbcTemplate.update(
                """
                UPDATE notes
                SET deleted_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                Timestamp.from(now),
                Timestamp.from(now),
                noteId,
                userId
        );
        if (updated == 0) {
            throw noteNotFound();
        }
        log.info("Soft-deleted free note userId={} noteId={}", userId, noteId);
    }

    // =========================================================================
    // Esportazione Markdown per libro (F-34) e per archivio ZIP account (F-05)
    // =========================================================================

    public record MarkdownExportFile(String filename, String content) {
    }

    @Transactional(readOnly = true)
    public MarkdownExportFile exportDocumentMarkdown(UUID userId, UUID documentId) {
        DocumentEntity doc = requireOwnedDocument(userId, documentId);
        List<AnnotationDtos.HighlightResponse> highlights = listDocumentHighlights(userId, documentId, null);
        List<AnnotationDtos.NoteResponse> notes = listDocumentNotes(userId, documentId);
        String markdown = renderDocumentMarkdown(doc, highlights, notes, Instant.now(clock));
        String safeSlug = slugifyFilename(doc.getTitle(), doc.getId());
        return new MarkdownExportFile(safeSlug + ".md", markdown);
    }

    @Transactional(readOnly = true)
    public Map<String, String> exportAllUserMarkdownFiles(UUID userId) {
        List<DocumentEntity> docs = documentRepository.findAll().stream()
                .filter(d -> userId.equals(d.getUserId()))
                .toList();
        Map<String, String> result = new LinkedHashMap<>();
        Instant now = Instant.now(clock);
        for (DocumentEntity doc : docs) {
            List<AnnotationDtos.HighlightResponse> highlights = listDocumentHighlights(userId, doc.getId(), null);
            List<AnnotationDtos.NoteResponse> notes = listDocumentNotes(userId, doc.getId());
            if (!highlights.isEmpty() || !notes.isEmpty()) {
                String filename = slugifyFilename(doc.getTitle(), doc.getId()) + ".md";
                result.put(filename, renderDocumentMarkdown(doc, highlights, notes, now));
            }
        }
        return result;
    }

    private String renderDocumentMarkdown(
            DocumentEntity doc,
            List<AnnotationDtos.HighlightResponse> highlights,
            List<AnnotationDtos.NoteResponse> notes,
            Instant exportedAt
    ) {
        StringBuilder sb = new StringBuilder();
        sb.append("# ").append(doc.getTitle()).append("\n\n");
        if (doc.getAuthor() != null && !doc.getAuthor().isBlank()) {
            sb.append("- **Autore:** ").append(doc.getAuthor()).append("\n");
        }
        sb.append("- **Formato:** ").append(doc.getOriginalFormat().toUpperCase(Locale.ROOT)).append("\n");
        sb.append("- **Esportato il:** ").append(MD_DATE_FMT.format(exportedAt)).append("\n\n");

        sb.append("## Sottolineature (").append(highlights.size()).append(")\n\n");
        if (highlights.isEmpty()) {
            sb.append("_Nessuna sottolineatura salvata._\n\n");
        } else {
            for (AnnotationDtos.HighlightResponse hl : highlights) {
                String posLabel = describeLocatorPosition(hl.locator());
                String colorLabel = translateColorIt(hl.color());
                sb.append("### ").append(posLabel).append(" · Colore: ").append(colorLabel).append("\n\n");
                for (String line : hl.quote().split("\\R")) {
                    sb.append("> ").append(line).append("\n");
                }
                sb.append("\n");
                if (hl.note() != null && !hl.note().isBlank()) {
                    sb.append("**Nota:** ").append(hl.note()).append("\n\n");
                }
            }
        }

        sb.append("## Note libere (").append(notes.size()).append(")\n\n");
        if (notes.isEmpty()) {
            sb.append("_Nessuna nota libera salvata._\n");
        } else {
            for (AnnotationDtos.NoteResponse note : notes) {
                sb.append("- _").append(MD_DATE_FMT.format(note.createdAt())).append("_ — ")
                        .append(note.body()).append("\n\n");
            }
        }
        return sb.toString();
    }

    // =========================================================================
    // Sincronizzazione incrementale (NF-24 < 1 KB) e batch coda offline (NF-25)
    // =========================================================================

    @Transactional(readOnly = true)
    public AnnotationDtos.SyncDeltaResponse pullSync(UUID userId, Instant since, Integer limitParam) {
        return pullSync(userId, since, null, limitParam);
    }

    @Transactional(readOnly = true)
    public AnnotationDtos.SyncDeltaResponse pullSync(
            UUID userId,
            Instant since,
            String cursorParam,
            Integer limitParam
    ) {
        int limit = limitParam == null ? 200 : Math.clamp(limitParam, 1, 500);
        SyncCursor decoded = decodeSyncCursor(cursorParam);

        Instant effectiveSince = decoded != null
                ? decoded.since()
                : (since != null ? since : Instant.EPOCH);
        boolean includeDeleted = decoded != null
                ? decoded.includeDeleted()
                : (since != null && since.isAfter(Instant.EPOCH));
        Instant serverTime = decoded != null
                ? decoded.serverTime()
                : Instant.now(clock);

        StreamCursor hCur = decoded != null ? decoded.highlights() : StreamCursor.START;
        StreamCursor nCur = decoded != null ? decoded.notes() : StreamCursor.START;
        StreamCursor pCur = decoded != null ? decoded.positions() : StreamCursor.START;
        StreamCursor cCur = decoded != null ? decoded.cards() : StreamCursor.START;

        List<AnnotationDtos.HighlightResponse> highlights = hCur.done()
                ? List.of()
                : queryHighlightsDelta(userId, effectiveSince, hCur, includeDeleted, limit + 1);
        boolean hasMoreHighlights = highlights.size() > limit;
        if (hasMoreHighlights) {
            highlights = highlights.subList(0, limit);
        }
        StreamCursor nextH = hasMoreHighlights
                ? StreamCursor.at(highlights.getLast().updatedAt(), highlights.getLast().id())
                : StreamCursor.DONE;

        List<AnnotationDtos.NoteResponse> notes = nCur.done()
                ? List.of()
                : queryNotesDelta(userId, effectiveSince, nCur, includeDeleted, limit + 1);
        boolean hasMoreNotes = notes.size() > limit;
        if (hasMoreNotes) {
            notes = notes.subList(0, limit);
        }
        StreamCursor nextN = hasMoreNotes
                ? StreamCursor.at(notes.getLast().updatedAt(), notes.getLast().id())
                : StreamCursor.DONE;

        List<LibraryDtos.ReadingPositionResponse> positions = pCur.done()
                ? List.of()
                : queryPositionsDelta(userId, effectiveSince, pCur, limit + 1);
        boolean hasMorePositions = positions.size() > limit;
        if (hasMorePositions) {
            positions = positions.subList(0, limit);
        }
        StreamCursor nextP = hasMorePositions
                ? StreamCursor.at(positions.getLast().updatedAt(), positions.getLast().documentId())
                : StreamCursor.DONE;

        List<StudyDtos.CardResponse> cards = cCur.done()
                ? List.of()
                : cardService.pullCardsDelta(
                        userId,
                        effectiveSince,
                        cCur.updatedAt(),
                        cCur.id(),
                        includeDeleted,
                        limit + 1
                );
        boolean hasMoreCards = cards.size() > limit;
        if (hasMoreCards) {
            cards = cards.subList(0, limit);
        }
        StreamCursor nextC = hasMoreCards
                ? StreamCursor.at(cards.getLast().updatedAt(), cards.getLast().id())
                : StreamCursor.DONE;

        boolean hasMore = hasMoreHighlights || hasMoreNotes || hasMorePositions || hasMoreCards;
        String nextCursor = hasMore
                ? encodeSyncCursor(new SyncCursor(
                        includeDeleted,
                        effectiveSince,
                        serverTime,
                        nextH,
                        nextN,
                        nextP,
                        nextC
                ))
                : null;

        return new AnnotationDtos.SyncDeltaResponse(
                serverTime,
                hasMore,
                nextCursor,
                highlights,
                notes,
                positions,
                cards
        );
    }

    private List<AnnotationDtos.HighlightResponse> queryHighlightsDelta(
            UUID userId,
            Instant effectiveSince,
            StreamCursor cursor,
            boolean includeDeleted,
            int limitPlusOne
    ) {
        String deletedFilter = includeDeleted ? "" : " AND deleted_at IS NULL";
        if (cursor.hasPosition()) {
            Timestamp afterTs = Timestamp.from(cursor.updatedAt());
            return jdbcTemplate.query(
                    """
                    SELECT id, document_id, color, locator::text AS locator_json, quote, note,
                           created_at, updated_at, deleted_at
                    FROM highlights
                    WHERE user_id = ?""" + deletedFilter + """
                      AND (updated_at > ? OR (updated_at = ? AND id > ?))
                    ORDER BY updated_at ASC, id ASC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> mapHighlightRow(rs, includeDeleted),
                    userId,
                    afterTs,
                    afterTs,
                    cursor.id(),
                    limitPlusOne
            );
        }
        return jdbcTemplate.query(
                """
                SELECT id, document_id, color, locator::text AS locator_json, quote, note,
                       created_at, updated_at, deleted_at
                FROM highlights
                WHERE user_id = ?""" + deletedFilter + """
                  AND updated_at > ?
                ORDER BY updated_at ASC, id ASC
                LIMIT ?
                """,
                (rs, rowNum) -> mapHighlightRow(rs, includeDeleted),
                userId,
                Timestamp.from(effectiveSince),
                limitPlusOne
        );
    }

    private List<AnnotationDtos.NoteResponse> queryNotesDelta(
            UUID userId,
            Instant effectiveSince,
            StreamCursor cursor,
            boolean includeDeleted,
            int limitPlusOne
    ) {
        String deletedFilter = includeDeleted ? "" : " AND deleted_at IS NULL";
        if (cursor.hasPosition()) {
            Timestamp afterTs = Timestamp.from(cursor.updatedAt());
            return jdbcTemplate.query(
                    """
                    SELECT id, document_id, project_id, body, created_at, updated_at, deleted_at
                    FROM notes
                    WHERE user_id = ? AND document_id IS NOT NULL""" + deletedFilter + """
                      AND (updated_at > ? OR (updated_at = ? AND id > ?))
                    ORDER BY updated_at ASC, id ASC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> mapNoteRow(rs, includeDeleted),
                    userId,
                    afterTs,
                    afterTs,
                    cursor.id(),
                    limitPlusOne
            );
        }
        return jdbcTemplate.query(
                """
                SELECT id, document_id, project_id, body, created_at, updated_at, deleted_at
                FROM notes
                WHERE user_id = ? AND document_id IS NOT NULL""" + deletedFilter + """
                  AND updated_at > ?
                ORDER BY updated_at ASC, id ASC
                LIMIT ?
                """,
                (rs, rowNum) -> mapNoteRow(rs, includeDeleted),
                userId,
                Timestamp.from(effectiveSince),
                limitPlusOne
        );
    }

    private List<LibraryDtos.ReadingPositionResponse> queryPositionsDelta(
            UUID userId,
            Instant effectiveSince,
            StreamCursor cursor,
            int limitPlusOne
    ) {
        if (cursor.hasPosition()) {
            Timestamp afterTs = Timestamp.from(cursor.updatedAt());
            return jdbcTemplate.query(
                    """
                    SELECT document_id, locator::text AS locator_json, progress, updated_at
                    FROM reading_positions
                    WHERE user_id = ?
                      AND (updated_at > ? OR (updated_at = ? AND document_id > ?))
                    ORDER BY updated_at ASC, document_id ASC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> new LibraryDtos.ReadingPositionResponse(
                            rs.getObject("document_id", UUID.class),
                            parseJsonMap(rs.getString("locator_json")),
                            rs.getDouble("progress"),
                            rs.getTimestamp("updated_at").toInstant()
                    ),
                    userId,
                    afterTs,
                    afterTs,
                    cursor.id(),
                    limitPlusOne
            );
        }
        return jdbcTemplate.query(
                """
                SELECT document_id, locator::text AS locator_json, progress, updated_at
                FROM reading_positions
                WHERE user_id = ? AND updated_at > ?
                ORDER BY updated_at ASC, document_id ASC
                LIMIT ?
                """,
                (rs, rowNum) -> new LibraryDtos.ReadingPositionResponse(
                        rs.getObject("document_id", UUID.class),
                        parseJsonMap(rs.getString("locator_json")),
                        rs.getDouble("progress"),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                userId,
                Timestamp.from(effectiveSince),
                limitPlusOne
        );
    }

    private String encodeSyncCursor(SyncCursor cursor) {
        try {
            Map<String, Object> raw = new LinkedHashMap<>();
            raw.put("v", 1);
            raw.put("incDel", cursor.includeDeleted());
            raw.put("since", cursor.since().toString());
            raw.put("st", cursor.serverTime().toString());
            raw.put("h", cursor.highlights().toRaw());
            raw.put("n", cursor.notes().toRaw());
            raw.put("p", cursor.positions().toRaw());
            raw.put("c", cursor.cards().toRaw());
            byte[] json = objectMapper.writeValueAsBytes(raw);
            return Base64.getUrlEncoder().withoutPadding().encodeToString(json);
        } catch (Exception ex) {
            throw new IllegalStateException("Impossibile codificare il cursore di sincronizzazione", ex);
        }
    }

    private SyncCursor decodeSyncCursor(String encoded) {
        if (encoded == null || encoded.isBlank()) {
            return null;
        }
        try {
            byte[] bytes = Base64.getUrlDecoder().decode(encoded.trim());
            Map<String, Object> raw = objectMapper.readValue(
                    new String(bytes, StandardCharsets.UTF_8),
                    MAP_TYPE
            );
            int version = raw.get("v") instanceof Number num ? num.intValue() : 0;
            if (version != 1) {
                throw invalidSyncCursor();
            }
            boolean incDel = Boolean.TRUE.equals(raw.get("incDel"));
            Instant since = Instant.parse(String.valueOf(raw.get("since")));
            Instant st = Instant.parse(String.valueOf(raw.get("st")));
            return new SyncCursor(
                    incDel,
                    since,
                    st,
                    StreamCursor.fromRaw(raw.get("h")),
                    StreamCursor.fromRaw(raw.get("n")),
                    StreamCursor.fromRaw(raw.get("p")),
                    StreamCursor.fromRaw(raw.get("c"))
            );
        } catch (ApiProblemException ex) {
            throw ex;
        } catch (Exception ex) {
            throw invalidSyncCursor();
        }
    }

    private static ApiProblemException invalidSyncCursor() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-sync-cursor",
                "Cursore di sincronizzazione non valido",
                "Il parametro cursor della sincronizzazione è malformato."
        );
    }

    private record StreamCursor(boolean done, Instant updatedAt, UUID id) {
        static final StreamCursor START = new StreamCursor(false, null, null);
        static final StreamCursor DONE = new StreamCursor(true, null, null);

        static StreamCursor at(Instant updatedAt, UUID id) {
            return new StreamCursor(false, updatedAt, id);
        }

        boolean hasPosition() {
            return !done && updatedAt != null && id != null;
        }

        Object toRaw() {
            if (done) {
                return "DONE";
            }
            if (updatedAt == null || id == null) {
                return null;
            }
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("t", updatedAt.toString());
            m.put("id", id.toString());
            return m;
        }

        static StreamCursor fromRaw(Object raw) {
            if (raw == null) {
                return START;
            }
            if ("DONE".equals(raw)) {
                return DONE;
            }
            if (raw instanceof Map<?, ?> map) {
                Object tObj = map.get("t");
                Object idObj = map.get("id");
                if (tObj instanceof String t && idObj instanceof String id) {
                    return at(Instant.parse(t), UUID.fromString(id));
                }
            }
            throw invalidSyncCursor();
        }
    }

    private record SyncCursor(
            boolean includeDeleted,
            Instant since,
            Instant serverTime,
            StreamCursor highlights,
            StreamCursor notes,
            StreamCursor positions,
            StreamCursor cards
    ) {
    }

    @Transactional
    public AnnotationDtos.SyncPushResponse pushSync(
            UUID userId,
            AnnotationDtos.SyncPushRequest request
    ) {
        Instant now = Instant.now(clock);
        List<String> appliedOpIds = new ArrayList<>();
        List<AnnotationDtos.HighlightResponse> touchedHighlights = new ArrayList<>();
        List<AnnotationDtos.NoteResponse> touchedNotes = new ArrayList<>();
        List<LibraryDtos.ReadingPositionResponse> touchedPositions = new ArrayList<>();
        List<StudyDtos.CardResponse> touchedCards = new ArrayList<>();

        for (AnnotationDtos.SyncOperation op : request.operations()) {
            String entity = op.entity().trim().toLowerCase(Locale.ROOT);
            String action = op.action().trim().toLowerCase(Locale.ROOT);
            Instant effectiveTs = effectiveClientTimestamp(op.clientUpdatedAt(), now);

            switch (entity) {
                case "highlight" -> {
                    if ("upsert".equals(action)) {
                        AnnotationDtos.HighlightResponse saved = applySyncHighlightUpsert(userId, op, effectiveTs);
                        if (saved != null) {
                            touchedHighlights.add(saved);
                        }
                    } else if ("delete".equals(action)) {
                        AnnotationDtos.HighlightResponse deleted = applySyncHighlightDelete(userId, op, effectiveTs);
                        if (deleted != null) {
                            touchedHighlights.add(deleted);
                        }
                    } else {
                        throw invalidSyncOperation("Azione non valida per highlight: " + action);
                    }
                }
                case "note" -> {
                    if ("upsert".equals(action)) {
                        AnnotationDtos.NoteResponse saved = applySyncNoteUpsert(userId, op, effectiveTs);
                        if (saved != null) {
                            touchedNotes.add(saved);
                        }
                    } else if ("delete".equals(action)) {
                        AnnotationDtos.NoteResponse deleted = applySyncNoteDelete(userId, op, effectiveTs);
                        if (deleted != null) {
                            touchedNotes.add(deleted);
                        }
                    } else {
                        throw invalidSyncOperation("Azione non valida per note: " + action);
                    }
                }
                case "position" -> {
                    if ("upsert".equals(action)) {
                        touchedPositions.add(applySyncPositionUpsert(userId, op, effectiveTs, now));
                    } else {
                        throw invalidSyncOperation("Azione non valida per position: " + action);
                    }
                }
                case "card" -> {
                    if ("upsert".equals(action)) {
                        StudyDtos.CardResponse saved = cardService.applySyncCardUpsert(userId, op, effectiveTs);
                        if (saved != null) {
                            touchedCards.add(saved);
                        }
                    } else if ("delete".equals(action)) {
                        StudyDtos.CardResponse deleted = cardService.applySyncCardDelete(userId, op, effectiveTs);
                        if (deleted != null) {
                            touchedCards.add(deleted);
                        }
                    } else {
                        throw invalidSyncOperation("Azione non valida per card: " + action);
                    }
                }
                case "review" -> {
                    if ("submit".equals(action) || "upsert".equals(action)) {
                        StudyDtos.CardResponse reviewed = reviewService.applySyncReview(userId, op, effectiveTs);
                        if (reviewed != null) {
                            touchedCards.add(reviewed);
                        }
                    } else {
                        throw invalidSyncOperation("Azione non valida per review: " + action);
                    }
                }
                default -> throw invalidSyncOperation("Entità non supportata in sync: " + entity);
            }

            appliedOpIds.add(op.opId());
        }

        return new AnnotationDtos.SyncPushResponse(
                Instant.now(clock),
                appliedOpIds,
                touchedHighlights,
                touchedNotes,
                touchedPositions,
                touchedCards
        );
    }

    // =========================================================================
    // Ricerca globale in tutta la libreria (F-35 < 500 ms su 10k sottolineature, NF-34)
    // =========================================================================

    @Transactional(readOnly = true)
    public AnnotationDtos.GlobalSearchResponse searchGlobal(
            UUID userId,
            String rawQuery,
            List<String> requestedTypes,
            Integer limitPerGroupParam
    ) {
        String trimmed = rawQuery == null ? "" : rawQuery.trim();
        if (trimmed.isEmpty()) {
            return new AnnotationDtos.GlobalSearchResponse("", 0, List.of(), List.of(), List.of(), List.of());
        }

        int groupLimit = limitPerGroupParam == null ? 20 : Math.clamp(limitPerGroupParam, 1, 50);
        Set<String> activeTypes = resolveSearchTypes(requestedTypes);

        List<AnnotationDtos.DocumentSearchHit> docHits = activeTypes.contains("documents")
                ? searchDocumentsGroup(userId, trimmed, groupLimit)
                : List.of();
        List<AnnotationDtos.HighlightSearchHit> hlHits = activeTypes.contains("highlights")
                ? searchHighlightsGroup(userId, trimmed, groupLimit)
                : List.of();
        List<AnnotationDtos.NoteSearchHit> noteHits = activeTypes.contains("notes")
                ? searchNotesGroup(userId, trimmed, groupLimit)
                : List.of();
        List<AnnotationDtos.TranscriptSearchHit> transcriptHits = activeTypes.contains("transcripts")
                ? searchTranscriptsGroup(userId, trimmed, groupLimit)
                : List.of();

        int total = docHits.size() + hlHits.size() + noteHits.size() + transcriptHits.size();
        return new AnnotationDtos.GlobalSearchResponse(trimmed, total, docHits, hlHits, noteHits, transcriptHits);
    }

    // =========================================================================
    // Manutenzione: cancellazione definitiva elementi eliminati da > 30 giorni
    // =========================================================================

    @Transactional
    public int purgeSoftDeletedBefore(Instant cutoff) {
        Timestamp ts = Timestamp.from(cutoff);
        int deletedHighlights = jdbcTemplate.update(
                "DELETE FROM highlights WHERE deleted_at IS NOT NULL AND deleted_at < ?",
                ts
        );
        int deletedNotes = jdbcTemplate.update(
                "DELETE FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?",
                ts
        );
        return deletedHighlights + deletedNotes;
    }

    // =========================================================================
    // Metodi di supporto interni
    // =========================================================================

    private List<AnnotationDtos.DocumentSearchHit> searchDocumentsGroup(UUID userId, String q, int limit) {
        // Prima esecuzione su indice GIN tsv (NF-34: italian, english, simple)
        List<AnnotationDtos.DocumentSearchHit> hits = new ArrayList<>(jdbcTemplate.query(
                """
                SELECT id, title, author, render_kind, original_format,
                       SUBSTRING(COALESCE(extracted_text, ''), 1, 220) AS snippet
                FROM documents
                WHERE user_id = ?
                  AND hidden_at IS NULL
                  AND (
                      tsv @@ websearch_to_tsquery('italian', ?)
                      OR tsv @@ websearch_to_tsquery('english', ?)
                      OR tsv @@ websearch_to_tsquery('simple', ?)
                  )
                ORDER BY last_opened_at DESC NULLS LAST, created_at DESC
                LIMIT ?
                """,
                (rs, rowNum) -> new AnnotationDtos.DocumentSearchHit(
                        rs.getObject("id", UUID.class),
                        rs.getString("title"),
                        rs.getString("author"),
                        rs.getString("render_kind"),
                        rs.getString("original_format"),
                        rs.getString("snippet")
                ),
                userId,
                q,
                q,
                q,
                limit
        ));

        if (hits.isEmpty()) {
            String likePattern = "%" + escapeLike(q.toLowerCase(Locale.ROOT)) + "%";
            hits.addAll(jdbcTemplate.query(
                    """
                    SELECT id, title, author, render_kind, original_format,
                           SUBSTRING(COALESCE(extracted_text, ''), 1, 220) AS snippet
                    FROM documents
                    WHERE user_id = ?
                      AND hidden_at IS NULL
                      AND (
                          LOWER(title) LIKE ? ESCAPE '\\'
                          OR LOWER(COALESCE(author, '')) LIKE ? ESCAPE '\\'
                      )
                    ORDER BY last_opened_at DESC NULLS LAST, created_at DESC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> new AnnotationDtos.DocumentSearchHit(
                            rs.getObject("id", UUID.class),
                            rs.getString("title"),
                            rs.getString("author"),
                            rs.getString("render_kind"),
                            rs.getString("original_format"),
                            rs.getString("snippet")
                    ),
                    userId,
                    likePattern,
                    likePattern,
                    limit
            ));
        }
        return hits;
    }

    private List<AnnotationDtos.HighlightSearchHit> searchHighlightsGroup(UUID userId, String q, int limit) {
        // Usa esclusivamente prima l'indice GIN parziale idx_highlights_tsv per < 500 ms anche su >10.000 righe!
        List<AnnotationDtos.HighlightSearchHit> hits = new ArrayList<>(jdbcTemplate.query(
                """
                SELECT h.id, h.document_id, d.title AS document_title, h.color, h.quote, h.note,
                       h.locator::text AS locator_json
                FROM highlights h
                JOIN documents d ON d.id = h.document_id AND d.user_id = h.user_id AND d.hidden_at IS NULL
                WHERE h.user_id = ?
                  AND h.deleted_at IS NULL
                  AND (
                      h.tsv @@ websearch_to_tsquery('italian', ?)
                      OR h.tsv @@ websearch_to_tsquery('english', ?)
                      OR h.tsv @@ websearch_to_tsquery('simple', ?)
                  )
                ORDER BY h.updated_at DESC
                LIMIT ?
                """,
                (rs, rowNum) -> new AnnotationDtos.HighlightSearchHit(
                        rs.getObject("id", UUID.class),
                        rs.getObject("document_id", UUID.class),
                        rs.getString("document_title"),
                        rs.getString("color"),
                        rs.getString("quote"),
                        rs.getString("note"),
                        parseJsonMap(rs.getString("locator_json"))
                ),
                userId,
                q,
                q,
                q,
                limit
        ));

        if (hits.isEmpty() && q.length() <= 4) {
            String likePattern = "%" + escapeLike(q.toLowerCase(Locale.ROOT)) + "%";
            hits.addAll(jdbcTemplate.query(
                    """
                    SELECT h.id, h.document_id, d.title AS document_title, h.color, h.quote, h.note,
                           h.locator::text AS locator_json
                    FROM highlights h
                    JOIN documents d ON d.id = h.document_id AND d.user_id = h.user_id AND d.hidden_at IS NULL
                    WHERE h.user_id = ?
                      AND h.deleted_at IS NULL
                      AND (
                          LOWER(h.quote) LIKE ? ESCAPE '\\'
                          OR LOWER(COALESCE(h.note, '')) LIKE ? ESCAPE '\\'
                      )
                    ORDER BY h.updated_at DESC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> new AnnotationDtos.HighlightSearchHit(
                            rs.getObject("id", UUID.class),
                            rs.getObject("document_id", UUID.class),
                            rs.getString("document_title"),
                            rs.getString("color"),
                            rs.getString("quote"),
                            rs.getString("note"),
                            parseJsonMap(rs.getString("locator_json"))
                    ),
                    userId,
                    likePattern,
                    likePattern,
                    limit
            ));
        }
        return hits;
    }

    private List<AnnotationDtos.NoteSearchHit> searchNotesGroup(UUID userId, String q, int limit) {
        List<AnnotationDtos.NoteSearchHit> hits = new ArrayList<>(jdbcTemplate.query(
                """
                SELECT n.id, n.document_id, d.title AS document_title, n.body, n.created_at
                FROM notes n
                JOIN documents d ON d.id = n.document_id AND d.user_id = n.user_id AND d.hidden_at IS NULL
                WHERE n.user_id = ?
                  AND n.deleted_at IS NULL
                  AND (
                      n.tsv @@ websearch_to_tsquery('italian', ?)
                      OR n.tsv @@ websearch_to_tsquery('english', ?)
                      OR n.tsv @@ websearch_to_tsquery('simple', ?)
                  )
                ORDER BY n.updated_at DESC
                LIMIT ?
                """,
                (rs, rowNum) -> new AnnotationDtos.NoteSearchHit(
                        rs.getObject("id", UUID.class),
                        rs.getObject("document_id", UUID.class),
                        rs.getString("document_title"),
                        rs.getString("body"),
                        rs.getTimestamp("created_at").toInstant()
                ),
                userId,
                q,
                q,
                q,
                limit
        ));

        if (hits.isEmpty() && q.length() <= 4) {
            String likePattern = "%" + escapeLike(q.toLowerCase(Locale.ROOT)) + "%";
            hits.addAll(jdbcTemplate.query(
                    """
                    SELECT n.id, n.document_id, d.title AS document_title, n.body, n.created_at
                    FROM notes n
                    JOIN documents d ON d.id = n.document_id AND d.user_id = n.user_id AND d.hidden_at IS NULL
                    WHERE n.user_id = ?
                      AND n.deleted_at IS NULL
                      AND LOWER(n.body) LIKE ? ESCAPE '\\'
                    ORDER BY n.updated_at DESC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> new AnnotationDtos.NoteSearchHit(
                            rs.getObject("id", UUID.class),
                            rs.getObject("document_id", UUID.class),
                            rs.getString("document_title"),
                            rs.getString("body"),
                            rs.getTimestamp("created_at").toInstant()
                    ),
                    userId,
                    likePattern,
                    limit
            ));
        }
        return hits;
    }

    private List<AnnotationDtos.TranscriptSearchHit> searchTranscriptsGroup(UUID userId, String q, int limit) {
        List<AnnotationDtos.TranscriptSearchHit> hits = new ArrayList<>(jdbcTemplate.query(
                """
                SELECT ts.id, ts.document_id, d.title AS document_title, ts.start_ms, ts.end_ms, ts.text
                FROM transcript_segments ts
                JOIN documents d ON d.id = ts.document_id AND d.user_id = ts.user_id AND d.hidden_at IS NULL
                WHERE ts.user_id = ?
                  AND (
                      ts.tsv @@ websearch_to_tsquery('italian', ?)
                      OR ts.tsv @@ websearch_to_tsquery('english', ?)
                      OR ts.tsv @@ websearch_to_tsquery('simple', ?)
                  )
                ORDER BY ts.start_ms ASC
                LIMIT ?
                """,
                (rs, rowNum) -> new AnnotationDtos.TranscriptSearchHit(
                        rs.getObject("id", UUID.class),
                        rs.getObject("document_id", UUID.class),
                        rs.getString("document_title"),
                        rs.getLong("start_ms"),
                        rs.getLong("end_ms"),
                        rs.getString("text")
                ),
                userId,
                q,
                q,
                q,
                limit
        ));

        if (hits.isEmpty() && q.length() <= 4) {
            String likePattern = "%" + escapeLike(q.toLowerCase(Locale.ROOT)) + "%";
            hits.addAll(jdbcTemplate.query(
                    """
                    SELECT ts.id, ts.document_id, d.title AS document_title, ts.start_ms, ts.end_ms, ts.text
                    FROM transcript_segments ts
                    JOIN documents d ON d.id = ts.document_id AND d.user_id = ts.user_id AND d.hidden_at IS NULL
                    WHERE ts.user_id = ?
                      AND LOWER(ts.text) LIKE ? ESCAPE '\\'
                    ORDER BY ts.start_ms ASC
                    LIMIT ?
                    """,
                    (rs, rowNum) -> new AnnotationDtos.TranscriptSearchHit(
                            rs.getObject("id", UUID.class),
                            rs.getObject("document_id", UUID.class),
                            rs.getString("document_title"),
                            rs.getLong("start_ms"),
                            rs.getLong("end_ms"),
                            rs.getString("text")
                    ),
                    userId,
                    likePattern,
                    limit
            ));
        }
        return hits;
    }

    private AnnotationDtos.HighlightResponse applySyncHighlightUpsert(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs
    ) {
        if (op.entityId() == null || op.documentId() == null || op.payload() == null) {
            throw invalidSyncOperation("Highlight upsert richiede entityId, documentId e payload.");
        }
        DocumentEntity doc = requireOwnedDocument(userId, op.documentId());
        ensureEntityIdNotOwnedByAnotherUser("highlights", op.entityId(), userId);

        String color = normalizeColor(String.valueOf(op.payload().getOrDefault("color", "yellow")));
        String quote = String.valueOf(op.payload().getOrDefault("quote", "")).trim();
        if (quote.isEmpty()) {
            throw invalidSyncOperation("Highlight upsert richiede quote non vuota.");
        }
        Object noteObj = op.payload().get("note");
        String note = noteObj instanceof String s ? normalizeOptionalText(s) : null;

        @SuppressWarnings("unchecked")
        Map<String, Object> rawLocator = op.payload().get("locator") instanceof Map<?, ?> m
                ? (Map<String, Object>) m
                : Map.of();
        Map<String, Object> locator = normalizeAndValidateLocator(rawLocator, quote);

        jdbcTemplate.update(
                """
                INSERT INTO highlights (
                    id, user_id, document_id, color, locator, quote, note,
                    search_config, created_at, updated_at, deleted_at
                )
                VALUES (?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT (id) DO UPDATE
                SET color = EXCLUDED.color,
                    locator = EXCLUDED.locator,
                    quote = EXCLUDED.quote,
                    note = EXCLUDED.note,
                    search_config = EXCLUDED.search_config,
                    updated_at = EXCLUDED.updated_at,
                    deleted_at = NULL
                WHERE highlights.user_id = EXCLUDED.user_id
                  AND highlights.updated_at <= EXCLUDED.updated_at
                """,
                op.entityId(),
                userId,
                doc.getId(),
                color,
                serializeJson(locator),
                quote,
                note,
                doc.getSearchConfig(),
                Timestamp.from(effectiveTs),
                Timestamp.from(effectiveTs)
        );

        return findHighlightIncludingDeleted(userId, op.entityId());
    }

    private AnnotationDtos.HighlightResponse applySyncHighlightDelete(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs
    ) {
        if (op.entityId() == null) {
            throw invalidSyncOperation("Highlight delete richiede entityId.");
        }
        ensureEntityIdNotOwnedByAnotherUser("highlights", op.entityId(), userId);
        jdbcTemplate.update(
                """
                UPDATE highlights
                SET deleted_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND updated_at <= ?
                """,
                Timestamp.from(effectiveTs),
                Timestamp.from(effectiveTs),
                op.entityId(),
                userId,
                Timestamp.from(effectiveTs)
        );
        return findHighlightIncludingDeleted(userId, op.entityId());
    }

    private AnnotationDtos.NoteResponse applySyncNoteUpsert(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs
    ) {
        if (op.entityId() == null || op.documentId() == null || op.payload() == null) {
            throw invalidSyncOperation("Note upsert richiede entityId, documentId e payload.");
        }
        DocumentEntity doc = requireOwnedDocument(userId, op.documentId());
        ensureEntityIdNotOwnedByAnotherUser("notes", op.entityId(), userId);

        String body = String.valueOf(op.payload().getOrDefault("body", "")).trim();
        if (body.isEmpty()) {
            throw invalidSyncOperation("Note upsert richiede body non vuoto.");
        }

        jdbcTemplate.update(
                """
                INSERT INTO notes (
                    id, user_id, document_id, body, search_config,
                    created_at, updated_at, deleted_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT (id) DO UPDATE
                SET body = EXCLUDED.body,
                    search_config = EXCLUDED.search_config,
                    updated_at = EXCLUDED.updated_at,
                    deleted_at = NULL
                WHERE notes.user_id = EXCLUDED.user_id
                  AND notes.updated_at <= EXCLUDED.updated_at
                """,
                op.entityId(),
                userId,
                doc.getId(),
                body,
                doc.getSearchConfig(),
                Timestamp.from(effectiveTs),
                Timestamp.from(effectiveTs)
        );

        return findNoteIncludingDeleted(userId, op.entityId());
    }

    private AnnotationDtos.NoteResponse applySyncNoteDelete(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs
    ) {
        if (op.entityId() == null) {
            throw invalidSyncOperation("Note delete richiede entityId.");
        }
        ensureEntityIdNotOwnedByAnotherUser("notes", op.entityId(), userId);
        jdbcTemplate.update(
                """
                UPDATE notes
                SET deleted_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND updated_at <= ?
                """,
                Timestamp.from(effectiveTs),
                Timestamp.from(effectiveTs),
                op.entityId(),
                userId,
                Timestamp.from(effectiveTs)
        );
        return findNoteIncludingDeleted(userId, op.entityId());
    }

    private LibraryDtos.ReadingPositionResponse applySyncPositionUpsert(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs,
            Instant now
    ) {
        if (op.documentId() == null || op.payload() == null) {
            throw invalidSyncOperation("Position upsert richiede documentId e payload.");
        }
        DocumentEntity doc = requireOwnedDocument(userId, op.documentId());
        @SuppressWarnings("unchecked")
        Map<String, Object> locator = op.payload().get("locator") instanceof Map<?, ?> m
                ? (Map<String, Object>) m
                : Map.of();
        if (locator.isEmpty()) {
            throw invalidSyncOperation("Position upsert richiede locator.");
        }
        double progress = 0.0;
        if (op.payload().get("progress") instanceof Number num) {
            progress = Math.clamp(num.doubleValue(), 0.0, 1.0);
        }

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
                doc.getId(),
                serializeJson(locator),
                progress,
                Timestamp.from(effectiveTs)
        );

        doc.setLastOpenedAt(now);
        documentRepository.save(doc);

        return jdbcTemplate.queryForObject(
                """
                SELECT document_id, locator::text AS locator_json, progress, updated_at
                FROM reading_positions
                WHERE user_id = ? AND document_id = ?
                """,
                (rs, rowNum) -> new LibraryDtos.ReadingPositionResponse(
                        rs.getObject("document_id", UUID.class),
                        parseJsonMap(rs.getString("locator_json")),
                        rs.getDouble("progress"),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                userId,
                doc.getId()
        );
    }

    private DocumentEntity requireOwnedDocument(UUID userId, UUID documentId) {
        return documentRepository.findByIdAndUserId(documentId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Documento non trovato",
                        "Il documento richiesto non esiste nella tua libreria."
                ));
    }

    private void ensureEntityIdNotOwnedByAnotherUser(String table, UUID entityId, UUID userId) {
        String sql = "highlights".equals(table)
                ? "SELECT user_id FROM highlights WHERE id = ?"
                : "SELECT user_id FROM notes WHERE id = ?";
        List<UUID> owners = jdbcTemplate.query(
                sql,
                (rs, rowNum) -> rs.getObject("user_id", UUID.class),
                entityId
        );
        if (!owners.isEmpty() && !userId.equals(owners.get(0))) {
            throw "highlights".equals(table) ? highlightNotFound() : noteNotFound();
        }
    }

    private AnnotationDtos.HighlightResponse requireActiveHighlight(UUID userId, UUID highlightId) {
        List<AnnotationDtos.HighlightResponse> rows = jdbcTemplate.query(
                """
                SELECT id, document_id, color, locator::text AS locator_json, quote, note,
                       created_at, updated_at, deleted_at
                FROM highlights
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                (rs, rowNum) -> mapHighlightRow(rs, false),
                highlightId,
                userId
        );
        if (rows.isEmpty()) {
            throw highlightNotFound();
        }
        return rows.get(0);
    }

    private AnnotationDtos.HighlightResponse findHighlightIncludingDeleted(UUID userId, UUID highlightId) {
        List<AnnotationDtos.HighlightResponse> rows = jdbcTemplate.query(
                """
                SELECT id, document_id, color, locator::text AS locator_json, quote, note,
                       created_at, updated_at, deleted_at
                FROM highlights
                WHERE id = ? AND user_id = ?
                """,
                (rs, rowNum) -> mapHighlightRow(rs, true),
                highlightId,
                userId
        );
        return rows.isEmpty() ? null : rows.get(0);
    }

    private AnnotationDtos.NoteResponse requireActiveNote(UUID userId, UUID noteId) {
        List<AnnotationDtos.NoteResponse> rows = jdbcTemplate.query(
                """
                SELECT id, document_id, project_id, body, created_at, updated_at, deleted_at
                FROM notes
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                (rs, rowNum) -> mapNoteRow(rs, false),
                noteId,
                userId
        );
        if (rows.isEmpty()) {
            throw noteNotFound();
        }
        return rows.get(0);
    }

    private AnnotationDtos.NoteResponse findNoteIncludingDeleted(UUID userId, UUID noteId) {
        List<AnnotationDtos.NoteResponse> rows = jdbcTemplate.query(
                """
                SELECT id, document_id, project_id, body, created_at, updated_at, deleted_at
                FROM notes
                WHERE id = ? AND user_id = ?
                """,
                (rs, rowNum) -> mapNoteRow(rs, true),
                noteId,
                userId
        );
        return rows.isEmpty() ? null : rows.get(0);
    }

    private AnnotationDtos.HighlightResponse mapHighlightRow(ResultSet rs, boolean includeDeletedAt) throws SQLException {
        Timestamp deletedTs = rs.getTimestamp("deleted_at");
        return new AnnotationDtos.HighlightResponse(
                rs.getObject("id", UUID.class),
                rs.getObject("document_id", UUID.class),
                rs.getString("color"),
                parseJsonMap(rs.getString("locator_json")),
                rs.getString("quote"),
                rs.getString("note"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                includeDeletedAt && deletedTs != null ? deletedTs.toInstant() : null
        );
    }

    private AnnotationDtos.NoteResponse mapNoteRow(ResultSet rs, boolean includeDeletedAt) throws SQLException {
        Timestamp deletedTs = rs.getTimestamp("deleted_at");
        return new AnnotationDtos.NoteResponse(
                rs.getObject("id", UUID.class),
                rs.getObject("document_id", UUID.class),
                rs.getObject("project_id", UUID.class),
                rs.getString("body"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                includeDeletedAt && deletedTs != null ? deletedTs.toInstant() : null
        );
    }

    private static String normalizeColor(String rawColor) {
        String normalized = rawColor == null ? "" : rawColor.trim().toLowerCase(Locale.ROOT);
        if (!VALID_COLORS.contains(normalized)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-highlight-color",
                    "Colore non valido",
                    "Il colore della sottolineatura deve essere uno tra: yellow, green, blue, pink."
            );
        }
        return normalized;
    }

    private static String normalizeOptionalText(String text) {
        if (text == null) {
            return null;
        }
        String trimmed = text.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static Map<String, Object> normalizeAndValidateLocator(
            Map<String, Object> rawLocator,
            String fallbackExactQuote
    ) {
        if (rawLocator == null || rawLocator.isEmpty()) {
            throw invalidLocator("Il campo locator è obbligatorio.");
        }
        Object kindObj = rawLocator.get("kind");
        String kind = kindObj instanceof String s ? s.trim().toLowerCase(Locale.ROOT) : "";
        Map<String, Object> copy = new LinkedHashMap<>(rawLocator);
        copy.put("kind", kind);

        switch (kind) {
            case "ebook" -> {
                Object cfiObj = copy.get("cfi");
                String cfi = cfiObj instanceof String s ? s.trim() : "";
                if (!cfi.startsWith("epubcfi(")) {
                    throw invalidLocator("Per gli ebook locator.cfi deve essere un EPUB CFI valido.");
                }
                copy.put("cfi", cfi);
            }
            case "pdf" -> {
                Object pageObj = copy.get("page");
                int page = pageObj instanceof Number n ? n.intValue() : -1;
                if (page < 1) {
                    throw invalidLocator("Per i PDF locator.page deve essere >= 1.");
                }
                copy.put("page", page);
                if (!(copy.get("quote") instanceof Map<?, ?> quoteMap) || !quoteMap.containsKey("exact")) {
                    Map<String, Object> selector = new LinkedHashMap<>();
                    selector.put("prefix", "");
                    selector.put("exact", fallbackExactQuote);
                    selector.put("suffix", "");
                    copy.put("quote", selector);
                }
            }
            case "media" -> {
                Object startObj = copy.get("start_ms");
                long startMs = startObj instanceof Number n ? n.longValue() : -1L;
                if (startMs < 0) {
                    throw invalidLocator("Per i media locator.start_ms deve essere >= 0.");
                }
            }
            default -> throw invalidLocator("locator.kind deve essere 'ebook', 'pdf' o 'media'.");
        }
        return copy;
    }

    private Instant effectiveClientTimestamp(Instant clientUpdatedAt, Instant now) {
        if (clientUpdatedAt == null) {
            return now;
        }
        // Protegge da orologi client troppo nel futuro (> 60 s)
        if (clientUpdatedAt.isAfter(now.plusSeconds(60))) {
            return now;
        }
        return clientUpdatedAt;
    }

    private Set<String> resolveSearchTypes(List<String> requestedTypes) {
        if (requestedTypes == null || requestedTypes.isEmpty()) {
            return DEFAULT_SEARCH_TYPES;
        }
        Set<String> resolved = new LinkedHashSet<>();
        for (String item : requestedTypes) {
            if (item == null) {
                continue;
            }
            for (String part : item.split(",")) {
                String clean = part.trim().toLowerCase(Locale.ROOT);
                if (DEFAULT_SEARCH_TYPES.contains(clean)) {
                    resolved.add(clean);
                }
            }
        }
        return resolved.isEmpty() ? DEFAULT_SEARCH_TYPES : resolved;
    }

    private String serializeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw invalidLocator("Impossibile serializzare l'ancora JSON.");
        }
    }

    private Map<String, Object> parseJsonMap(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        try {
            return objectMapper.readValue(json, MAP_TYPE);
        } catch (Exception ex) {
            return Map.of();
        }
    }

    private static String describeLocatorPosition(Map<String, Object> locator) {
        Object kind = locator.get("kind");
        if ("pdf".equals(kind) && locator.get("page") instanceof Number pageNum) {
            return "Pagina " + pageNum.intValue();
        }
        if ("ebook".equals(kind)) {
            if (locator.get("chapterTitle") instanceof String ch && !ch.isBlank()) {
                return ch.trim();
            }
            if (locator.get("section") instanceof Number sec) {
                return "Capitolo " + (sec.intValue() + 1);
            }
            return "Ebook (" + locator.getOrDefault("cfi", "") + ")";
        }
        if ("media".equals(kind) && locator.get("start_ms") instanceof Number startMs) {
            long totalSec = startMs.longValue() / 1000L;
            return String.format(Locale.ROOT, "%02d:%02d", totalSec / 60, totalSec % 60);
        }
        return "Posizione";
    }

    private static String translateColorIt(String color) {
        return switch (color) {
            case "yellow" -> "Giallo";
            case "green" -> "Verde";
            case "blue" -> "Blu";
            case "pink" -> "Rosa";
            default -> color;
        };
    }

    private static String slugifyFilename(String title, UUID fallbackId) {
        if (title == null || title.isBlank()) {
            return "libro-" + fallbackId;
        }
        String normalized = title.trim()
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9àèéìòù\\-_ ]", "")
                .trim()
                .replaceAll("\\s+", "-");
        if (normalized.isEmpty()) {
            return "libro-" + fallbackId;
        }
        return normalized.length() > 64 ? normalized.substring(0, 64) : normalized;
    }

    private static String escapeLike(String input) {
        return input
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
    }

    private static ApiProblemException highlightNotFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "highlight-not-found",
                "Sottolineatura non trovata",
                "La sottolineatura richiesta non esiste nel tuo account."
        );
    }

    private static ApiProblemException noteNotFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "note-not-found",
                "Nota non trovata",
                "La nota richiesta non esiste nel tuo account."
        );
    }

    private static ApiProblemException invalidLocator(String detail) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-locator",
                "Ancora non valida",
                detail
        );
    }

    private static ApiProblemException invalidSyncOperation(String detail) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-sync-operation",
                "Operazione di sincronizzazione non valida",
                detail
        );
    }
}
