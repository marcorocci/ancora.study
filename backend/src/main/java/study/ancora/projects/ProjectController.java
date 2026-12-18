package study.ancora.projects;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.account.GuestGuard;
import study.ancora.ai.StudioDtos;
import study.ancora.annotations.AnnotationService;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/projects")
@Tag(
        name = "Study Projects",
        description = "Progetti di studio multi-sorgente con lettore condiviso, Quaderno unificato, Studio AI incrociato ed export Markdown (ADR 0003, F-110..F-115, NF-46)"
)
public class ProjectController {

    private static final MediaType TEXT_MARKDOWN_UTF8 =
            new MediaType("text", "markdown", StandardCharsets.UTF_8);

    private final ProjectService projectService;
    private final GuestGuard guestGuard;

    public ProjectController(ProjectService projectService, GuestGuard guestGuard) {
        this.projectService = projectService;
        this.guestGuard = guestGuard;
    }

    @GetMapping
    @Operation(summary = "Elenco dei progetti di studio dell'utente con le sorgenti collegate (F-110)")
    public List<ProjectDtos.ProjectResponse> listProjects() {
        return projectService.listProjects(CurrentUser.requireUserId());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Crea un nuovo progetto di studio multi-sorgente (F-110)")
    public ProjectDtos.ProjectResponse createProject(
            @Valid @RequestBody ProjectDtos.CreateProjectRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return projectService.createProject(userId, body);
    }

    @GetMapping("/{projectId}")
    @Operation(summary = "Dettaglio del progetto di studio e delle sue sorgenti ordinate (F-110, F-111)")
    public ProjectDtos.ProjectResponse getProject(@PathVariable UUID projectId) {
        return projectService.getProject(CurrentUser.requireUserId(), projectId);
    }

    @PatchMapping("/{projectId}")
    @Operation(summary = "Aggiorna titolo, descrizione, colore o ultima sorgente attiva del progetto (F-110, F-111)")
    public ProjectDtos.ProjectResponse patchProject(
            @PathVariable UUID projectId,
            @Valid @RequestBody ProjectDtos.PatchProjectRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return projectService.patchProject(userId, projectId, body);
    }

    @DeleteMapping("/{projectId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina un progetto; opzionalmente rimuove i soli video YouTube raggruppati privi di dati di studio (F-110, F-182)")
    public void deleteProject(
            @PathVariable UUID projectId,
            @RequestParam(name = "deleteGroupedVideosWithoutStudyData", defaultValue = "false")
            boolean deleteGroupedVideosWithoutStudyData
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        projectService.deleteProject(userId, projectId, deleteGroupedVideosWithoutStudyData);
    }

    @PutMapping("/{projectId}/sources")
    @Operation(summary = "Imposta l'elenco ordinato delle sorgenti associate al progetto (F-110)")
    public ProjectDtos.ProjectResponse replaceSources(
            @PathVariable UUID projectId,
            @Valid @RequestBody ProjectDtos.UpdateProjectSourcesRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return projectService.replaceProjectSources(userId, projectId, body);
    }

    @PatchMapping("/{projectId}/sources/{documentId}")
    @Operation(summary = "Attiva/disattiva la spunta AI su una sorgente o la segna come attiva al centro (F-111, F-114)")
    public ProjectDtos.ProjectResponse patchSource(
            @PathVariable UUID projectId,
            @PathVariable UUID documentId,
            @Valid @RequestBody ProjectDtos.PatchProjectSourceRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return projectService.patchProjectSource(userId, projectId, documentId, body);
    }

    @PatchMapping("/{projectId}/sources/ai-enabled")
    @Operation(summary = "Aggiorna in blocco la spunta AI delle sorgenti del progetto (tutte, sottoinsieme o selezione esclusiva) (F-111, F-114, ADR 0012)")
    public ProjectDtos.ProjectResponse batchPatchSourcesAi(
            @PathVariable UUID projectId,
            @Valid @RequestBody ProjectDtos.BatchPatchProjectSourcesAiRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return projectService.batchPatchProjectSourcesAi(userId, projectId, body);
    }

    @GetMapping("/{projectId}/notebook")
    @Operation(summary = "Quaderno unificato del progetto: sottolineature, carte FSRS e note di tutte le sorgenti (F-113)")
    public ProjectDtos.ProjectNotebookResponse getNotebook(@PathVariable UUID projectId) {
        return projectService.getProjectNotebook(CurrentUser.requireUserId(), projectId);
    }

    @PostMapping("/{projectId}/notes")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Crea una nota generale di sintesi sul progetto (F-113)")
    public ProjectDtos.ProjectNoteDto createProjectNote(
            @PathVariable UUID projectId,
            @Valid @RequestBody ProjectDtos.CreateProjectNoteRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return projectService.createProjectNote(userId, projectId, body);
    }

    @GetMapping("/{projectId}/export.md")
    @Operation(summary = "Esporta in un unico file Markdown gli appunti e le sottolineature di tutte le sorgenti del progetto (F-113)")
    public ResponseEntity<byte[]> exportProjectMarkdown(@PathVariable UUID projectId) {
        AnnotationService.MarkdownExportFile exported =
                projectService.exportProjectMarkdown(CurrentUser.requireUserId(), projectId);
        ContentDisposition disposition = ContentDisposition.attachment()
                .filename(exported.filename(), StandardCharsets.UTF_8)
                .build();
        return ResponseEntity.ok()
                .contentType(TEXT_MARKDOWN_UTF8)
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .cacheControl(CacheControl.noStore())
                .body(exported.content().getBytes(StandardCharsets.UTF_8));
    }

    @GetMapping("/{projectId}/studio/artifacts")
    @Operation(summary = "Elenco degli artefatti Studio AI salvati sul progetto (F-115)")
    public List<StudioDtos.StudioArtifactResponse> listStudioArtifacts(@PathVariable UUID projectId) {
        return projectService.listProjectStudioArtifacts(CurrentUser.requireUserId(), projectId);
    }

    @PostMapping("/{projectId}/studio/generate")
    @Operation(summary = "Genera riassunto, mappa concettuale, mazzo flashcard, mini-quiz o Verifica Feynman sulle sorgenti [✓] del progetto entro NF-46 (F-115, F-170..F-174)")
    public StudioDtos.StudioGenerateResponse generateStudio(
            @PathVariable UUID projectId,
            @Valid @RequestBody StudioDtos.ProjectStudioGenerateRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return projectService.generateProjectStudio(userId, projectId, body);
    }

    @DeleteMapping("/{projectId}/studio/artifacts/{artifactId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina un artefatto Studio AI del progetto (F-115)")
    public void deleteStudioArtifact(
            @PathVariable UUID projectId,
            @PathVariable UUID artifactId
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        projectService.deleteProjectStudioArtifact(userId, projectId, artifactId);
    }
}
