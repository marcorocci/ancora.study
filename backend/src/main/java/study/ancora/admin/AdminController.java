package study.ancora.admin;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/admin")
@Tag(name = "Amministrazione", description = "Utenti, segnalazioni, lavori falliti, rimozioni, metriche beta e audit (F-90..F-94)")
public class AdminController {

    private final AdminService adminService;

    public AdminController(AdminService adminService) {
        this.adminService = adminService;
    }

    @GetMapping("/users")
    @Operation(summary = "Elenco utenti con piano, quote e ultimo accesso (senza contenuti privati, F-90)")
    public AdminDtos.AdminUsersListResponse listUsers(
            @RequestParam(name = "q", required = false) String q,
            @RequestParam(name = "limit", required = false) Integer limit
    ) {
        return adminService.listUsers(CurrentUser.requireUserId(), q, limit);
    }

    @PatchMapping("/users/{id}")
    @Operation(summary = "Sospende o riattiva un account utente e registra l'azione nell'audit log (F-90)")
    public AdminDtos.AdminUserItem patchUser(
            @PathVariable("id") UUID id,
            @Valid @RequestBody AdminDtos.PatchAdminUserRequest request
    ) {
        return adminService.patchUserStatus(CurrentUser.requireUserId(), id, request);
    }

    @PatchMapping("/users/{id}/plan")
    @Operation(summary = "Concede o revoca il Pro manuale admin_comp (scadenza opzionale) con audit obbligatorio (F-90)")
    public AdminDtos.AdminUserItem patchUserPlan(
            @PathVariable("id") UUID id,
            @Valid @RequestBody AdminDtos.PatchAdminUserPlanRequest request
    ) {
        return adminService.patchUserPlan(CurrentUser.requireUserId(), id, request);
    }

    @DeleteMapping("/users/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina definitivamente un account non amministratore, i suoi file su S3 e le sue sessioni con audit obbligatorio (F-90, F-04)")
    public void deleteUser(@PathVariable("id") UUID id) {
        adminService.deleteUser(CurrentUser.requireUserId(), id);
    }

    @GetMapping("/feedback")
    @Operation(summary = "Elenco delle segnalazioni inviate dagli utenti (F-91)")
    public List<AdminDtos.FeedbackResponse> listFeedback(
            @RequestParam(name = "status", required = false) String status
    ) {
        return adminService.listFeedback(CurrentUser.requireUserId(), status);
    }

    @PatchMapping("/feedback/{id}")
    @Operation(summary = "Cambia lo stato di una segnalazione (new, in_progress, closed) con un tocco (F-91)")
    public AdminDtos.FeedbackResponse patchFeedback(
            @PathVariable("id") UUID id,
            @Valid @RequestBody AdminDtos.PatchFeedbackRequest request
    ) {
        return adminService.patchFeedback(CurrentUser.requireUserId(), id, request);
    }

    @GetMapping("/feedback/{id}/screenshot")
    @Operation(summary = "URL firmato a scadenza breve dello screenshot allegato alla segnalazione (F-63, NF-05)")
    public ResponseEntity<?> getFeedbackScreenshot(
            @PathVariable("id") UUID id,
            @RequestParam(name = "redirect", defaultValue = "true") boolean redirect
    ) {
        AdminDtos.SignedScreenshotResponse signed =
                adminService.resolveFeedbackScreenshotUrl(CurrentUser.requireUserId(), id);
        if (redirect) {
            return ResponseEntity.status(HttpStatus.FOUND).location(URI.create(signed.url())).build();
        }
        return ResponseEntity.ok(signed);
    }

    @GetMapping("/jobs")
    @Operation(summary = "Elenco dei lavori falliti (conversioni, trascrizioni, ricodifiche, F-92)")
    public AdminDtos.AdminJobsListResponse listJobs(
            @RequestParam(name = "status", defaultValue = "failed") String status
    ) {
        return adminService.listJobs(CurrentUser.requireUserId(), status);
    }

    @PostMapping("/jobs/{id}/retry")
    @Operation(summary = "Rimette in coda un lavoro fallito azzerando i tentativi (F-92)")
    public AdminDtos.AdminJobItem retryJob(@PathVariable("id") UUID id) {
        return adminService.retryJob(CurrentUser.requireUserId(), id);
    }

    @GetMapping("/takedowns")
    @Operation(summary = "Elenco delle richieste di rimozione e relative date di avanzamento (F-93)")
    public AdminDtos.TakedownsListResponse listTakedowns() {
        return adminService.listTakedowns(CurrentUser.requireUserId());
    }

    @PostMapping("/takedowns")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Registra una richiesta di rimozione oscurando subito il contenuto all'utente (F-93)")
    public AdminDtos.TakedownResponse createTakedown(
            @Valid @RequestBody AdminDtos.CreateTakedownRequest request
    ) {
        return adminService.createTakedown(CurrentUser.requireUserId(), request);
    }

    @PatchMapping("/takedowns/{id}")
    @Operation(summary = "Notifica l'utente o registra la decisione finale (remove/restore) sulla rimozione (F-93)")
    public AdminDtos.TakedownResponse patchTakedown(
            @PathVariable("id") UUID id,
            @Valid @RequestBody AdminDtos.PatchTakedownRequest request
    ) {
        return adminService.updateTakedown(CurrentUser.requireUserId(), id, request);
    }

    @GetMapping("/metrics")
    @Operation(summary = "Metriche aggregate della beta chiusa senza alcun contenuto degli utenti (F-94)")
    public AdminDtos.BetaMetricsResponse getBetaMetrics() {
        return adminService.getBetaMetrics(CurrentUser.requireUserId());
    }

    @GetMapping("/audit")
    @Operation(summary = "Registro di audit immutabile delle azioni eseguite dagli amministratori (F-90)")
    public AdminDtos.AuditLogListResponse listAuditLog(
            @RequestParam(name = "limit", required = false) Integer limit
    ) {
        return adminService.listAuditLog(CurrentUser.requireUserId(), limit);
    }
}
