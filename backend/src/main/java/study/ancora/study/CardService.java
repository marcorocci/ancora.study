package study.ancora.study;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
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
import study.ancora.annotations.AnnotationDtos;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Gestione delle flashcard domanda/risposta e cloze collegate al passaggio di origine (F-50, F-51, F-46),
 * esportazione CSV per l'archivio dati GDPR (F-05) e sincronizzazione incrementale (NF-24, NF-25).
 *
 * Privacy NF-12: testi delle carte e citazioni dei libri non vengono mai scritti nei log.
 */
@Service
public class CardService {

    private static final Logger log = LoggerFactory.getLogger(CardService.class);
    private static final Set<String> VALID_CARD_TYPES = Set.of("qa", "cloze");
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };

    private final JdbcTemplate jdbcTemplate;
    private final DocumentRepository documentRepository;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public CardService(
            JdbcTemplate jdbcTemplate,
            DocumentRepository documentRepository,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.documentRepository = documentRepository;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<StudyDtos.CardResponse> listCards(UUID userId, UUID documentId, UUID tagId) {
        return listCards(userId, documentId, tagId, null);
    }

    @Transactional(readOnly = true)
    public List<StudyDtos.CardResponse> listCards(UUID userId, UUID documentId, UUID tagId, UUID projectId) {
        StringBuilder sql = new StringBuilder("""
                SELECT c.id, c.document_id, d.title AS document_title, c.highlight_id,
                       c.type, c.front, c.back,
                       COALESCE(c.origin_quote, h.quote) AS effective_quote,
                       c.locator::text AS locator_json,
                       c.due, c.stability, c.difficulty, c.step,
                       c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.state, c.last_review,
                       c.created_at, c.updated_at, c.deleted_at
                FROM cards c
                JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
                LEFT JOIN highlights h ON h.id = c.highlight_id AND h.user_id = c.user_id
                WHERE c.user_id = ? AND c.deleted_at IS NULL
                """);
        List<Object> params = new ArrayList<>();
        params.add(userId);

        if (documentId != null) {
            requireOwnedDocument(userId, documentId);
            sql.append(" AND c.document_id = ?");
            params.add(documentId);
        }
        if (tagId != null) {
            requireOwnedTag(userId, tagId);
            sql.append(" AND EXISTS (SELECT 1 FROM document_tags dt WHERE dt.document_id = c.document_id AND dt.tag_id = ?)");
            params.add(tagId);
        }
        if (projectId != null) {
            requireOwnedProject(userId, projectId);
            sql.append(" AND EXISTS (SELECT 1 FROM study_project_sources sps WHERE sps.document_id = c.document_id AND sps.project_id = ?)");
            params.add(projectId);
        }

        sql.append(" ORDER BY c.due ASC, c.created_at ASC, c.id ASC");
        return jdbcTemplate.query(sql.toString(), (rs, rowNum) -> mapCardRow(rs, false), params.toArray());
    }

    @Transactional
    public StudyDtos.CardResponse createCard(UUID userId, StudyDtos.CreateCardRequest request) {
        DocumentEntity doc = requireOwnedDocument(userId, request.documentId());
        String cardType = normalizeCardType(request.type());
        String front = requireNonEmptyText(request.front(), "invalid-card-front", "Il fronte della carta non può essere vuoto.");
        String back = requireNonEmptyText(request.back(), "invalid-card-back", "Il retro della carta non può essere vuoto.");

        HighlightContext hlCtx = resolveOptionalHighlight(userId, doc.getId(), request.highlightId());
        String originQuote = normalizeOptionalText(request.originQuote());
        if (originQuote == null && hlCtx != null) {
            originQuote = hlCtx.quote();
        }

        Map<String, Object> rawLocator = (request.locator() == null || request.locator().isEmpty()) && hlCtx != null
                ? hlCtx.locator()
                : request.locator();
        Map<String, Object> normalizedLocator = normalizeAndValidateLocator(rawLocator, originQuote != null ? originQuote : front);
        if (originQuote == null) {
            originQuote = extractQuoteFromLocator(normalizedLocator);
        }

        UUID cardId = request.id() != null ? request.id() : UUID.randomUUID();
        ensureCardIdNotOwnedByAnotherUser(cardId, userId);

        Instant now = Instant.now(clock);
        Instant effectiveTs = effectiveClientTimestamp(request.clientUpdatedAt(), now);

        jdbcTemplate.update(
                """
                INSERT INTO cards (
                    id, user_id, document_id, highlight_id, type, front, back, origin_quote,
                    locator, due, stability, difficulty, step, elapsed_days, scheduled_days,
                    reps, lapses, state, last_review, created_at, updated_at, deleted_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, NULL, NULL, 0, 0, 0, 0, 0, 'new', NULL, ?, ?, NULL)
                ON CONFLICT (id) DO UPDATE
                SET highlight_id = COALESCE(EXCLUDED.highlight_id, cards.highlight_id),
                    type = EXCLUDED.type,
                    front = EXCLUDED.front,
                    back = EXCLUDED.back,
                    origin_quote = COALESCE(EXCLUDED.origin_quote, cards.origin_quote),
                    locator = EXCLUDED.locator,
                    updated_at = EXCLUDED.updated_at,
                    deleted_at = NULL
                WHERE cards.user_id = EXCLUDED.user_id
                  AND cards.updated_at <= EXCLUDED.updated_at
                """,
                cardId,
                userId,
                doc.getId(),
                hlCtx != null ? hlCtx.id() : null,
                cardType,
                front,
                back,
                originQuote,
                serializeJson(normalizedLocator),
                Timestamp.from(effectiveTs),
                Timestamp.from(effectiveTs),
                Timestamp.from(effectiveTs)
        );

        log.info("Saved flashcard userId={} documentId={} cardId={} type={}", userId, doc.getId(), cardId, cardType);
        return requireActiveCard(userId, cardId);
    }

    @Transactional
    public StudyDtos.CardResponse patchCard(UUID userId, UUID cardId, StudyDtos.PatchCardRequest request) {
        StudyDtos.CardResponse existing = requireActiveCard(userId, cardId);

        String nextType = request.type() != null && !request.type().isBlank()
                ? normalizeCardType(request.type())
                : existing.type();
        String nextFront = request.front() != null
                ? requireNonEmptyText(request.front(), "invalid-card-front", "Il fronte della carta non può essere vuoto.")
                : existing.front();
        String nextBack = request.back() != null
                ? requireNonEmptyText(request.back(), "invalid-card-back", "Il retro della carta non può essere vuoto.")
                : existing.back();
        String nextQuote = request.originQuote() != null
                ? normalizeOptionalText(request.originQuote())
                : existing.originQuote();
        Map<String, Object> nextLocator = request.locator() != null && !request.locator().isEmpty()
                ? normalizeAndValidateLocator(request.locator(), nextQuote != null ? nextQuote : nextFront)
                : existing.locator();

        Instant now = Instant.now(clock);
        Instant effectiveTs = effectiveClientTimestamp(request.clientUpdatedAt(), now);
        if (effectiveTs.isBefore(existing.updatedAt())) {
            effectiveTs = now;
        }

        jdbcTemplate.update(
                """
                UPDATE cards
                SET type = ?, front = ?, back = ?, origin_quote = ?, locator = ?::jsonb, updated_at = ?
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                nextType,
                nextFront,
                nextBack,
                nextQuote,
                serializeJson(nextLocator),
                Timestamp.from(effectiveTs),
                cardId,
                userId
        );

        return requireActiveCard(userId, cardId);
    }

    @Transactional
    public void deleteCard(UUID userId, UUID cardId) {
        Instant now = Instant.now(clock);
        int updated = jdbcTemplate.update(
                """
                UPDATE cards
                SET deleted_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                """,
                Timestamp.from(now),
                Timestamp.from(now),
                cardId,
                userId
        );
        if (updated == 0) {
            throw cardNotFound();
        }
        log.info("Soft-deleted flashcard userId={} cardId={}", userId, cardId);
    }

    @Transactional(readOnly = true)
    public String exportUserCardsCsv(UUID userId) {
        List<StudyDtos.CardResponse> cards = listCards(userId, null, null);
        StringBuilder sb = new StringBuilder("document_title,type,front,back,due,state\n");
        for (StudyDtos.CardResponse c : cards) {
            sb.append(csvEscape(c.documentTitle())).append(',')
                    .append(csvEscape(c.type())).append(',')
                    .append(csvEscape(c.front())).append(',')
                    .append(csvEscape(c.back())).append(',')
                    .append(csvEscape(c.due() != null ? c.due().toString() : "")).append(',')
                    .append(csvEscape(c.state()))
                    .append('\n');
        }
        return sb.toString();
    }

    @Transactional
    public int purgeSoftDeletedBefore(Instant cutoff) {
        return jdbcTemplate.update(
                "DELETE FROM cards WHERE deleted_at IS NOT NULL AND deleted_at < ?",
                Timestamp.from(cutoff)
        );
    }

    @Transactional(readOnly = true)
    public List<StudyDtos.CardResponse> pullCardsDelta(
            UUID userId,
            Instant effectiveSince,
            boolean includeDeleted,
            int limitPlusOne
    ) {
        return pullCardsDelta(userId, effectiveSince, null, null, includeDeleted, limitPlusOne);
    }

    @Transactional(readOnly = true)
    public List<StudyDtos.CardResponse> pullCardsDelta(
            UUID userId,
            Instant effectiveSince,
            Instant afterUpdatedAt,
            UUID afterId,
            boolean includeDeleted,
            int limitPlusOne
    ) {
        String deletedFilter = includeDeleted ? "" : " AND c.deleted_at IS NULL";
        if (afterUpdatedAt != null && afterId != null) {
            String sql = """
                    SELECT c.id, c.document_id, d.title AS document_title, c.highlight_id,
                           c.type, c.front, c.back,
                           COALESCE(c.origin_quote, h.quote) AS effective_quote,
                           c.locator::text AS locator_json,
                           c.due, c.stability, c.difficulty, c.step,
                           c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.state, c.last_review,
                           c.created_at, c.updated_at, c.deleted_at
                    FROM cards c
                    JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
                    LEFT JOIN highlights h ON h.id = c.highlight_id AND h.user_id = c.user_id
                    WHERE c.user_id = ?""" + deletedFilter + """
                      AND (c.updated_at > ? OR (c.updated_at = ? AND c.id > ?))
                    ORDER BY c.updated_at ASC, c.id ASC
                    LIMIT ?
                    """;
            Timestamp afterTs = Timestamp.from(afterUpdatedAt);
            return jdbcTemplate.query(
                    sql,
                    (rs, rowNum) -> mapCardRow(rs, includeDeleted),
                    userId,
                    afterTs,
                    afterTs,
                    afterId,
                    limitPlusOne
            );
        }

        String sql = """
                SELECT c.id, c.document_id, d.title AS document_title, c.highlight_id,
                       c.type, c.front, c.back,
                       COALESCE(c.origin_quote, h.quote) AS effective_quote,
                       c.locator::text AS locator_json,
                       c.due, c.stability, c.difficulty, c.step,
                       c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.state, c.last_review,
                       c.created_at, c.updated_at, c.deleted_at
                FROM cards c
                JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
                LEFT JOIN highlights h ON h.id = c.highlight_id AND h.user_id = c.user_id
                WHERE c.user_id = ?""" + deletedFilter + """
                  AND c.updated_at > ?
                ORDER BY c.updated_at ASC, c.id ASC
                LIMIT ?
                """;
        return jdbcTemplate.query(
                sql,
                (rs, rowNum) -> mapCardRow(rs, includeDeleted),
                userId,
                Timestamp.from(effectiveSince),
                limitPlusOne
        );
    }

    @Transactional
    public StudyDtos.CardResponse applySyncCardUpsert(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs
    ) {
        if (op.entityId() == null || op.documentId() == null || op.payload() == null) {
            throw invalidSyncOperation("Card upsert richiede entityId, documentId e payload.");
        }
        UUID hlId = null;
        if (op.payload().get("highlightId") instanceof String s && !s.isBlank()) {
            hlId = UUID.fromString(s.trim());
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> rawLocator = op.payload().get("locator") instanceof Map<?, ?> m
                ? (Map<String, Object>) m
                : Map.of();
        String originQuote = op.payload().get("originQuote") instanceof String q ? q : null;

        StudyDtos.CreateCardRequest req = new StudyDtos.CreateCardRequest(
                op.entityId(),
                op.documentId(),
                hlId,
                String.valueOf(op.payload().getOrDefault("type", "qa")),
                String.valueOf(op.payload().getOrDefault("front", "")),
                String.valueOf(op.payload().getOrDefault("back", "")),
                originQuote,
                rawLocator,
                effectiveTs
        );
        return createCard(userId, req);
    }

    @Transactional
    public StudyDtos.CardResponse applySyncCardDelete(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs
    ) {
        if (op.entityId() == null) {
            throw invalidSyncOperation("Card delete richiede entityId.");
        }
        ensureCardIdNotOwnedByAnotherUser(op.entityId(), userId);
        jdbcTemplate.update(
                """
                UPDATE cards
                SET deleted_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND updated_at <= ?
                """,
                Timestamp.from(effectiveTs),
                Timestamp.from(effectiveTs),
                op.entityId(),
                userId,
                Timestamp.from(effectiveTs)
        );
        return findCardIncludingDeleted(userId, op.entityId());
    }

    public StudyDtos.CardResponse requireActiveCard(UUID userId, UUID cardId) {
        List<StudyDtos.CardResponse> rows = jdbcTemplate.query(
                """
                SELECT c.id, c.document_id, d.title AS document_title, c.highlight_id,
                       c.type, c.front, c.back,
                       COALESCE(c.origin_quote, h.quote) AS effective_quote,
                       c.locator::text AS locator_json,
                       c.due, c.stability, c.difficulty, c.step,
                       c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.state, c.last_review,
                       c.created_at, c.updated_at, c.deleted_at
                FROM cards c
                JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
                LEFT JOIN highlights h ON h.id = c.highlight_id AND h.user_id = c.user_id
                WHERE c.id = ? AND c.user_id = ? AND c.deleted_at IS NULL
                """,
                (rs, rowNum) -> mapCardRow(rs, false),
                cardId,
                userId
        );
        if (rows.isEmpty()) {
            throw cardNotFound();
        }
        return rows.getFirst();
    }

    StudyDtos.CardResponse findCardIncludingDeleted(UUID userId, UUID cardId) {
        List<StudyDtos.CardResponse> rows = jdbcTemplate.query(
                """
                SELECT c.id, c.document_id, d.title AS document_title, c.highlight_id,
                       c.type, c.front, c.back,
                       COALESCE(c.origin_quote, h.quote) AS effective_quote,
                       c.locator::text AS locator_json,
                       c.due, c.stability, c.difficulty, c.step,
                       c.elapsed_days, c.scheduled_days, c.reps, c.lapses, c.state, c.last_review,
                       c.created_at, c.updated_at, c.deleted_at
                FROM cards c
                JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
                LEFT JOIN highlights h ON h.id = c.highlight_id AND h.user_id = c.user_id
                WHERE c.id = ? AND c.user_id = ?
                """,
                (rs, rowNum) -> mapCardRow(rs, true),
                cardId,
                userId
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    DocumentEntity requireOwnedDocument(UUID userId, UUID documentId) {
        return documentRepository.findByIdAndUserId(documentId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Documento non trovato",
                        "Il documento richiesto non esiste nella tua libreria."
                ));
    }

    void requireOwnedTag(UUID userId, UUID tagId) {
        Long cnt = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM tags WHERE id = ? AND user_id = ?",
                Long.class,
                tagId,
                userId
        );
        if (cnt == null || cnt == 0L) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "tag-not-found",
                    "Tag non trovato",
                    "Il tag richiesto non esiste nel tuo account."
            );
        }
    }

    void requireOwnedProject(UUID userId, UUID projectId) {
        Long cnt = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM study_projects WHERE id = ? AND user_id = ?",
                Long.class,
                projectId,
                userId
        );
        if (cnt == null || cnt == 0L) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "project-not-found",
                    "Progetto non trovato",
                    "Il progetto richiesto non esiste nel tuo account."
            );
        }
    }

    StudyDtos.CardResponse mapCardRow(ResultSet rs, boolean includeDeleted) throws SQLException {
        Map<String, Object> locator = parseJsonMap(rs.getString("locator_json"));
        double stabVal = rs.getDouble("stability");
        Double stability = rs.wasNull() ? null : stabVal;
        double diffVal = rs.getDouble("difficulty");
        Double difficulty = rs.wasNull() ? null : diffVal;
        int stepVal = rs.getInt("step");
        Integer step = rs.wasNull() ? null : stepVal;
        Timestamp lastRevTs = rs.getTimestamp("last_review");
        Timestamp delTs = rs.getTimestamp("deleted_at");

        return new StudyDtos.CardResponse(
                rs.getObject("id", UUID.class),
                rs.getObject("document_id", UUID.class),
                rs.getString("document_title"),
                rs.getObject("highlight_id", UUID.class),
                rs.getString("type"),
                rs.getString("front"),
                rs.getString("back"),
                rs.getString("effective_quote"),
                locator,
                describeLocatorLabel(locator),
                rs.getTimestamp("due").toInstant(),
                stability,
                difficulty,
                step,
                rs.getInt("elapsed_days"),
                rs.getInt("scheduled_days"),
                rs.getInt("reps"),
                rs.getInt("lapses"),
                rs.getString("state"),
                lastRevTs != null ? lastRevTs.toInstant() : null,
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                includeDeleted && delTs != null ? delTs.toInstant() : null
        );
    }

    private record HighlightContext(UUID id, String quote, Map<String, Object> locator) {
    }

    private HighlightContext resolveOptionalHighlight(UUID userId, UUID documentId, UUID highlightId) {
        if (highlightId == null) {
            return null;
        }
        List<HighlightContext> rows = jdbcTemplate.query(
                """
                SELECT id, quote, locator::text AS locator_json
                FROM highlights
                WHERE id = ? AND user_id = ? AND document_id = ? AND deleted_at IS NULL
                """,
                (rs, rowNum) -> new HighlightContext(
                        rs.getObject("id", UUID.class),
                        rs.getString("quote"),
                        parseJsonMap(rs.getString("locator_json"))
                ),
                highlightId,
                userId,
                documentId
        );
        if (rows.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "highlight-not-found",
                    "Sottolineatura non trovata",
                    "La sottolineatura indicata non appartiene a questo documento."
            );
        }
        return rows.getFirst();
    }

    private void ensureCardIdNotOwnedByAnotherUser(UUID cardId, UUID userId) {
        List<UUID> owners = jdbcTemplate.query(
                "SELECT user_id FROM cards WHERE id = ?",
                (rs, rowNum) -> rs.getObject("user_id", UUID.class),
                cardId
        );
        if (!owners.isEmpty() && !userId.equals(owners.getFirst())) {
            throw cardNotFound();
        }
    }

    public static String describeLocatorLabel(Map<String, Object> locator) {
        if (locator == null || locator.isEmpty()) {
            return "";
        }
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
            return "Ebook";
        }
        if ("media".equals(kind) && locator.get("start_ms") instanceof Number startMs) {
            long totalSec = Math.max(0L, startMs.longValue() / 1000L);
            return String.format(Locale.ROOT, "%02d:%02d", totalSec / 60, totalSec % 60);
        }
        return "";
    }

    static Map<String, Object> normalizeAndValidateLocator(Map<String, Object> rawLocator, String fallbackQuote) {
        if (rawLocator == null || rawLocator.isEmpty()) {
            throw invalidLocator("Il campo locator è obbligatorio per collegare la carta al passaggio di origine.");
        }
        Object kindObj = rawLocator.get("kind");
        String kind = kindObj instanceof String s ? s.trim().toLowerCase(Locale.ROOT) : "";
        Map<String, Object> copy = new LinkedHashMap<>(rawLocator);
        copy.put("kind", kind);

        switch (kind) {
            case "ebook" -> {
                String cfi = copy.get("cfi") instanceof String s ? s.trim() : "";
                if (!cfi.startsWith("epubcfi(")) {
                    throw invalidLocator("Per gli ebook locator.cfi deve essere un EPUB CFI valido.");
                }
                copy.put("cfi", cfi);
            }
            case "pdf" -> {
                int page = copy.get("page") instanceof Number n ? n.intValue() : -1;
                if (page < 1) {
                    throw invalidLocator("Per i PDF locator.page deve essere >= 1.");
                }
                copy.put("page", page);
                if (!(copy.get("quote") instanceof Map<?, ?> qm) || !qm.containsKey("exact")) {
                    Map<String, Object> selector = new LinkedHashMap<>();
                    selector.put("prefix", "");
                    selector.put("exact", fallbackQuote != null ? fallbackQuote : "");
                    selector.put("suffix", "");
                    copy.put("quote", selector);
                }
            }
            case "media" -> {
                long startMs = copy.get("start_ms") instanceof Number n ? n.longValue() : -1L;
                if (startMs < 0) {
                    throw invalidLocator("Per i media locator.start_ms deve essere >= 0.");
                }
            }
            default -> throw invalidLocator("locator.kind deve essere 'ebook', 'pdf' o 'media'.");
        }
        return copy;
    }

    private static String extractQuoteFromLocator(Map<String, Object> locator) {
        if (locator.get("quote") instanceof Map<?, ?> qm && qm.get("exact") instanceof String exact && !exact.isBlank()) {
            return exact.trim();
        }
        if (locator.get("quote") instanceof String qs && !qs.isBlank()) {
            return qs.trim();
        }
        return null;
    }

    private static String normalizeCardType(String rawType) {
        String normalized = rawType == null ? "" : rawType.trim().toLowerCase(Locale.ROOT);
        if (!VALID_CARD_TYPES.contains(normalized)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-card-type",
                    "Tipo di carta non valido",
                    "Il tipo di flashcard deve essere 'qa' (domanda/risposta) oppure 'cloze' (frase con buco)."
            );
        }
        return normalized;
    }

    private static String requireNonEmptyText(String text, String code, String detail) {
        String trimmed = text == null ? "" : text.trim();
        if (trimmed.isEmpty()) {
            throw new ApiProblemException(HttpStatus.BAD_REQUEST, code, "Campo obbligatorio mancante", detail);
        }
        return trimmed;
    }

    private static String normalizeOptionalText(String text) {
        if (text == null) {
            return null;
        }
        String trimmed = text.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private Instant effectiveClientTimestamp(Instant clientUpdatedAt, Instant now) {
        if (clientUpdatedAt == null || clientUpdatedAt.isAfter(now.plusSeconds(60))) {
            return now;
        }
        return clientUpdatedAt;
    }

    private String serializeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw invalidLocator("Impossibile serializzare il locator JSON.");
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

    private static String csvEscape(String value) {
        if (value == null) {
            return "";
        }
        if (value.contains(",") || value.contains("\"") || value.contains("\n") || value.contains("\r")) {
            return "\"" + value.replace("\"", "\"\"") + "\"";
        }
        return value;
    }

    static void setNullableDouble(java.sql.PreparedStatement ps, int index, Double value) throws SQLException {
        if (value == null) {
            ps.setNull(index, Types.DOUBLE);
        } else {
            ps.setDouble(index, value);
        }
    }

    static void setNullableInt(java.sql.PreparedStatement ps, int index, Integer value) throws SQLException {
        if (value == null) {
            ps.setNull(index, Types.INTEGER);
        } else {
            ps.setInt(index, value);
        }
    }

    public static ApiProblemException cardNotFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "card-not-found",
                "Flashcard non trovata",
                "La flashcard richiesta non esiste nel tuo account."
        );
    }

    private static ApiProblemException invalidLocator(String detail) {
        return new ApiProblemException(HttpStatus.BAD_REQUEST, "invalid-locator", "Ancora non valida", detail);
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
