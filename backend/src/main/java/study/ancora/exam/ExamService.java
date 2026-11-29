package study.ancora.exam;

import io.github.openspacedrepetition.Scheduler;
import java.math.BigDecimal;
import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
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
import study.ancora.billing.BillingEntitlementService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.projects.ProjectDtos;
import study.ancora.projects.ProjectService;
import study.ancora.study.CardService;
import study.ancora.study.FsrsEngine;
import study.ancora.study.ReviewService;
import study.ancora.study.StudyDtos;
import study.ancora.study.StudyUserPrefs;

/**
 * Servizio principale per la Modalità Esame sui Progetti di Studio (Fase 16, ADR 0007, F-160..F-165).
 * Garantisce l'ordine dei controlli 404 (proprietà progetto) -> 402 (Pro/Pass) -> 404 (esame assente),
 * il filtraggio dei documenti oscurati (F-93) e la natura read-only delle viste panoramica e coda.
 */
@Service
public class ExamService {

    private static final Logger log = LoggerFactory.getLogger(ExamService.class);
    public static final int DEFAULT_REVIEW_ONLY_DAYS = 3;
    public static final int MAX_REVIEW_ONLY_DAYS = 14;
    public static final int MAX_EXAM_HORIZON_DAYS = 365;
    public static final int MAX_TITLE_LENGTH = 200;
    public static final int DAILY_EXTRA_CAP_READING = 20;
    private static final int DEFAULT_QUEUE_LIMIT = 50;
    private static final int MAX_QUEUE_LIMIT = 200;

    private final JdbcTemplate jdbcTemplate;
    private final ProjectService projectService;
    private final CardService cardService;
    private final ReviewService reviewService;
    private final FsrsEngine fsrsEngine;
    private final StudyUserPrefs studyUserPrefs;
    private final DocumentTocService documentTocService;
    private final BillingEntitlementService entitlementService;
    private final Clock clock;

