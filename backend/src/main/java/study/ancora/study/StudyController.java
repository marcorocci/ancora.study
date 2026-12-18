package study.ancora.study;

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
        name = "Study & Spaced Repetition",
        description = "Flashcard domanda/risposta e cloze, sessione di ripasso FSRS, statistiche 30 giorni e promemoria Web Push / email (F-50..F-57)"
)
public class StudyController {

    private final CardService cardService;
    private final ReviewService reviewService;
    private final PushAndReminderService pushAndReminderService;
    private final AnkiExportService ankiExportService;
    private final GuestGuard guestGuard;

    public StudyController(
            CardService cardService,
            ReviewService reviewService,
            PushAndReminderService pushAndReminderService,
            AnkiExportService ankiExportService,
            GuestGuard guestGuard
    ) {
        this.cardService = cardService;
        this.reviewService = reviewService;
        this.pushAndReminderService = pushAndReminderService;
        this.ankiExportService = ankiExportService;
        this.guestGuard = guestGuard;
    }

    // --- Flashcard (F-50, F-51, F-46) ---

    @GetMapping("/cards")
    @Operation(summary = "Elenco delle flashcard dell'utente, filtrabile per libro, tag o progetto (F-50, F-53, F-116)")
    public List<StudyDtos.CardResponse> listCards(
            @RequestParam(name = "document", required = false) UUID documentId,
            @RequestParam(name = "tag", required = false) UUID tagId,
            @RequestParam(name = "project", required = false) UUID projectId
    ) {
        return cardService.listCards(CurrentUser.requireUserId(), documentId, tagId, projectId);
    }

    @GetMapping("/cards/export")
    @Operation(summary = "Esporta flashcard verso Anki Desktop / AnkiDroid in formato nativo .apkg o .tsv filtrabile per libro, tag o progetto (F-123, F-124)")
    public ResponseEntity<byte[]> exportCardsForAnki(
            @RequestParam(name = "format", defaultValue = "apkg") String format,
            @RequestParam(name = "document", required = false) UUID documentId,
            @RequestParam(name = "tag", required = false) UUID tagId,
            @RequestParam(name = "project", required = false) UUID projectId
    ) {
        AnkiExportService.AnkiExportFile exported = ankiExportService.exportCards(
                CurrentUser.requireUserId(),
                format,
                documentId,
                tagId,
                projectId
        );
        ContentDisposition disposition = ContentDisposition.attachment()
                .filename(exported.filename(), StandardCharsets.UTF_8)
                .build();
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(exported.contentType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .cacheControl(CacheControl.noStore())
                .body(exported.bytes());
    }

    @PostMapping("/cards")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Crea o aggiorna in modo idempotente una flashcard collegata al passaggio di origine (F-50, F-51, F-46)")
    public StudyDtos.CardResponse createCard(@Valid @RequestBody StudyDtos.CreateCardRequest body) {
        return cardService.createCard(CurrentUser.requireUserId(), body);
    }

    @PatchMapping("/cards/{id}")
    @Operation(summary = "Modifica tipo, fronte, retro o ancora di una flashcard (F-50)")
    public StudyDtos.CardResponse updateCard(
            @PathVariable UUID id,
            @Valid @RequestBody StudyDtos.PatchCardRequest body
    ) {
        return cardService.patchCard(CurrentUser.requireUserId(), id, body);
    }

    @DeleteMapping("/cards/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina logicamente una flashcard (eliminata definitivamente dopo 30 giorni)")
    public void deleteCard(@PathVariable UUID id) {
        cardService.deleteCard(CurrentUser.requireUserId(), id);
    }

    // --- Ripasso giornaliero FSRS e statistiche (F-52, F-53, F-55) ---

    @GetMapping("/review/queue")
    @Operation(summary = "Coda delle carte in scadenza, alternate tra libri se si filtra per tag o progetto (F-52, F-53, F-116)")
    public StudyDtos.ReviewQueueResponse getReviewQueue(
            @RequestParam(name = "document", required = false) UUID documentId,
            @RequestParam(name = "tag", required = false) UUID tagId,
            @RequestParam(name = "project", required = false) UUID projectId,
            @RequestParam(name = "limit", required = false) Integer limit
    ) {
        return reviewService.getReviewQueue(CurrentUser.requireUserId(), documentId, tagId, projectId, limit);
    }

    @PostMapping("/review/{cardId}")
    @Operation(summary = "Registra la risposta 1-4 su una carta con java-fsrs e restituisce il nuovo stato (F-52)")
    public StudyDtos.SubmitReviewResponse submitReview(
            @PathVariable UUID cardId,
            @Valid @RequestBody StudyDtos.SubmitReviewRequest body
    ) {
        return reviewService.submitReview(CurrentUser.requireUserId(), cardId, body);
    }

    @GetMapping("/review/stats")
    @Operation(summary = "Riepilogo carte in scadenza oggi, per contenuto e storico degli ultimi 30 giorni (F-55, F-116)")
    public StudyDtos.ReviewStatsResponse getReviewStats(
            @RequestParam(name = "tag", required = false) UUID tagId,
            @RequestParam(name = "project", required = false) UUID projectId
    ) {
        return reviewService.getReviewStats(CurrentUser.requireUserId(), tagId, projectId);
    }

    // --- Notifiche Web Push VAPID e disattivazione email in un tocco (F-56, F-57) ---

    @GetMapping("/push/vapid-public-key")
    @Operation(summary = "Restituisce la chiave pubblica VAPID P-256 per sottoscrivere le notifiche Web Push (F-56)")
    public StudyDtos.VapidPublicKeyResponse getVapidPublicKey() {
        CurrentUser.requireUserId();
        return pushAndReminderService.getVapidPublicKey();
    }

    @PostMapping("/push/subscriptions")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Registra un dispositivo per i promemoria Web Push VAPID (F-56)")
    public StudyDtos.PushSubscriptionResponse registerPushSubscription(
            @Valid @RequestBody StudyDtos.CreatePushSubscriptionRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return pushAndReminderService.registerSubscription(userId, body);
    }

    @DeleteMapping("/push/subscriptions/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Rimuove un dispositivo registrato per le notifiche Web Push (F-56)")
    public void deletePushSubscription(@PathVariable UUID id) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        pushAndReminderService.deleteSubscription(userId, id);
    }

    @GetMapping("/reminders/unsubscribe")
    @Operation(summary = "Disattiva i promemoria via email con un tocco dal link nell'email (F-57)")
    public StudyDtos.UnsubscribeReminderResponse unsubscribeViaGet(
            @RequestParam(name = "token") String token
    ) {
        return pushAndReminderService.unsubscribeEmailReminders(token);
    }

    @PostMapping("/reminders/unsubscribe")
    @Operation(summary = "Disattiva i promemoria via email con un tocco (RFC 8058 / SPA, F-57)")
    public StudyDtos.UnsubscribeReminderResponse unsubscribeViaPost(
            @RequestParam(name = "token", required = false) String queryToken,
            @RequestBody(required = false) StudyDtos.UnsubscribeReminderRequest body
    ) {
        String effectiveToken = (queryToken != null && !queryToken.isBlank())
                ? queryToken
                : (body != null ? body.token() : null);
        return pushAndReminderService.unsubscribeEmailReminders(effectiveToken);
    }
}
