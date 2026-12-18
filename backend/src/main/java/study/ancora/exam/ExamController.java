package study.ancora.exam;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.account.GuestGuard;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1")
@Tag(
        name = "Exam Mode",
        description = "Modalità Esame sui Progetti di Studio (Pro / Pass Sessione): configurazione esame, piano giornaliero, padronanza prevista FSRS, coda ripasso anticipato e persistenza indice (Fase 16, ADR 0007, F-160..F-165)"
)
public class ExamController {

    private final ExamService examService;
    private final DocumentTocService documentTocService;
    private final GuestGuard guestGuard;

    public ExamController(
            ExamService examService,
            DocumentTocService documentTocService,
            GuestGuard guestGuard
    ) {
        this.examService = examService;
        this.documentTocService = documentTocService;
        this.guestGuard = guestGuard;
    }

    @GetMapping("/exams")
    @Operation(summary = "Elenco degli esami configurati dall'utente (F-160, F-165)")
    public List<ExamDtos.ExamConfigResponse> listExams() {
        return examService.listExams(CurrentUser.requireUserId());
    }

    @GetMapping("/projects/{projectId}/exam")
    @Operation(summary = "Configurazione dell'esame associato al progetto, sempre leggibile anche dopo downgrade (F-160, F-165)")
    public ExamDtos.ExamConfigResponse getProjectExam(@PathVariable UUID projectId) {
        return examService.getExam(CurrentUser.requireUserId(), projectId);
    }

    @PutMapping("/projects/{projectId}/exam")
    @Operation(summary = "Crea o aggiorna in modo idempotente l'esame su un progetto (richiede Piano Pro o Pass Sessione, F-160, F-165)")
    public ExamDtos.ExamConfigResponse upsertProjectExam(
            @PathVariable UUID projectId,
            @RequestBody(required = false) ExamDtos.UpsertExamRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return examService.upsertExam(userId, projectId, body);
    }

    @DeleteMapping("/projects/{projectId}/exam")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina la configurazione dell'esame su un progetto, sempre permesso anche dopo downgrade (F-160, F-165)")
    public void deleteProjectExam(@PathVariable UUID projectId) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        examService.deleteExam(userId, projectId);
    }

    @GetMapping("/projects/{projectId}/exam/overview")
    @Operation(summary = "Panoramica d'esame (Pro): conto alla rovescia, piano giornaliero per sorgente e padronanza prevista FSRS per sorgente e capitolo (F-161..F-163, F-165)")
    public ExamDtos.ExamOverviewResponse getExamOverview(@PathVariable UUID projectId) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return examService.getOverview(userId, projectId);
    }

    @GetMapping("/projects/{projectId}/exam/queue")
    @Operation(summary = "Coda di ripasso verso l'esame (Pro): carte scadute alternate più carte a rischio prima dell'esame con tetto giornaliero (F-164, F-165)")
    public ExamDtos.ExamQueueResponse getExamQueue(
            @PathVariable UUID projectId,
            @RequestParam(name = "limit", required = false) Integer limit
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return examService.getExamQueue(userId, projectId, limit);
    }

    @PutMapping("/documents/{documentId}/toc")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Salva in modo idempotente l'indice di primo livello di un PDF o ebook estratto dal lettore (F-163)")
    public void saveDocumentToc(
            @PathVariable UUID documentId,
            @RequestBody(required = false) ExamDtos.SaveDocumentTocRequest body
    ) {
        documentTocService.saveToc(CurrentUser.requireUserId(), documentId, body);
    }
}