    public ExamService(
            JdbcTemplate jdbcTemplate,
            ProjectService projectService,
            CardService cardService,
            ReviewService reviewService,
            FsrsEngine fsrsEngine,
            StudyUserPrefs studyUserPrefs,
            DocumentTocService documentTocService,
            BillingEntitlementService entitlementService,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.projectService = projectService;
        this.cardService = cardService;
        this.reviewService = reviewService;
        this.fsrsEngine = fsrsEngine;
        this.studyUserPrefs = studyUserPrefs;
        this.documentTocService = documentTocService;
        this.entitlementService = entitlementService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ExamDtos.ExamConfigResponse getExam(UUID userId, UUID projectId) {
        ProjectHeader project = requireOwnedProject(userId, projectId);
        ExamRow row = requireExamRow(userId, projectId);
        LocalDate todayLocal = LocalDate.ofInstant(Instant.now(clock), studyUserPrefs.resolveUserZone(userId));
        return toConfigResponse(row, project.title(), todayLocal);
    }

    @Transactional(readOnly = true)
    public List<ExamDtos.ExamConfigResponse> listExams(UUID userId) {
        LocalDate todayLocal = LocalDate.ofInstant(Instant.now(clock), studyUserPrefs.resolveUserZone(userId));
        return jdbcTemplate.query(
                """
                SELECT e.id, e.project_id, sp.title AS project_title, e.title, e.exam_date,
                       e.review_only_days, e.created_at, e.updated_at
                FROM study_exams e
                JOIN study_projects sp ON sp.id = e.project_id AND sp.user_id = e.user_id
                WHERE e.user_id = ?
                ORDER BY e.exam_date ASC, e.created_at ASC
                """,
                (rs, rowNum) -> {
                    ExamRow row = mapExamRow(rs);
                    return toConfigResponse(row, rs.getString("project_title"), todayLocal);
                },
                userId
        );
    }

    @Transactional
    public ExamDtos.ExamConfigResponse upsertExam(
            UUID userId,
            UUID projectId,
            ExamDtos.UpsertExamRequest request
    ) {
        ProjectHeader project = requireOwnedProject(userId, projectId);
        requireEffectivePro(userId);

        if (request == null || request.examDate() == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "exam-date-invalid",
                    "Data d'esame non valida",
                    "La data dell'esame è obbligatoria."
            );
        }

        Instant now = Instant.now(clock);
        ZoneId userZone = studyUserPrefs.resolveUserZone(userId);
        LocalDate todayLocal = LocalDate.ofInstant(now, userZone);
        LocalDate examDate = request.examDate();
        if (examDate.isBefore(todayLocal) || examDate.isAfter(todayLocal.plusDays(MAX_EXAM_HORIZON_DAYS))) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "exam-date-invalid",
                    "Data d'esame non valida",
                    "La data dell'esame deve essere compresa tra oggi e i prossimi 365 giorni."
            );
        }

        int reviewOnlyDays = request.reviewOnlyDays() == null ? DEFAULT_REVIEW_ONLY_DAYS : request.reviewOnlyDays();
        if (reviewOnlyDays < 0 || reviewOnlyDays > MAX_REVIEW_ONLY_DAYS) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "exam-review-days-invalid",
                    "Giorni di solo ripasso non validi",
                    "I giorni finali di solo ripasso devono essere compresi tra 0 e 14."
            );
        }

        String normalizedTitle = null;
        if (request.title() != null) {
            String trimmed = request.title().trim();
            if (trimmed.length() > MAX_TITLE_LENGTH) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "exam-title-too-long",
                        "Titolo esame troppo lungo",
                        "Il titolo dell'esame non può superare 200 caratteri."
                );
            }
            if (!trimmed.isEmpty()) {
                normalizedTitle = trimmed;
            }
        }

        Timestamp nowTs = Timestamp.from(now);
        jdbcTemplate.update(
                """
                INSERT INTO study_exams (
                    id, user_id, project_id, title, exam_date, review_only_days, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (project_id) DO UPDATE
                SET title = EXCLUDED.title,
                    exam_date = EXCLUDED.exam_date,
                    review_only_days = EXCLUDED.review_only_days,
                    updated_at = EXCLUDED.updated_at
                WHERE study_exams.user_id = EXCLUDED.user_id
                """,
                UUID.randomUUID(),
                userId,
                projectId,
                normalizedTitle,
                Date.valueOf(examDate),
                (short) reviewOnlyDays,
                nowTs,
                nowTs
        );

        ExamRow saved = requireExamRow(userId, projectId);
        log.info("Upserted exam userId={} projectId={} examDate={}", userId, projectId, examDate);
        return toConfigResponse(saved, project.title(), todayLocal);
    }

    @Transactional
    public void deleteExam(UUID userId, UUID projectId) {
        requireOwnedProject(userId, projectId);
        int deleted = jdbcTemplate.update(
                "DELETE FROM study_exams WHERE project_id = ? AND user_id = ?",
                projectId,
                userId
        );
        if (deleted == 0) {
            throw examNotFound();
        }
        log.info("Deleted exam userId={} projectId={}", userId, projectId);
    }

    @Transactional(readOnly = true)
    public ExamDtos.ExamOverviewResponse getOverview(UUID userId, UUID projectId) {
        requireOwnedProject(userId, projectId);
        requireEffectivePro(userId);
        ExamRow examRow = requireExamRow(userId, projectId);

        ProjectDtos.ProjectResponse project = projectService.getProject(userId, projectId);
        Instant now = Instant.now(clock);
        ZoneId userZone = studyUserPrefs.resolveUserZone(userId);
        LocalDate todayLocal = LocalDate.ofInstant(now, userZone);
        BigDecimal desiredRetention = studyUserPrefs.resolveDesiredRetention(userId);

        ExamDtos.ExamConfigResponse config = toConfigResponse(examRow, project.title(), todayLocal);
        int readingDaysLeft = ReadingPlanCalculator.computeReadingDaysLeft(config.daysLeft(), examRow.reviewOnlyDays());

        List<ProjectDtos.ProjectSourceDto> visibleSources = project.sources();
        Set<UUID> visibleDocIds = new LinkedHashSet<>();
        List<UUID> tocDocIds = new ArrayList<>();
        List<UUID> mediaDocIds = new ArrayList<>();
        for (ProjectDtos.ProjectSourceDto src : visibleSources) {
            visibleDocIds.add(src.documentId());
            if ("media".equalsIgnoreCase(src.renderKind())) {
                mediaDocIds.add(src.documentId());
            } else {
                tocDocIds.add(src.documentId());
            }
        }

        List<StudyDtos.CardResponse> visibleCards = loadVisibleProjectCards(userId, projectId, visibleDocIds);
        Scheduler scheduler = fsrsEngine.buildScheduler(desiredRetention);
        Instant targetInstant = ExamMasteryCalculator.resolveTargetInstant(examRow.examDate(), userZone, now);

        List<ExamMasteryCalculator.CardMastery> allEvaluated = new ArrayList<>(visibleCards.size());
        Map<UUID, List<ExamMasteryCalculator.CardMastery>> evaluatedByDoc = new LinkedHashMap<>();
        int dueCardsCount = 0;
        int atRiskCount = 0;
        double retentionThreshold = desiredRetention.doubleValue();

        for (StudyDtos.CardResponse card : visibleCards) {
            ExamMasteryCalculator.CardMastery evaluated = ExamMasteryCalculator.evaluateCard(scheduler, card, targetInstant);
            allEvaluated.add(evaluated);
            evaluatedByDoc.computeIfAbsent(card.documentId(), ignored -> new ArrayList<>()).add(evaluated);

            if (isDue(card, now)) {
                dueCardsCount++;
            } else if (!ReadingPlanCalculator.PHASE_PAST.equals(config.phase())
                    && isEligibleExtraCandidate(card, evaluated, retentionThreshold)) {
                atRiskCount++;
            }
        }

        ExtraQuota quota = computeExtraQuota(userId, projectId, config.phase(), atRiskCount, todayLocal, userZone);

        Map<UUID, List<ExamDtos.TocEntryInput>> tocsByDoc = documentTocService.loadTocsByDocumentIds(userId, tocDocIds);
        Map<UUID, List<ExamMasteryCalculator.MediaChapterRow>> mediaChaptersByDoc =
                loadMediaChaptersByDoc(userId, mediaDocIds);

        List<ExamDtos.ExamSourceOverviewDto> sourceOverviews = new ArrayList<>(visibleSources.size());
        for (ProjectDtos.ProjectSourceDto src : visibleSources) {
            List<ExamMasteryCalculator.CardMastery> docCards =
                    evaluatedByDoc.getOrDefault(src.documentId(), List.of());
            ExamDtos.MasterySummaryDto sourceMastery = ExamMasteryCalculator.summarize(docCards);

            ReadingPlanCalculator.SourcePlan plan = ReadingPlanCalculator.computeSourcePlan(
                    src.renderKind(),
                    src.status(),
                    src.pageCount(),
                    src.durationMs(),
                    src.readingProgress(),
                    readingDaysLeft
            );

            boolean tocAvailable;
            List<ExamDtos.ChapterMasteryDto> chapters;
            if ("media".equalsIgnoreCase(src.renderKind())) {
                List<ExamMasteryCalculator.MediaChapterRow> chRows =
                        mediaChaptersByDoc.getOrDefault(src.documentId(), List.of());
                tocAvailable = !chRows.isEmpty();
                chapters = ExamMasteryCalculator.groupMediaChapters(chRows, docCards);
            } else if ("pdf".equalsIgnoreCase(src.renderKind())) {
                List<ExamDtos.TocEntryInput> tocEntries = tocsByDoc.getOrDefault(src.documentId(), List.of());
                tocAvailable = !tocEntries.isEmpty();
                chapters = ExamMasteryCalculator.groupPdfChapters(tocEntries, docCards);
            } else {
                List<ExamDtos.TocEntryInput> tocEntries = tocsByDoc.getOrDefault(src.documentId(), List.of());
                tocAvailable = !tocEntries.isEmpty();
                chapters = ExamMasteryCalculator.groupEbookChapters(tocEntries, docCards);
            }

            sourceOverviews.add(new ExamDtos.ExamSourceOverviewDto(
                    src.documentId(),
                    src.title(),
                    src.renderKind(),
                    src.status(),
                    plan.planUnit(),
                    plan.remainingUnits(),
                    plan.dailyTargetUnits(),
                    src.readingProgress(),
                    tocAvailable,
                    sourceMastery,
                    chapters
            ));
        }

        ExamDtos.MasterySummaryDto overallMastery = ExamMasteryCalculator.summarize(allEvaluated);
        return new ExamDtos.ExamOverviewResponse(
                config,
                todayLocal,
                readingDaysLeft,
                dueCardsCount,
                quota.extraTotal(),
                quota.atRiskTotal(),
                quota.remainingToday(),
                quota.dailyCap(),
                overallMastery,
                sourceOverviews
        );
    }

    @Transactional(readOnly = true)
    public ExamDtos.ExamQueueResponse getExamQueue(UUID userId, UUID projectId, Integer limitParam) {
        requireOwnedProject(userId, projectId);
        requireEffectivePro(userId);
        ExamRow examRow = requireExamRow(userId, projectId);

        int limit = limitParam == null ? DEFAULT_QUEUE_LIMIT : Math.clamp(limitParam, 1, MAX_QUEUE_LIMIT);
        ProjectDtos.ProjectResponse project = projectService.getProject(userId, projectId);
        Instant now = Instant.now(clock);
        ZoneId userZone = studyUserPrefs.resolveUserZone(userId);
        LocalDate todayLocal = LocalDate.ofInstant(now, userZone);
        BigDecimal desiredRetention = studyUserPrefs.resolveDesiredRetention(userId);

        int daysLeft = ReadingPlanCalculator.computeDaysLeft(todayLocal, examRow.examDate());
        String phase = ReadingPlanCalculator.computePhase(daysLeft, examRow.reviewOnlyDays());

        Set<UUID> visibleDocIds = new LinkedHashSet<>();
        for (ProjectDtos.ProjectSourceDto src : project.sources()) {
            visibleDocIds.add(src.documentId());
        }
        List<StudyDtos.CardResponse> visibleCards = loadVisibleProjectCards(userId, projectId, visibleDocIds);

        Scheduler scheduler = fsrsEngine.buildScheduler(desiredRetention);
        Instant targetInstant = ExamMasteryCalculator.resolveTargetInstant(examRow.examDate(), userZone, now);
        double retentionThreshold = desiredRetention.doubleValue();

        List<StudyDtos.CardResponse> dueCards = new ArrayList<>();
        Map<UUID, Double> retrievabilityByCardId = new LinkedHashMap<>();
        List<ExamMasteryCalculator.CardMastery> extraCandidates = new ArrayList<>();

        for (StudyDtos.CardResponse card : visibleCards) {
            ExamMasteryCalculator.CardMastery evaluated = ExamMasteryCalculator.evaluateCard(scheduler, card, targetInstant);
            retrievabilityByCardId.put(card.id(), evaluated.retrievability());
            if (isDue(card, now)) {
                dueCards.add(card);
            } else if (!ReadingPlanCalculator.PHASE_PAST.equals(phase)
                    && isEligibleExtraCandidate(card, evaluated, retentionThreshold)) {
                extraCandidates.add(evaluated);
            }
        }

        extraCandidates.sort(Comparator
                .comparingDouble((ExamMasteryCalculator.CardMastery cm) -> cm.retrievability())
                .thenComparing(cm -> cm.card().due())
                .thenComparing(cm -> cm.card().id()));

        ExtraQuota quota = computeExtraQuota(userId, projectId, phase, extraCandidates.size(), todayLocal, userZone);
        List<StudyDtos.CardResponse> orderedDue = ReviewService.interleaveAcrossDocuments(dueCards, limit);

        List<ExamDtos.ExamQueueItemResponse> items = new ArrayList<>(Math.min(limit, orderedDue.size() + quota.extraTotal()));
        Set<UUID> itemDocIds = new LinkedHashSet<>();

        for (StudyDtos.CardResponse dueCard : orderedDue) {
            items.add(new ExamDtos.ExamQueueItemResponse(
                    dueCard,
                    reviewService.previewIntervalsForCard(dueCard, now, desiredRetention),
                    false,
                    retrievabilityByCardId.get(dueCard.id())
            ));
            itemDocIds.add(dueCard.documentId());
        }

        int remainingSlots = Math.max(0, limit - items.size());
        int extrasToInclude = Math.min(remainingSlots, quota.extraTotal());
        for (int i = 0; i < extrasToInclude; i++) {
            ExamMasteryCalculator.CardMastery cm = extraCandidates.get(i);
            items.add(new ExamDtos.ExamQueueItemResponse(
                    cm.card(),
                    reviewService.previewIntervalsForCard(cm.card(), now, desiredRetention),
                    true,
                    cm.retrievability()
            ));
            itemDocIds.add(cm.card().documentId());
        }

        return new ExamDtos.ExamQueueResponse(
                dueCards.size(),
                quota.extraTotal(),
                quota.atRiskTotal(),
                quota.remainingToday(),
                quota.dailyCap(),
                phase,
                ReviewService.estimateMinutes(items.size()),
                itemDocIds.size(),
                items
        );
    }

    @Transactional(readOnly = true)
    public List<ExamDtos.ExamExportDto> exportUserExams(UUID userId) {
        return jdbcTemplate.query(
                """
                SELECT e.id, e.project_id, sp.title AS project_title, e.title, e.exam_date,
                       e.review_only_days, e.created_at, e.updated_at
                FROM study_exams e
                JOIN study_projects sp ON sp.id = e.project_id AND sp.user_id = e.user_id
                WHERE e.user_id = ?
                ORDER BY e.exam_date ASC, e.created_at ASC
                """,
                (rs, rowNum) -> new ExamDtos.ExamExportDto(
                        rs.getObject("id", UUID.class),
                        rs.getObject("project_id", UUID.class),
                        rs.getString("project_title"),
                        rs.getString("title"),
                        rs.getDate("exam_date").toLocalDate(),
                        rs.getInt("review_only_days"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                userId
        );
    }

    private List<StudyDtos.CardResponse> loadVisibleProjectCards(
            UUID userId,
            UUID projectId,
            Set<UUID> visibleDocIds
    ) {
        if (visibleDocIds.isEmpty()) {
            return List.of();
        }
        return cardService.listCards(userId, null, null, projectId).stream()
                .filter(c -> visibleDocIds.contains(c.documentId()))
                .toList();
    }

    private ExtraQuota computeExtraQuota(
            UUID userId,
            UUID projectId,
            String phase,
            int atRiskCount,
            LocalDate todayLocal,
            ZoneId userZone
    ) {
        if (ReadingPlanCalculator.PHASE_PAST.equals(phase)) {
            return new ExtraQuota(0, 0, 0, 0);
        }
        if (ReadingPlanCalculator.PHASE_REVIEW_ONLY.equals(phase)
                || ReadingPlanCalculator.PHASE_EXAM_DAY.equals(phase)) {
            return new ExtraQuota(atRiskCount, atRiskCount, null, null);
        }
        Instant startOfToday = todayLocal.atStartOfDay(userZone).toInstant();
        int earlyReviewedToday = countEarlyReviewedCardsToday(userId, projectId, startOfToday);
        int remainingToday = Math.max(0, DAILY_EXTRA_CAP_READING - earlyReviewedToday);
        int servableToday = Math.min(atRiskCount, remainingToday);
        return new ExtraQuota(servableToday, atRiskCount, remainingToday, DAILY_EXTRA_CAP_READING);
    }

    private int countEarlyReviewedCardsToday(UUID userId, UUID projectId, Instant startOfToday) {
        Integer count = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(DISTINCT rl.card_id)
                FROM review_logs rl
                JOIN cards c ON c.id = rl.card_id AND c.user_id = rl.user_id
                JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id AND d.hidden_at IS NULL
                WHERE rl.user_id = ?
                  AND rl.reviewed_at >= ?
                  AND rl.prev_due IS NOT NULL
                  AND rl.prev_state = 'review'
                  AND rl.prev_due > rl.reviewed_at + INTERVAL '1 minute'
                  AND EXISTS (
                      SELECT 1 FROM study_project_sources sps
                      WHERE sps.document_id = c.document_id AND sps.project_id = ?
                  )
                """,
                Integer.class,
                userId,
                Timestamp.from(startOfToday),
                projectId
        );
        return count == null ? 0 : count;
    }

    private Map<UUID, List<ExamMasteryCalculator.MediaChapterRow>> loadMediaChaptersByDoc(
            UUID userId,
            List<UUID> mediaDocIds
    ) {
        if (mediaDocIds.isEmpty()) {
            return Map.of();
        }
        String placeholders = String.join(",", mediaDocIds.stream().map(ignored -> "?").toList());
        String sql = "SELECT mc.document_id, mc.idx, mc.start_ms, mc.title "
                + "FROM media_chapters mc "
                + "JOIN documents d ON d.id = mc.document_id AND d.user_id = mc.user_id AND d.hidden_at IS NULL "
                + "WHERE mc.user_id = ? AND mc.document_id IN (" + placeholders + ") "
                + "ORDER BY mc.start_ms ASC, mc.idx ASC";

        List<Object> params = new ArrayList<>(mediaDocIds.size() + 1);
        params.add(userId);
        params.addAll(mediaDocIds);

        Map<UUID, List<ExamMasteryCalculator.MediaChapterRow>> map = new LinkedHashMap<>();
        jdbcTemplate.query(sql, rs -> {
            UUID docId = rs.getObject("document_id", UUID.class);
            map.computeIfAbsent(docId, ignored -> new ArrayList<>())
                    .add(new ExamMasteryCalculator.MediaChapterRow(
                            rs.getInt("idx"),
                            rs.getLong("start_ms"),
                            rs.getString("title")
                    ));
        }, params.toArray());
        return map;
    }

    private ProjectHeader requireOwnedProject(UUID userId, UUID projectId) {
        List<ProjectHeader> rows = jdbcTemplate.query(
                "SELECT id, title FROM study_projects WHERE id = ? AND user_id = ?",
                (rs, rowNum) -> new ProjectHeader(rs.getObject("id", UUID.class), rs.getString("title")),
                projectId,
                userId
        );
        if (rows.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "project-not-found",
                    "Progetto non trovato",
                    "Il progetto di studio richiesto non esiste."
            );
        }
        return rows.getFirst();
    }

    private void requireEffectivePro(UUID userId) {
        if (!entitlementService.isEffectivePro(userId)) {
            throw new ApiProblemException(
                    HttpStatus.PAYMENT_REQUIRED,
                    "pro-plan-required",
                    "Piano Pro richiesto",
                    "La Modalità Esame è disponibile con il Piano Pro o il Pass Sessione d'Esame attivo."
            );
        }
    }

    private ExamRow requireExamRow(UUID userId, UUID projectId) {
        List<ExamRow> rows = jdbcTemplate.query(
                """
                SELECT id, project_id, title, exam_date, review_only_days, created_at, updated_at
                FROM study_exams
                WHERE project_id = ? AND user_id = ?
                """,
                (rs, rowNum) -> mapExamRow(rs),
                projectId,
                userId
        );
        if (rows.isEmpty()) {
            throw examNotFound();
        }
        return rows.getFirst();
    }

    private static boolean isDue(StudyDtos.CardResponse card, Instant now) {
        return card.due() == null || !card.due().isAfter(now);
    }

    private static boolean isEligibleExtraCandidate(
            StudyDtos.CardResponse card,
            ExamMasteryCalculator.CardMastery evaluated,
            double retentionThreshold
    ) {
        return "review".equalsIgnoreCase(card.state())
                && evaluated.retrievability() != null
                && evaluated.retrievability() < retentionThreshold;
    }

    private static ExamDtos.ExamConfigResponse toConfigResponse(
            ExamRow row,
            String projectTitle,
            LocalDate todayLocal
    ) {
        int daysLeft = ReadingPlanCalculator.computeDaysLeft(todayLocal, row.examDate());
        String phase = ReadingPlanCalculator.computePhase(daysLeft, row.reviewOnlyDays());
        return new ExamDtos.ExamConfigResponse(
                row.id(),
                row.projectId(),
                projectTitle,
                row.title(),
                row.examDate(),
                row.reviewOnlyDays(),
                daysLeft,
                phase,
                row.createdAt(),
                row.updatedAt()
        );
    }

    private static ExamRow mapExamRow(ResultSet rs) throws SQLException {
        return new ExamRow(
                rs.getObject("id", UUID.class),
                rs.getObject("project_id", UUID.class),
                rs.getString("title"),
                rs.getDate("exam_date").toLocalDate(),
                rs.getInt("review_only_days"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant()
        );
    }

    private static ApiProblemException examNotFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "exam-not-found",
                "Esame non configurato",
                "Nessun esame è configurato per questo progetto."
        );
    }

    private record ProjectHeader(UUID id, String title) {
    }

    private record ExamRow(
            UUID id,
            UUID projectId,
            String title,
            LocalDate examDate,
            int reviewOnlyDays,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    private record ExtraQuota(
            int extraTotal,
            int atRiskTotal,
            Integer remainingToday,
            Integer dailyCap
    ) {
    }
}
