package study.ancora.annotations;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1")
@Tag(
        name = "Annotations & Sync",
        description = "Sottolineature, note libere, esportazione Markdown, ricerca globale e sincronizzazione offline (F-30..F-35, NF-24, NF-25)"
)
public class AnnotationController {

    private static final MediaType TEXT_MARKDOWN_UTF8 =
            new MediaType("text", "markdown", StandardCharsets.UTF_8);

    private final AnnotationService annotationService;

    public AnnotationController(AnnotationService annotationService) {
        this.annotationService = annotationService;
    }

    // --- Sottolineature (F-30..F-32) ---

    @GetMapping("/documents/{id}/highlights")
    @Operation(summary = "Elenco delle sottolineature di un libro, con filtro colore opzionale (F-32)")
    public List<AnnotationDtos.HighlightResponse> listDocumentHighlights(
            @PathVariable UUID id,
            @RequestParam(name = "color", required = false) String color
    ) {
        return annotationService.listDocumentHighlights(CurrentUser.requireUserId(), id, color);
    }

    @PostMapping("/highlights")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Crea o aggiorna in modo idempotente una sottolineatura ancorata con CFI o TextQuoteSelector (F-30, F-31)")
    public AnnotationDtos.HighlightResponse createHighlight(
            @Valid @RequestBody AnnotationDtos.CreateHighlightRequest body
    ) {
        return annotationService.createHighlight(CurrentUser.requireUserId(), body);
    }

    @PatchMapping("/highlights/{id}")
    @Operation(summary = "Modifica colore, nota o ancora di una sottolineatura (F-30, F-32)")
    public AnnotationDtos.HighlightResponse updateHighlight(
            @PathVariable UUID id,
            @Valid @RequestBody AnnotationDtos.PatchHighlightRequest body
    ) {
        return annotationService.patchHighlight(CurrentUser.requireUserId(), id, body);
    }

    @DeleteMapping("/highlights/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina logicamente una sottolineatura per la sincronizzazione tra dispositivi (F-32, NF-24)")
    public void removeHighlight(@PathVariable UUID id) {
        annotationService.deleteHighlight(CurrentUser.requireUserId(), id);
    }

    // --- Note libere (F-33) ---

    @GetMapping("/documents/{id}/notes")
    @Operation(summary = "Elenco delle note libere associate a un libro (F-33)")
    public List<AnnotationDtos.NoteResponse> listDocumentNotes(@PathVariable UUID id) {
        return annotationService.listDocumentNotes(CurrentUser.requireUserId(), id);
    }

    @PostMapping("/notes")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Crea una nota libera sul libro (F-33)")
    public AnnotationDtos.NoteResponse createNote(
            @Valid @RequestBody AnnotationDtos.CreateNoteRequest body
    ) {
        return annotationService.createNote(CurrentUser.requireUserId(), body);
    }

    @PatchMapping("/notes/{id}")
    @Operation(summary = "Modifica il testo di una nota libera (F-33)")
    public AnnotationDtos.NoteResponse updateNote(
            @PathVariable UUID id,
            @Valid @RequestBody AnnotationDtos.PatchNoteRequest body
    ) {
        return annotationService.patchNote(CurrentUser.requireUserId(), id, body);
    }

    @DeleteMapping("/notes/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina logicamente una nota libera (F-33, NF-24)")
    public void removeNote(@PathVariable UUID id) {
        annotationService.deleteNote(CurrentUser.requireUserId(), id);
    }

    // --- Esportazione Markdown per libro (F-34) ---

    @GetMapping("/documents/{id}/export.md")
    @Operation(summary = "Esporta in Markdown sottolineature, note, colori e posizioni di un libro (F-34)")
    public ResponseEntity<byte[]> exportBookMarkdown(@PathVariable UUID id) {
        AnnotationService.MarkdownExportFile exported =
                annotationService.exportDocumentMarkdown(CurrentUser.requireUserId(), id);
        ContentDisposition disposition = ContentDisposition.attachment()
                .filename(exported.filename(), StandardCharsets.UTF_8)
                .build();
        return ResponseEntity.ok()
                .contentType(TEXT_MARKDOWN_UTF8)
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .cacheControl(CacheControl.noStore())
                .body(exported.content().getBytes(StandardCharsets.UTF_8));
    }

    // --- Sincronizzazione incrementale e coda offline (NF-24, NF-25) ---

    @GetMapping("/sync")
    @Operation(summary = "Restituisce le modifiche a sottolineature, note, posizioni e carte successive a since con paginazione a cursore (< 1 KB senza novità, NF-24, F-142)")
    public ResponseEntity<AnnotationDtos.SyncDeltaResponse> pullSyncChanges(
            @RequestParam(name = "since", required = false) Instant since,
            @RequestParam(name = "cursor", required = false) String cursor,
            @RequestParam(name = "limit", required = false) Integer limit
    ) {
        AnnotationDtos.SyncDeltaResponse delta =
                annotationService.pullSync(CurrentUser.requireUserId(), since, cursor, limit);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(delta);
    }

    @PostMapping("/sync")
    @Operation(summary = "Applica in blocco la coda di scrittura offline con last-write-wins (NF-25)")
    public AnnotationDtos.SyncPushResponse pushOfflineQueue(
            @Valid @RequestBody AnnotationDtos.SyncPushRequest body
    ) {
        return annotationService.pushSync(CurrentUser.requireUserId(), body);
    }

    // --- Ricerca globale in tutta la libreria (F-35, NF-34) ---

    @GetMapping("/search")
    @Operation(summary = "Ricerca full-text per lingua raggruppata in titoli, sottolineature, note e trascrizioni (F-35, NF-34)")
    public AnnotationDtos.GlobalSearchResponse searchEverything(
            @RequestParam(name = "q", defaultValue = "") String q,
            @RequestParam(name = "types", required = false) List<String> types,
            @RequestParam(name = "limit", required = false) Integer limit
    ) {
        return annotationService.searchGlobal(CurrentUser.requireUserId(), q, types, limit);
    }
}
