package study.ancora.study;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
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

/**
 * Sessione di ripasso FSRS (F-52), coda intercalata tra libri quando si filtra per tag (F-53),
 * statistiche degli ultimi 30 giorni nel fuso dell'utente (F-55) e sincronizzazione offline dei ripassi (NF-25).
 */
@Service
public class ReviewService {

    private static final Logger log = LoggerFactory.getLogger(ReviewService.class);
    private static final int DEFAULT_QUEUE_LIMIT = 50;
    private static final int MAX_QUEUE_LIMIT = 200;

    private final JdbcTemplate jdbcTemplate;
    private final CardService cardService;
    private final FsrsEngine fsrsEngine;
    private final StudyUserPrefs studyUserPrefs;
    private final Clock clock;

    public ReviewService(
            JdbcTemplate jdbcTemplate,
            CardService cardService,
            FsrsEngine fsrsEngine,
            StudyUserPrefs studyUserPrefs,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.cardService = cardService;
        this.fsrsEngine = fsrsEngine;
        this.studyUserPrefs = studyUserPrefs;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public StudyDtos.ReviewQueueResponse getReviewQueue(
            UUID userId,
            UUID documentId,
            UUID tagId,
            Integer limitParam
    ) {
        return getReviewQueue(userId, documentId, tagId, null, limitParam);
    }

    @Transactional(readOnly = true)
    public StudyDtos.ReviewQueueResponse getReviewQueue(
            UUID userId,
            UUID documentId,
            UUID tagId,
            UUID projectId,
            Integer limitParam
    ) {
        int limit = limitParam == null ? DEFAULT_QUEUE_LIMIT : Math.clamp(limitParam, 1, MAX_QUEUE_LIMIT);
        Instant now = Instant.now(clock);
        BigDecimal desiredRetention = resolveDesiredRetention(userId);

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
                WHERE c.user_id = ? AND c.deleted_at IS NULL AND c.due <= ?
                """);
        List<Object> params = new ArrayList<>();
        params.add(userId);
        params.add(Timestamp.from(now));

        if (documentId != null) {
            cardService.requireOwnedDocument(userId, documentId);
            sql.append(" AND c.document_id = ?");
            params.add(documentId);
        }
        if (tagId != null) {
            cardService.requireOwnedTag(userId, tagId);
            sql.append(" AND EXISTS (SELECT 1 FROM document_tags dt WHERE dt.document_id = c.document_id AND dt.tag_id = ?)");
            params.add(tagId);
        }
        if (projectId != null) {
            cardService.requireOwnedProject(userId, projectId);
            sql.append(" AND EXISTS (SELECT 1 FROM study_project_sources sps WHERE sps.document_id = c.document_id AND sps.project_id = ?)");
            params.add(projectId);
        }

        sql.append(" ORDER BY c.due ASC, c.created_at ASC, c.id ASC");

        List<StudyDtos.CardResponse> allDue = jdbcTemplate.query(
                sql.toString(),
                (rs, rowNum) -> cardService.mapCardRow(rs, false),
                params.toArray()
        );

        Set<UUID> distinctDocs = new LinkedHashSet<>();
        for (StudyDtos.CardResponse c : allDue) {
            distinctDocs.add(c.documentId());
        }

        // F-53: quando la sessione copre più libri (es. filtro per tag o ripasso globale),
        // le carte di libri diversi si alternano round-robin (Libro A, Libro B, Libro A, Libro B...).
        List<StudyDtos.CardResponse> ordered = documentId != null
                ? allDue.subList(0, Math.min(limit, allDue.size()))
                : interleaveAcrossDocuments(allDue, limit);

        List<StudyDtos.ReviewQueueItemResponse> items = ordered.stream()
                .map(card -> new StudyDtos.ReviewQueueItemResponse(
                        card,
                        fsrsEngine.previewIntervals(toSnapshot(card), now, desiredRetention)
                ))
                .toList();

        int dueTotal = allDue.size();
        int estimatedMinutes = estimateMinutes(dueTotal);
        return new StudyDtos.ReviewQueueResponse(dueTotal, estimatedMinutes, distinctDocs.size(), items);
    }

    @Transactional
    public StudyDtos.SubmitReviewResponse submitReview(
            UUID userId,
            UUID cardId,
            StudyDtos.SubmitReviewRequest request
    ) {
        StudyDtos.CardResponse currentCard = cardService.requireActiveCard(userId, cardId);
        Instant now = Instant.now(clock);
        Instant reviewedAt = (request.reviewedAt() != null && !request.reviewedAt().isAfter(now.plusSeconds(60)))
                ? request.reviewedAt()
                : now;
        BigDecimal desiredRetention = resolveDesiredRetention(userId);

        UUID reviewLogId = request.id() != null ? request.id() : UUID.randomUUID();
        Boolean alreadyLogged = jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM review_logs WHERE id = ? AND user_id = ?)",
                Boolean.class,
                reviewLogId,
                userId
        );
        if (Boolean.TRUE.equals(alreadyLogged)) {
            StudyDtos.RatingIntervalsDto nextIntervals = fsrsEngine.previewIntervals(
                    toSnapshot(currentCard),
                    reviewedAt,
                    desiredRetention
            );
            return new StudyDtos.SubmitReviewResponse(currentCard, reviewLogId, reviewedAt, nextIntervals);
        }

        ensureReviewLogNotOwnedByAnotherUser(reviewLogId, userId);

        FsrsEngine.FsrsOutcome outcome = fsrsEngine.review(
                toSnapshot(currentCard),
                request.rating(),
                reviewedAt,
                request.durationMs(),
                desiredRetention
        );
        FsrsEngine.CardSnapshot next = outcome.next();

        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement("""
                    UPDATE cards
                    SET due = ?, stability = ?, difficulty = ?, step = ?,
                        elapsed_days = ?, scheduled_days = ?, reps = ?, lapses = ?,
                        state = ?, last_review = ?, updated_at = ?
                    WHERE id = ? AND user_id = ? AND deleted_at IS NULL
                    """);
            ps.setTimestamp(1, Timestamp.from(next.due()));
            CardService.setNullableDouble(ps, 2, next.stability());
            CardService.setNullableDouble(ps, 3, next.difficulty());
            CardService.setNullableInt(ps, 4, next.step());
            ps.setInt(5, next.elapsedDays());
            ps.setInt(6, next.scheduledDays());
            ps.setInt(7, next.reps());
            ps.setInt(8, next.lapses());
            ps.setString(9, next.state());
            ps.setTimestamp(10, Timestamp.from(next.lastReview()));
            ps.setTimestamp(11, Timestamp.from(now));
            ps.setObject(12, cardId);
            ps.setObject(13, userId);
            return ps;
        });

        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement("""
                    INSERT INTO review_logs (
                        id, user_id, card_id, rating, reviewed_at, duration_ms,
                        prev_state, prev_stability, prev_difficulty, prev_elapsed_days, prev_scheduled_days,
                        prev_due, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """);
            ps.setObject(1, reviewLogId);
            ps.setObject(2, userId);
            ps.setObject(3, cardId);
            ps.setShort(4, (short) request.rating());
            ps.setTimestamp(5, Timestamp.from(reviewedAt));
            ps.setInt(6, Math.max(0, request.durationMs()));
            ps.setString(7, outcome.prevState());
            CardService.setNullableDouble(ps, 8, outcome.prevStability());
            CardService.setNullableDouble(ps, 9, outcome.prevDifficulty());
            ps.setInt(10, outcome.prevElapsedDays());
            ps.setInt(11, outcome.prevScheduledDays());
            if (currentCard.due() != null) {
                ps.setTimestamp(12, Timestamp.from(currentCard.due()));
            } else {
                ps.setNull(12, java.sql.Types.TIMESTAMP_WITH_TIMEZONE);
            }
            ps.setTimestamp(13, Timestamp.from(now));
            return ps;
        });

        StudyDtos.CardResponse updatedCard = cardService.requireActiveCard(userId, cardId);
        StudyDtos.RatingIntervalsDto nextIntervals = fsrsEngine.previewIntervals(next, reviewedAt, desiredRetention);

        log.info("Recorded FSRS review userId={} cardId={} rating={} nextState={}",
                userId, cardId, request.rating(), next.state());

        return new StudyDtos.SubmitReviewResponse(updatedCard, reviewLogId, reviewedAt, nextIntervals);
    }

    @Transactional(readOnly = true)
    public StudyDtos.ReviewStatsResponse getReviewStats(UUID userId, UUID tagId) {
        return getReviewStats(userId, tagId, null);
    }

    @Transactional(readOnly = true)
    public StudyDtos.ReviewStatsResponse getReviewStats(UUID userId, UUID tagId, UUID projectId) {
        if (tagId != null) {
            cardService.requireOwnedTag(userId, tagId);
        }
        if (projectId != null) {
            cardService.requireOwnedProject(userId, projectId);
        }

        Instant now = Instant.now(clock);
        ZoneId userZone = resolveUserZone(userId);
        LocalDate todayLocal = LocalDate.ofInstant(now, userZone);
        LocalDate startDate = todayLocal.minusDays(29);
        Instant startInstant = startDate.atStartOfDay(userZone).toInstant();

        StringBuilder docSql = new StringBuilder("""
                SELECT d.id AS document_id,
                       d.title,
                       (d.cover_key IS NOT NULL AND d.cover_key <> '') AS has_cover,
                       d.render_kind,
                       COUNT(c.id) AS total_cards,
                       COUNT(c.id) FILTER (WHERE c.due <= ?) AS due_cards
                FROM cards c
                JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
                WHERE c.user_id = ? AND c.deleted_at IS NULL
                """);
        List<Object> docParams = new ArrayList<>();
        docParams.add(Timestamp.from(now));
        docParams.add(userId);
        if (tagId != null) {
            docSql.append(" AND EXISTS (SELECT 1 FROM document_tags dt WHERE dt.document_id = c.document_id AND dt.tag_id = ?)");
            docParams.add(tagId);
        }
        if (projectId != null) {
            docSql.append(" AND EXISTS (SELECT 1 FROM study_project_sources sps WHERE sps.document_id = c.document_id AND sps.project_id = ?)");
            docParams.add(projectId);
        }
        docSql.append("""
                 GROUP BY d.id, d.title, d.cover_key, d.render_kind
                 ORDER BY due_cards DESC, LOWER(d.title) ASC
                """);

        List<StudyDtos.DocumentCardSummaryDto> byDocument = jdbcTemplate.query(
                docSql.toString(),
                (rs, rowNum) -> new StudyDtos.DocumentCardSummaryDto(
                        rs.getObject("document_id", UUID.class),
                        rs.getString("title"),
                        rs.getBoolean("has_cover"),
                        rs.getString("render_kind"),
                        rs.getLong("total_cards"),
                        rs.getLong("due_cards")
                ),
                docParams.toArray()
        );

        long dueTodayCount = 0L;
        long totalCardsCount = 0L;
        int dueDocumentCount = 0;
        for (StudyDtos.DocumentCardSummaryDto item : byDocument) {
            totalCardsCount += item.totalCards();
            dueTodayCount += item.dueCards();
            if (item.dueCards() > 0) {
                dueDocumentCount++;
            }
        }

        List<Instant> reviewedTimestamps = jdbcTemplate.query(
                """
                SELECT reviewed_at
                FROM review_logs
                WHERE user_id = ? AND reviewed_at >= ?
                """,
                (rs, rowNum) -> rs.getTimestamp("reviewed_at").toInstant(),
                userId,
                Timestamp.from(startInstant)
        );

        Map<LocalDate, Long> countsByDay = new LinkedHashMap<>();
        for (int i = 0; i < 30; i++) {
            countsByDay.put(startDate.plusDays(i), 0L);
        }
        long reviewedLast30Days = 0L;
        for (Instant revTs : reviewedTimestamps) {
            LocalDate localDay = LocalDate.ofInstant(revTs, userZone);
            if (!localDay.isBefore(startDate) && !localDay.isAfter(todayLocal)) {
                countsByDay.computeIfPresent(localDay, (k, v) -> v + 1L);
                reviewedLast30Days++;
            }
        }

        List<StudyDtos.DailyReviewCountDto> last30Days = countsByDay.entrySet().stream()
                .map(e -> new StudyDtos.DailyReviewCountDto(e.getKey(), e.getValue()))
                .toList();

        return new StudyDtos.ReviewStatsResponse(
                dueTodayCount,
                totalCardsCount,
                estimateMinutes((int) Math.min(Integer.MAX_VALUE, dueTodayCount)),
                dueDocumentCount,
                reviewedLast30Days,
                byDocument,
                last30Days
        );
    }

    @Transactional
    public StudyDtos.CardResponse applySyncReview(
            UUID userId,
            AnnotationDtos.SyncOperation op,
            Instant effectiveTs
    ) {
        if (op.entityId() == null || op.payload() == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-sync-operation",
                    "Operazione di sincronizzazione non valida",
                    "Review sync richiede entityId (cardId) e payload."
            );
        }
        int rating = op.payload().get("rating") instanceof Number n ? n.intValue() : 0;
        int durationMs = op.payload().get("durationMs") instanceof Number n ? n.intValue() : 0;
        UUID reviewLogId = null;
        if (op.payload().get("reviewLogId") instanceof String s && !s.isBlank()) {
            reviewLogId = UUID.fromString(s.trim());
        }

        StudyDtos.SubmitReviewRequest req = new StudyDtos.SubmitReviewRequest(
                reviewLogId,
                rating,
                Math.max(0, durationMs),
                effectiveTs
        );
        return submitReview(userId, op.entityId(), req).card();
    }

    public StudyDtos.RatingIntervalsDto previewIntervalsForCard(
            StudyDtos.CardResponse card,
            Instant now,
            BigDecimal desiredRetention
    ) {
        return fsrsEngine.previewIntervals(FsrsEngine.CardSnapshot.fromCardResponse(card), now, desiredRetention);
    }

    public static List<StudyDtos.CardResponse> interleaveAcrossDocuments(
            List<StudyDtos.CardResponse> cardsOrderedByDue,
            int limit
    ) {
        if (cardsOrderedByDue.isEmpty() || limit <= 0) {
            return List.of();
        }
        Map<UUID, Deque<StudyDtos.CardResponse>> buckets = new LinkedHashMap<>();
        for (StudyDtos.CardResponse card : cardsOrderedByDue) {
            buckets.computeIfAbsent(card.documentId(), ignored -> new ArrayDeque<>()).addLast(card);
        }
        if (buckets.size() <= 1) {
            return cardsOrderedByDue.subList(0, Math.min(limit, cardsOrderedByDue.size()));
        }

        List<StudyDtos.CardResponse> interleaved = new ArrayList<>(Math.min(limit, cardsOrderedByDue.size()));
        while (interleaved.size() < limit) {
            boolean pickedInRound = false;
            for (Deque<StudyDtos.CardResponse> queue : buckets.values()) {
                if (!queue.isEmpty()) {
                    interleaved.add(queue.removeFirst());
                    pickedInRound = true;
                    if (interleaved.size() >= limit) {
                        break;
                    }
                }
            }
            if (!pickedInRound) {
                break;
            }
        }
        return interleaved;
    }

    public static int estimateMinutes(int dueCount) {
        if (dueCount <= 0) {
            return 0;
        }
        return Math.max(1, Math.round(dueCount * 20.0f / 60.0f));
    }

    private BigDecimal resolveDesiredRetention(UUID userId) {
        return studyUserPrefs.resolveDesiredRetention(userId);
    }

    private ZoneId resolveUserZone(UUID userId) {
        return studyUserPrefs.resolveUserZone(userId);
    }

    private void ensureReviewLogNotOwnedByAnotherUser(UUID reviewLogId, UUID userId) {
        List<UUID> owners = jdbcTemplate.query(
                "SELECT user_id FROM review_logs WHERE id = ?",
                (rs, rowNum) -> rs.getObject("user_id", UUID.class),
                reviewLogId
        );
        if (!owners.isEmpty() && !userId.equals(owners.getFirst())) {
            throw CardService.cardNotFound();
        }
    }

    private static FsrsEngine.CardSnapshot toSnapshot(StudyDtos.CardResponse c) {
        return new FsrsEngine.CardSnapshot(
                c.id(),
                c.due(),
                c.stability(),
                c.difficulty(),
                c.step(),
                c.elapsedDays(),
                c.scheduledDays(),
                c.reps(),
                c.lapses(),
                c.state(),
                c.lastReview()
        );
    }
}
