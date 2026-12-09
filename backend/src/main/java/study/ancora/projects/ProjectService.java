package study.ancora.projects;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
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
import software.amazon.awssdk.services.s3.model.Delete;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.ObjectIdentifier;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.ai.StudioAiService;
import study.ancora.ai.StudioDtos;
import study.ancora.annotations.AnnotationService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.pipeline.LanguageAndSearchConfigResolver;
import study.ancora.storage.StorageProperties;
import study.ancora.study.CardService;
import study.ancora.study.StudyDtos;

/**
 * Gestione dei Progetti di Studio Multi-Sorgente, Quaderno unificato, Studio AI di progetto
 * ed esportazione Markdown / GDPR (ADR 0003, F-110..F-115, F-05, NF-12, NF-46).
 */
@Service
public class ProjectService {

    private static final Logger log = LoggerFactory.getLogger(ProjectService.class);
    private static final Set<String> VALID_COLORS = Set.of("ink", "amber", "green", "blue", "pink");
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };
    private static final DateTimeFormatter MD_DATE_FMT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm 'UTC'").withZone(ZoneOffset.UTC);

    private record ProjectRow(
            UUID id,
            String title,
            String description,
            String color,
            UUID lastActiveDocumentId,
            String youtubePlaylistId,
            Instant createdAt,
            Instant updatedAt
    ) {
    }

    private record ExistingSourceState(boolean aiEnabled, boolean groupedInProject, Instant addedAt) {
    }

    private record DeletableGroupedVideo(UUID id, String coverKey) {
    }

    private final JdbcTemplate jdbcTemplate;
    private final DocumentRepository documentRepository;
    private final UserRepository userRepository;
    private final CardService cardService;
    private final StudioAiService studioAiService;
    private final ProjectRetrievalService retrievalService;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final TransactionTemplate transactionTemplate;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public ProjectService(
            JdbcTemplate jdbcTemplate,
            DocumentRepository documentRepository,
            UserRepository userRepository,
            CardService cardService,
            StudioAiService studioAiService,
            ProjectRetrievalService retrievalService,
            S3Client s3Client,
            StorageProperties storageProperties,
            PlatformTransactionManager transactionManager,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.documentRepository = documentRepository;
        this.userRepository = userRepository;
        this.cardService = cardService;
        this.studioAiService = studioAiService;
        this.retrievalService = retrievalService;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<ProjectDtos.ProjectResponse> listProjects(UUID userId) {
        List<ProjectRow> rows = jdbcTemplate.query(
                """
                SELECT id, title, description, color, last_active_document_id, youtube_playlist_id, created_at, updated_at
                FROM study_projects
                WHERE user_id = ?
                ORDER BY updated_at DESC, created_at DESC, id ASC
                """,
                this::mapProjectRow,
                userId
        );
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<UUID, List<ProjectDtos.ProjectSourceDto>> sourcesByProject = loadSourcesForUserProjects(userId, null);
        return rows.stream()
                .map(r -> toProjectResponse(r, sourcesByProject.getOrDefault(r.id(), List.of())))
                .toList();
    }

    @Transactional(readOnly = true)
    public ProjectDtos.ProjectResponse getProject(UUID userId, UUID projectId) {
        ProjectRow row = requireOwnedProjectRow(userId, projectId);
        List<ProjectDtos.ProjectSourceDto> sources =
                loadSourcesForUserProjects(userId, projectId).getOrDefault(projectId, List.of());
        return toProjectResponse(row, sources);
    }

    @Transactional
    public ProjectDtos.ProjectResponse createProject(UUID userId, ProjectDtos.CreateProjectRequest request) {
        String title = requireValidTitle(request.title());
        String description = normalizeOptionalText(request.description());
        String color = normalizeColor(request.color());
        List<UUID> orderedDocIds = deduplicateAndValidateOwnedDocuments(userId, request.documentIds());

        UUID projectId = UUID.randomUUID();
        UUID activeDocId = orderedDocIds.isEmpty() ? null : orderedDocIds.getFirst();
        Instant now = Instant.now(clock);
        Timestamp ts = Timestamp.from(now);

        jdbcTemplate.update(
                """
                INSERT INTO study_projects (
                    id, user_id, title, description, color, last_active_document_id, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                projectId,
                userId,
                title,
                description,
                color,
                activeDocId,
                ts,
                ts
        );

        for (int pos = 0; pos < orderedDocIds.size(); pos++) {
            jdbcTemplate.update(
                    """
                    INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, added_at)
                    VALUES (?, ?, ?, TRUE, ?)
                    """,
                    projectId,
                    orderedDocIds.get(pos),
                    pos,
                    ts
            );
        }

        log.info("Created study project userId={} projectId={} sources={}", userId, projectId, orderedDocIds.size());
        return getProject(userId, projectId);
    }

    @Transactional
    public ProjectDtos.ProjectResponse patchProject(
            UUID userId,
            UUID projectId,
            ProjectDtos.PatchProjectRequest request
    ) {
        ProjectRow existing = requireOwnedProjectRow(userId, projectId);

        String nextTitle = (request.title() != null && !request.title().isBlank())
                ? requireValidTitle(request.title())
                : existing.title();

        String nextDesc = existing.description();
        if (Boolean.TRUE.equals(request.clearDescription())) {
            nextDesc = null;
        } else if (request.description() != null) {
            nextDesc = normalizeOptionalText(request.description());
        }

        String nextColor = (request.color() != null && !request.color().isBlank())
                ? normalizeColor(request.color())
                : existing.color();

        UUID nextActiveDoc = existing.lastActiveDocumentId();
        if (request.lastActiveDocumentId() != null) {
            ensureDocumentLinkedToProject(projectId, request.lastActiveDocumentId());
            nextActiveDoc = request.lastActiveDocumentId();
        }

        Timestamp nowTs = Timestamp.from(Instant.now(clock));
        jdbcTemplate.update(
                """
                UPDATE study_projects
                SET title = ?, description = ?, color = ?, last_active_document_id = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                nextTitle,
                nextDesc,
                nextColor,
                nextActiveDoc,
                nowTs,
                projectId,
                userId
        );

        return getProject(userId, projectId);
    }

    public void deleteProject(UUID userId, UUID projectId) {
        deleteProject(userId, projectId, false);
    }

    /**
     * Elimina il progetto; quando {@code deleteGroupedVideosWithoutStudyData} è true, rimuove nella stessa
     * transazione DB (e poi da Garage S3 dopo il commit) i soli video YouTube raggruppati nel progetto che
     * non appartengono ad altri progetti, non sono oscurati (F-93) e non possiedono sottolineature, note,
     * carte FSRS attive né artefatti Studio singoli (F-110, F-182).
     */
    public void deleteProject(UUID userId, UUID projectId, boolean deleteGroupedVideosWithoutStudyData) {
        List<String> coverKeysToPurge = transactionTemplate.execute(status -> {
            List<UUID> owned = jdbcTemplate.queryForList(
                    "SELECT id FROM study_projects WHERE id = ? AND user_id = ? FOR UPDATE",
                    UUID.class,
                    projectId,
                    userId
            );
            if (owned.isEmpty()) {
                throw projectNotFound();
            }

            List<DeletableGroupedVideo> candidates = List.of();
            if (deleteGroupedVideosWithoutStudyData) {
                // Selezione e lock PRIMA di DELETE FROM study_projects (ON DELETE CASCADE su study_project_sources)
                candidates = jdbcTemplate.query(
                        """
                        SELECT d.id, d.cover_key
                        FROM documents d
                        JOIN study_project_sources sps ON sps.document_id = d.id AND sps.project_id = ?
                        WHERE d.user_id = ?
                          AND sps.grouped_in_project = TRUE
                          AND d.render_kind = 'media'
                          AND d.media_source = 'youtube'
                          AND d.hidden_at IS NULL
                          AND NOT EXISTS (
                              SELECT 1 FROM study_project_sources other
                              WHERE other.document_id = d.id AND other.project_id <> ?
                          )
                          AND NOT EXISTS (
                              SELECT 1 FROM highlights h
                              WHERE h.document_id = d.id AND h.deleted_at IS NULL
                          )
                          AND NOT EXISTS (
                              SELECT 1 FROM notes n
                              WHERE n.document_id = d.id AND n.deleted_at IS NULL
                          )
                          AND NOT EXISTS (
                              SELECT 1 FROM cards c
                              WHERE c.document_id = d.id AND c.deleted_at IS NULL
                          )
                          AND NOT EXISTS (
                              SELECT 1 FROM study_artifacts sa
                              WHERE sa.document_id = d.id AND sa.project_id IS NULL
                          )
                        FOR UPDATE OF d
                        """,
                        (rs, rowNum) -> new DeletableGroupedVideo(
                                rs.getObject("id", UUID.class),
                                rs.getString("cover_key")
                        ),
                        projectId,
                        userId,
                        projectId
                );
            }

            int deleted = jdbcTemplate.update(
                    "DELETE FROM study_projects WHERE id = ? AND user_id = ?",
                    projectId,
                    userId
            );
            if (deleted == 0) {
                throw projectNotFound();
            }

            List<String> coverKeys = new ArrayList<>();
            if (!candidates.isEmpty()) {
                List<UUID> docIds = candidates.stream().map(DeletableGroupedVideo::id).toList();
                String placeholders = String.join(",", Collections.nCopies(docIds.size(), "?"));
                List<Object> args = new ArrayList<>(docIds.size() + 1);
                args.add(userId);
                args.addAll(docIds);
                jdbcTemplate.update(
                        "DELETE FROM documents WHERE user_id = ? AND id IN (" + placeholders + ")",
                        args.toArray()
                );
                for (DeletableGroupedVideo c : candidates) {
                    if (c.coverKey() != null && !c.coverKey().isBlank()) {
                        coverKeys.add(c.coverKey());
                    }
                }
            }

            log.info("Deleted study project userId={} projectId={} purgedGroupedVideos={}",
                    userId, projectId, candidates.size());
            return coverKeys;
        });

        if (coverKeysToPurge != null && !coverKeysToPurge.isEmpty()) {
            deleteS3KeysInBatches(coverKeysToPurge, projectId);
        }
    }

    private void deleteS3KeysInBatches(List<String> keys, UUID projectId) {
        for (int start = 0; start < keys.size(); start += 1000) {
            List<ObjectIdentifier> batch = keys.subList(start, Math.min(start + 1000, keys.size())).stream()
                    .map(k -> ObjectIdentifier.builder().key(k).build())
                    .toList();
            try {
                s3Client.deleteObjects(DeleteObjectsRequest.builder()
                        .bucket(storageProperties.bucket())
                        .delete(Delete.builder().objects(batch).quiet(true).build())
                        .build());
            } catch (Exception ex) {
                log.warn("S3 cover cleanup warning on project delete projectId={} count={} reason={}",
                        projectId, batch.size(), ex.getClass().getSimpleName());
            }
        }
    }

    @Transactional
    public ProjectDtos.ProjectResponse replaceProjectSources(
            UUID userId,
            UUID projectId,
            ProjectDtos.UpdateProjectSourcesRequest request
    ) {
        ProjectRow existing = requireOwnedProjectRow(userId, projectId);
        List<UUID> orderedDocIds = deduplicateAndValidateOwnedDocuments(userId, request.documentIds());

        Map<UUID, ExistingSourceState> prevStates = new HashMap<>();
        jdbcTemplate.query(
                "SELECT document_id, ai_enabled, grouped_in_project, added_at FROM study_project_sources WHERE project_id = ?",
                rs -> {
                    prevStates.put(
                            rs.getObject("document_id", UUID.class),
                            new ExistingSourceState(
                                    rs.getBoolean("ai_enabled"),
                                    rs.getBoolean("grouped_in_project"),
                                    rs.getTimestamp("added_at").toInstant()
                            )
                    );
                },
                projectId
        );

        jdbcTemplate.update("DELETE FROM study_project_sources WHERE project_id = ?", projectId);

        Instant now = Instant.now(clock);
        for (int pos = 0; pos < orderedDocIds.size(); pos++) {
            UUID docId = orderedDocIds.get(pos);
            ExistingSourceState prev = prevStates.get(docId);
            boolean aiEnabled = prev == null || prev.aiEnabled();
            boolean groupedInProject = prev != null && prev.groupedInProject();
            Instant addedAt = prev != null ? prev.addedAt() : now;
            jdbcTemplate.update(
                    """
                    INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, grouped_in_project, added_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    projectId,
                    docId,
                    pos,
                    aiEnabled,
                    groupedInProject,
                    Timestamp.from(addedAt)
            );
        }

        UUID nextActive = existing.lastActiveDocumentId();
        if (nextActive == null || !orderedDocIds.contains(nextActive)) {
            nextActive = orderedDocIds.isEmpty() ? null : orderedDocIds.getFirst();
        }

        jdbcTemplate.update(
                "UPDATE study_projects SET last_active_document_id = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                nextActive,
                Timestamp.from(now),
                projectId,
                userId
        );

        return getProject(userId, projectId);
    }

    @Transactional
    public ProjectDtos.ProjectResponse patchProjectSource(
            UUID userId,
            UUID projectId,
            UUID documentId,
            ProjectDtos.PatchProjectSourceRequest request
    ) {
        requireOwnedProjectRow(userId, projectId);
        ensureDocumentLinkedToProject(projectId, documentId);

        Instant now = Instant.now(clock);
        if (request.aiEnabled() != null) {
            jdbcTemplate.update(
                    "UPDATE study_project_sources SET ai_enabled = ? WHERE project_id = ? AND document_id = ?",
                    request.aiEnabled(),
                    projectId,
                    documentId
            );
        }
        if (Boolean.TRUE.equals(request.markActive())) {
            jdbcTemplate.update(
                    "UPDATE study_projects SET last_active_document_id = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                    documentId,
                    Timestamp.from(now),
                    projectId,
                    userId
            );
        } else {
            jdbcTemplate.update(
                    "UPDATE study_projects SET updated_at = ? WHERE id = ? AND user_id = ?",
                    Timestamp.from(now),
                    projectId,
                    userId
            );
        }
        return getProject(userId, projectId);
    }

    @Transactional
    public ProjectDtos.ProjectResponse batchPatchProjectSourcesAi(
            UUID userId,
            UUID projectId,
            ProjectDtos.BatchPatchProjectSourcesAiRequest request
    ) {
        List<UUID> locked = jdbcTemplate.queryForList(
                "SELECT id FROM study_projects WHERE id = ? AND user_id = ? FOR UPDATE",
                UUID.class,
                projectId,
                userId
        );
        if (locked.isEmpty()) {
            throw projectNotFound();
        }

        boolean aiEnabled = Boolean.TRUE.equals(request.aiEnabled());
        boolean isExclusive = Boolean.TRUE.equals(request.exclusive());
        List<UUID> rawIds = request.documentIds();
        if (rawIds != null && rawIds.stream().anyMatch(Objects::isNull)) {
            throw invalidProjectSources("Gli identificativi delle sorgenti non possono essere nulli.");
        }
        if (isExclusive && (!aiEnabled || rawIds == null || rawIds.isEmpty())) {
            throw invalidProjectSources("La selezione esclusiva richiede aiEnabled=true e almeno una sorgente.");
        }

        List<UUID> dedupedIds = rawIds == null ? null : new ArrayList<>(new LinkedHashSet<>(rawIds));
        if (dedupedIds != null && !dedupedIds.isEmpty()) {
            String placeholders = String.join(",", Collections.nCopies(dedupedIds.size(), "?"));
            List<Object> verifyArgs = new ArrayList<>(dedupedIds.size() + 2);
            verifyArgs.add(userId);
            verifyArgs.add(projectId);
            verifyArgs.addAll(dedupedIds);
            Long visibleMatches = jdbcTemplate.queryForObject(
                    """
                    SELECT COUNT(*)
                    FROM study_project_sources sps
                    JOIN documents d ON d.id = sps.document_id AND d.user_id = ? AND d.hidden_at IS NULL
                    WHERE sps.project_id = ? AND sps.document_id IN (""" + placeholders + ")",
                    Long.class,
                    verifyArgs.toArray()
            );
            if (visibleMatches == null || visibleMatches != dedupedIds.size()) {
                throw new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "project-source-not-found",
                        "Sorgente non collegata al progetto",
                        "Una o più sorgenti indicate non fanno parte di questo progetto."
                );
            }

            if (isExclusive) {
                List<Object> updateArgs = new ArrayList<>(dedupedIds.size() + 1);
                updateArgs.addAll(dedupedIds);
                updateArgs.add(projectId);
                jdbcTemplate.update(
                        "UPDATE study_project_sources SET ai_enabled = (document_id IN (" + placeholders + ")) WHERE project_id = ?",
                        updateArgs.toArray()
                );
            } else {
                List<Object> updateArgs = new ArrayList<>(dedupedIds.size() + 2);
                updateArgs.add(aiEnabled);
                updateArgs.add(projectId);
                updateArgs.addAll(dedupedIds);
                jdbcTemplate.update(
                        "UPDATE study_project_sources SET ai_enabled = ? WHERE project_id = ? AND document_id IN (" + placeholders + ")",
                        updateArgs.toArray()
                );
            }
        } else if (dedupedIds == null) {
            jdbcTemplate.update(
                    "UPDATE study_project_sources SET ai_enabled = ? WHERE project_id = ?",
                    aiEnabled,
                    projectId
            );
        }

        jdbcTemplate.update(
                "UPDATE study_projects SET updated_at = ? WHERE id = ? AND user_id = ?",
                Timestamp.from(Instant.now(clock)),
                projectId,
                userId
        );
        return getProject(userId, projectId);
    }

    private static ApiProblemException invalidProjectSources(String detail) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-project-sources",
                "Sorgenti progetto non valide",
                detail
        );
    }

    @Transactional(readOnly = true)
    public ProjectDtos.ProjectNotebookResponse getProjectNotebook(UUID userId, UUID projectId) {
        requireOwnedProjectRow(userId, projectId);

        List<ProjectDtos.ProjectHighlightDto> highlights = jdbcTemplate.query(
                """
                SELECT h.id, h.document_id, d.title AS document_title, d.render_kind,
                       h.color, h.locator::text AS locator_json, h.quote, h.note,
                       h.created_at, h.updated_at
                FROM highlights h
                JOIN study_project_sources sps ON sps.document_id = h.document_id AND sps.project_id = ?
                JOIN documents d ON d.id = h.document_id AND d.user_id = h.user_id AND d.hidden_at IS NULL
                WHERE h.user_id = ? AND h.deleted_at IS NULL
                ORDER BY sps.position ASC, h.created_at ASC, h.id ASC
                """,
                (rs, rowNum) -> new ProjectDtos.ProjectHighlightDto(
                        rs.getObject("id", UUID.class),
                        rs.getObject("document_id", UUID.class),
                        rs.getString("document_title"),
                        rs.getString("render_kind"),
                        rs.getString("color"),
                        parseJsonMap(rs.getString("locator_json")),
                        rs.getString("quote"),
                        rs.getString("note"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                projectId,
                userId
        );

        List<StudyDtos.CardResponse> cards = cardService.listCards(userId, null, null, projectId);

        List<ProjectDtos.ProjectNoteDto> notes = jdbcTemplate.query(
                """
                SELECT n.id, n.document_id, d.title AS document_title, n.project_id,
                       n.body, n.created_at, n.updated_at
                FROM notes n
                LEFT JOIN documents d ON d.id = n.document_id AND d.user_id = n.user_id
                WHERE n.user_id = ? AND n.deleted_at IS NULL
                  AND (
                      n.project_id = ?
                      OR (
                          n.document_id IS NOT NULL
                          AND d.hidden_at IS NULL
                          AND EXISTS (
                              SELECT 1 FROM study_project_sources sps
                              WHERE sps.project_id = ? AND sps.document_id = n.document_id
                          )
                      )
                  )
                ORDER BY n.created_at DESC, n.id ASC
                """,
                (rs, rowNum) -> new ProjectDtos.ProjectNoteDto(
                        rs.getObject("id", UUID.class),
                        rs.getObject("document_id", UUID.class),
                        rs.getString("document_title"),
                        rs.getObject("project_id", UUID.class),
                        rs.getString("body"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                userId,
                projectId,
                projectId
        );

        return new ProjectDtos.ProjectNotebookResponse(projectId, highlights, cards, notes);
    }

    @Transactional
    public ProjectDtos.ProjectNoteDto createProjectNote(
            UUID userId,
            UUID projectId,
            ProjectDtos.CreateProjectNoteRequest request
    ) {
        ProjectRow project = requireOwnedProjectRow(userId, projectId);
        String trimmed = request.body() == null ? "" : request.body().trim();
        if (trimmed.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-note",
                    "Nota non valida",
                    "Il testo della nota non può essere vuoto."
            );
        }

        UUID noteId = request.id() != null ? request.id() : UUID.randomUUID();
        List<UUID> owners = jdbcTemplate.query(
                "SELECT user_id FROM notes WHERE id = ?",
                (rs, rowNum) -> rs.getObject("user_id", UUID.class),
                noteId
        );
        if (!owners.isEmpty() && !userId.equals(owners.getFirst())) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "note-not-found",
                    "Nota non trovata",
                    "La nota richiesta non appartiene al tuo account."
            );
        }

        UserEntity user = userRepository.findById(userId).orElse(null);
        String searchCfg = LanguageAndSearchConfigResolver.toPostgresSearchConfig(
                user != null ? user.getLocale() : "it"
        );
        Instant now = Instant.now(clock);
        Instant effective = (request.clientUpdatedAt() != null && !request.clientUpdatedAt().isAfter(now.plusSeconds(60)))
                ? request.clientUpdatedAt()
                : now;
        Timestamp ts = Timestamp.from(effective);

        jdbcTemplate.update(
                """
                INSERT INTO notes (
                    id, user_id, document_id, project_id, body, search_config,
                    created_at, updated_at, deleted_at
                )
                VALUES (?, ?, NULL, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT (id) DO UPDATE
                SET body = EXCLUDED.body,
                    updated_at = EXCLUDED.updated_at,
                    deleted_at = NULL
                WHERE notes.user_id = EXCLUDED.user_id
                """,
                noteId,
                userId,
                project.id(),
                trimmed,
                searchCfg,
                ts,
                ts
        );

        jdbcTemplate.update(
                "UPDATE study_projects SET updated_at = ? WHERE id = ? AND user_id = ?",
                Timestamp.from(now),
                project.id(),
                userId
        );

        return new ProjectDtos.ProjectNoteDto(noteId, null, null, project.id(), trimmed, effective, effective);
    }

    @Transactional(readOnly = true)
    public List<StudioDtos.StudioArtifactResponse> listProjectStudioArtifacts(UUID userId, UUID projectId) {
        requireOwnedProjectRow(userId, projectId);
        return studioAiService.listProjectArtifacts(userId, projectId);
    }

    @Transactional
    public void deleteProjectStudioArtifact(UUID userId, UUID projectId, UUID artifactId) {
        requireOwnedProjectRow(userId, projectId);
        studioAiService.deleteProjectArtifact(userId, projectId, artifactId);
    }

    @Transactional
    public StudioDtos.StudioGenerateResponse generateProjectStudio(
            UUID userId,
            UUID projectId,
            StudioDtos.ProjectStudioGenerateRequest request
    ) {
        // 1. Proprietà progetto (404) prima di qualsiasi validazione o indicizzazione chunk (NF-03, B4.2)
        requireOwnedProjectRow(userId, projectId);

        // 2. Validazione payload prima di assembleContext e prima di prenotare crediti Pro (CLAUDE.md:36)
        String normalizedKind = StudioAiService.normalizeStudioKind(request.kind());
        String normalizedScope = ProjectRetrievalService.validateScopeMode(request.scopeMode());
        String rawFocusPrompt = request.options() != null ? request.options().focusPrompt() : null;
        String focusQuery = rawFocusPrompt;
        if ("feynman".equals(normalizedKind)) {
            String cleanExplanation = StudioAiService.validateAndNormalizeFeynmanExplanation(request.options());
            focusQuery = ProjectRetrievalService.buildFeynmanRetrievalQuery(rawFocusPrompt, cleanExplanation);
        }

        ProjectRetrievalService.AssembledProjectContext ctx = retrievalService.assembleContext(
                userId,
                projectId,
                normalizedScope,
                focusQuery
        );

        StudioDtos.StudioGenerateResponse resp = studioAiService.generateForProject(
                userId,
                projectId,
                ctx.projectTitle(),
                ctx.sourceDocumentIds(),
                ctx.primaryLanguage(),
                ctx.assembledText(),
                ctx.exampleCitation(),
                ctx.citationResolver(),
                request
        );

        jdbcTemplate.update(
                "UPDATE study_projects SET updated_at = ? WHERE id = ? AND user_id = ?",
                Timestamp.from(Instant.now(clock)),
                projectId,
                userId
        );
        return resp;
    }

    @Transactional(readOnly = true)
    public AnnotationService.MarkdownExportFile exportProjectMarkdown(UUID userId, UUID projectId) {
        ProjectDtos.ProjectResponse project = getProject(userId, projectId);
        ProjectDtos.ProjectNotebookResponse notebook = getProjectNotebook(userId, projectId);
        String md = renderProjectMarkdown(project, notebook, Instant.now(clock));
        String slug = slugifyFilename(project.title(), project.id());
        return new AnnotationService.MarkdownExportFile("progetto-" + slug + ".md", md);
    }

    @Transactional(readOnly = true)
    public List<ProjectDtos.ProjectExportDto> exportUserProjects(UUID userId) {
        List<ProjectDtos.ProjectResponse> projects = listProjects(userId);
        List<ProjectDtos.ProjectExportDto> out = new ArrayList<>(projects.size());
        for (ProjectDtos.ProjectResponse p : projects) {
            List<ProjectDtos.ProjectNoteDto> projOnlyNotes = jdbcTemplate.query(
                    """
                    SELECT id, body, created_at, updated_at
                    FROM notes
                    WHERE user_id = ? AND project_id = ? AND deleted_at IS NULL
                    ORDER BY created_at DESC
                    """,
                    (rs, rowNum) -> new ProjectDtos.ProjectNoteDto(
                            rs.getObject("id", UUID.class),
                            null,
                            null,
                            p.id(),
                            rs.getString("body"),
                            rs.getTimestamp("created_at").toInstant(),
                            rs.getTimestamp("updated_at").toInstant()
                    ),
                    userId,
                    p.id()
            );
            out.add(new ProjectDtos.ProjectExportDto(
                    p.id(),
                    p.title(),
                    p.description(),
                    p.color(),
                    p.sources().stream().map(ProjectDtos.ProjectSourceDto::documentId).toList(),
                    projOnlyNotes,
                    p.createdAt(),
                    p.updatedAt(),
                    p.youtubePlaylistId(),
                    p.sources().stream()
                            .filter(ProjectDtos.ProjectSourceDto::groupedInProject)
                            .map(ProjectDtos.ProjectSourceDto::documentId)
                            .toList()
            ));
        }
        return out;
    }

    private String renderProjectMarkdown(
            ProjectDtos.ProjectResponse project,
            ProjectDtos.ProjectNotebookResponse notebook,
            Instant exportedAt
    ) {
        StringBuilder sb = new StringBuilder();
        sb.append("# Progetto: ").append(project.title()).append("\n\n");
        if (project.description() != null && !project.description().isBlank()) {
            sb.append("> ").append(project.description()).append("\n\n");
        }
        sb.append("- **Sorgenti collegate:** ").append(project.sourceCount()).append("\n");
        sb.append("- **Flashcard FSRS totali:** ").append(notebook.cards().size()).append("\n");
        sb.append("- **Esportato il:** ").append(MD_DATE_FMT.format(exportedAt)).append("\n\n");

        List<ProjectDtos.ProjectNoteDto> generalNotes = notebook.notes().stream()
                .filter(n -> n.documentId() == null)
                .toList();
        sb.append("## Appunti generali del progetto (").append(generalNotes.size()).append(")\n\n");
        if (generalNotes.isEmpty()) {
            sb.append("_Nessun appunto generale salvato._\n\n");
        } else {
            for (ProjectDtos.ProjectNoteDto note : generalNotes) {
                sb.append("- _").append(MD_DATE_FMT.format(note.createdAt())).append("_ — ")
                        .append(note.body()).append("\n\n");
            }
        }

        for (ProjectDtos.ProjectSourceDto src : project.sources()) {
            sb.append("## Sorgente: ").append(src.title()).append("\n\n");
            List<ProjectDtos.ProjectHighlightDto> srcHighlights = notebook.highlights().stream()
                    .filter(h -> src.documentId().equals(h.documentId()))
                    .toList();
            List<ProjectDtos.ProjectNoteDto> srcNotes = notebook.notes().stream()
                    .filter(n -> src.documentId().equals(n.documentId()))
                    .toList();
            if (srcHighlights.isEmpty() && srcNotes.isEmpty()) {
                sb.append("_Nessuna sottolineatura o nota su questa sorgente._\n\n");
                continue;
            }
            for (ProjectDtos.ProjectHighlightDto hl : srcHighlights) {
                String loc = CardService.describeLocatorLabel(hl.locator());
                sb.append("### ").append(loc.isBlank() ? "Passaggio" : loc)
                        .append(" · ").append(hl.color()).append("\n\n");
                for (String line : hl.quote().split("\\R")) {
                    sb.append("> ").append(line).append("\n");
                }
                sb.append("\n");
                if (hl.note() != null && !hl.note().isBlank()) {
                    sb.append("**Nota:** ").append(hl.note()).append("\n\n");
                }
            }
            for (ProjectDtos.ProjectNoteDto note : srcNotes) {
                sb.append("- **Nota libera** (_").append(MD_DATE_FMT.format(note.createdAt())).append("_): ")
                        .append(note.body()).append("\n\n");
            }
        }
        return sb.toString();
    }

    private Map<UUID, List<ProjectDtos.ProjectSourceDto>> loadSourcesForUserProjects(
            UUID userId,
            UUID singleProjectId
    ) {
        String sql = """
                SELECT sps.project_id, sps.document_id, sps.position, sps.ai_enabled, sps.grouped_in_project, sps.added_at,
                       d.title, d.author, d.language, d.original_format, d.render_kind, d.status,
                       d.page_count, d.duration_ms,
                       d.media_source, d.youtube_video_id, d.transcript_status, d.transcript_source,
                       (d.cover_key IS NOT NULL AND d.cover_key <> '') AS has_cover,
                       rp.progress AS reading_progress
                FROM study_project_sources sps
                JOIN study_projects sp ON sp.id = sps.project_id AND sp.user_id = ?
                JOIN documents d ON d.id = sps.document_id AND d.user_id = ? AND d.hidden_at IS NULL
                LEFT JOIN reading_positions rp ON rp.document_id = d.id AND rp.user_id = ?
                """ + (singleProjectId != null ? " WHERE sps.project_id = ?" : "") + """
                 ORDER BY sps.position ASC, sps.added_at ASC
                """;

        Object[] args = singleProjectId != null
                ? new Object[]{userId, userId, userId, singleProjectId}
                : new Object[]{userId, userId, userId};

        Map<UUID, List<ProjectDtos.ProjectSourceDto>> grouped = new LinkedHashMap<>();
        jdbcTemplate.query(sql, rs -> {
            UUID projId = rs.getObject("project_id", UUID.class);
            int pageCountVal = rs.getInt("page_count");
            Integer pageCount = rs.wasNull() ? null : pageCountVal;
            long durVal = rs.getLong("duration_ms");
            Long durationMs = rs.wasNull() ? null : durVal;
            double progVal = rs.getDouble("reading_progress");
            Double progress = rs.wasNull() ? null : progVal;

            ProjectDtos.ProjectSourceDto dto = new ProjectDtos.ProjectSourceDto(
                    rs.getObject("document_id", UUID.class),
                    rs.getString("title"),
                    rs.getString("author"),
                    rs.getString("language"),
                    rs.getString("original_format"),
                    rs.getString("render_kind"),
                    rs.getString("status"),
                    pageCount,
                    durationMs,
                    rs.getBoolean("has_cover"),
                    rs.getInt("position"),
                    rs.getBoolean("ai_enabled"),
                    progress,
                    rs.getTimestamp("added_at").toInstant(),
                    rs.getString("media_source"),
                    rs.getString("youtube_video_id"),
                    rs.getString("transcript_status"),
                    rs.getString("transcript_source"),
                    rs.getBoolean("grouped_in_project")
            );
            grouped.computeIfAbsent(projId, k -> new ArrayList<>()).add(dto);
        }, args);
        return grouped;
    }

    private ProjectDtos.ProjectResponse toProjectResponse(
            ProjectRow row,
            List<ProjectDtos.ProjectSourceDto> sources
    ) {
        int aiCount = (int) sources.stream().filter(ProjectDtos.ProjectSourceDto::aiEnabled).count();
        int groupedCount = (int) sources.stream().filter(ProjectDtos.ProjectSourceDto::groupedInProject).count();
        UUID effectiveActive = row.lastActiveDocumentId();
        boolean activePresent = effectiveActive != null
                && sources.stream().anyMatch(s -> effectiveActive.equals(s.documentId()));
        UUID resolvedActive = activePresent
                ? effectiveActive
                : (sources.isEmpty() ? null : sources.getFirst().documentId());

        return new ProjectDtos.ProjectResponse(
                row.id(),
                row.title(),
                row.description(),
                row.color(),
                resolvedActive,
                sources.size(),
                aiCount,
                sources,
                row.createdAt(),
                row.updatedAt(),
                row.youtubePlaylistId(),
                groupedCount
        );
    }

    private ProjectRow requireOwnedProjectRow(UUID userId, UUID projectId) {
        List<ProjectRow> rows = jdbcTemplate.query(
                """
                SELECT id, title, description, color, last_active_document_id, youtube_playlist_id, created_at, updated_at
                FROM study_projects
                WHERE id = ? AND user_id = ?
                """,
                this::mapProjectRow,
                projectId,
                userId
        );
        if (rows.isEmpty()) {
            throw projectNotFound();
        }
        return rows.getFirst();
    }

    private ProjectRow mapProjectRow(ResultSet rs, int rowNum) throws SQLException {
        return new ProjectRow(
                rs.getObject("id", UUID.class),
                rs.getString("title"),
                rs.getString("description"),
                rs.getString("color"),
                rs.getObject("last_active_document_id", UUID.class),
                rs.getString("youtube_playlist_id"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant()
        );
    }

    private List<UUID> deduplicateAndValidateOwnedDocuments(UUID userId, List<UUID> rawIds) {
        if (rawIds == null || rawIds.isEmpty()) {
            return List.of();
        }
        Set<UUID> unique = new LinkedHashSet<>();
        for (UUID id : rawIds) {
            if (id == null) {
                continue;
            }
            DocumentEntity doc = documentRepository.findByIdAndUserId(id, userId)
                    .orElseThrow(() -> new ApiProblemException(
                            HttpStatus.NOT_FOUND,
                            "document-not-found",
                            "Contenuto non trovato",
                            "Uno dei contenuti selezionati non esiste nella tua libreria."
                    ));
            if (doc.getHiddenAt() != null) {
                throw new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Contenuto non disponibile",
                        "Uno dei contenuti selezionati non è disponibile."
                );
            }
            unique.add(id);
        }
        return new ArrayList<>(unique);
    }

    private void ensureDocumentLinkedToProject(UUID projectId, UUID documentId) {
        Long cnt = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM study_project_sources WHERE project_id = ? AND document_id = ?",
                Long.class,
                projectId,
                documentId
        );
        if (cnt == null || cnt == 0L) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "project-source-not-found",
                    "Sorgente non collegata al progetto",
                    "Il contenuto indicato non fa parte di questo progetto."
            );
        }
    }

    private static String requireValidTitle(String raw) {
        String trimmed = raw == null ? "" : raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > 200) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-project-title",
                    "Titolo progetto non valido",
                    "Inserisci un titolo compreso tra 1 e 200 caratteri."
            );
        }
        return trimmed;
    }

    private static String normalizeOptionalText(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String normalizeColor(String raw) {
        if (raw == null || raw.isBlank()) {
            return "ink";
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        if (!VALID_COLORS.contains(norm)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-project-color",
                    "Colore non valido",
                    "Scegli un colore valido: ink, amber, green, blue oppure pink."
            );
        }
        return norm;
    }

    private static String slugifyFilename(String title, UUID fallbackId) {
        String normalized = title == null ? "" : title.toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9àèéìòù]+", "-")
                .replaceAll("^-+|-+$", "");
        if (normalized.isEmpty()) {
            return fallbackId.toString().substring(0, 8);
        }
        return normalized.length() > 60 ? normalized.substring(0, 60) : normalized;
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

    private static ApiProblemException projectNotFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "project-not-found",
                "Progetto non trovato",
                "Il progetto richiesto non esiste nel tuo account."
        );
    }
}
