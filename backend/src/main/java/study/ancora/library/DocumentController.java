package study.ancora.library;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import study.ancora.account.GuestGuard;
import study.ancora.common.security.CurrentUser;
import study.ancora.library.pipeline.OcrPipelineService;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/documents")
@Tag(name = "Documents", description = "Libreria personale, metadati, tag, OCR PDF, posizione lettura e URL firmati (F-12..F-23, F-120..F-122, NF-05)")
public class DocumentController {

    private static final MediaType IMAGE_WEBP = MediaType.parseMediaType("image/webp");

    private final LibraryService libraryService;
    private final OcrPipelineService ocrPipelineService;
    private final SampleDocumentService sampleDocumentService;
    private final GuestGuard guestGuard;

    public DocumentController(
            LibraryService libraryService,
            OcrPipelineService ocrPipelineService,
            SampleDocumentService sampleDocumentService,
            GuestGuard guestGuard
    ) {
        this.libraryService = libraryService;
        this.ocrPipelineService = ocrPipelineService;
        this.sampleDocumentService = sampleDocumentService;
        this.guestGuard = guestGuard;
    }

    @GetMapping
    @Operation(summary = "Elenco paginato a cursore della libreria con ricerca full-text e filtri (F-13, F-23, F-182, NF-24, NF-34)")
    public LibraryDtos.DocumentPageResponse listLibrary(
            @RequestParam(name = "q", required = false) String q,
            @RequestParam(name = "tag", required = false) List<UUID> tagIds,
            @RequestParam(name = "format", required = false) String format,
            @RequestParam(name = "category", required = false) String category,
            @RequestParam(name = "includeGrouped", defaultValue = "false") boolean includeGrouped,
            @RequestParam(name = "sort", required = false) String sort,
            @RequestParam(name = "cursor", required = false) String cursor,
            @RequestParam(name = "limit", required = false) Integer limit
    ) {
        return libraryService.listDocuments(
                CurrentUser.requireUserId(),
                q,
                tagIds,
                format,
                category,
                includeGrouped,
                sort,
                cursor,
                limit
        );
    }

    @PostMapping("/sample")
    @Operation(summary = "Crea o restituisce in modo idempotente la guida PDF di esempio di 3 pagine pronta subito nel lettore (F-66, NF-07)")
    public ResponseEntity<LibraryDtos.DocumentResponse> createOrGetSample(
            @Valid @RequestBody(required = false) LibraryDtos.CreateSampleDocumentRequest body
    ) {
        String requestedLocale = body != null ? body.locale() : null;
        boolean completeOnboarding = body != null && Boolean.TRUE.equals(body.completeOnboarding());
        SampleDocumentService.SampleDocumentResult result = sampleDocumentService.createOrGetWelcomeSample(
                CurrentUser.requireUserId(),
                requestedLocale,
                completeOnboarding
        );
        return ResponseEntity
                .status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(result.document());
    }

    @GetMapping("/{id}")
    @Operation(summary = "Scheda dettaglio di un documento o libro con progresso (F-12, F-23)")
    public LibraryDtos.DocumentResponse fetchDocument(@PathVariable UUID id) {
        return libraryService.getDocument(CurrentUser.requireUserId(), id);
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Aggiorna titolo, autore o lingua di un documento (F-12, NF-34)")
    public LibraryDtos.DocumentResponse editDocument(
            @PathVariable UUID id,
            @Valid @RequestBody LibraryDtos.PatchDocumentRequest body
    ) {
        return libraryService.patchDocument(CurrentUser.requireUserId(), id, body);
    }

    @PutMapping("/{id}/tags")
    @Operation(summary = "Sostituisce i tag associati a un documento (F-14)")
    public LibraryDtos.DocumentResponse setDocumentTags(
            @PathVariable UUID id,
            @Valid @RequestBody LibraryDtos.AssignTagsRequest body
    ) {
        return libraryService.assignDocumentTags(CurrentUser.requireUserId(), id, body);
    }

    @GetMapping("/{id}/position")
    @Operation(summary = "Legge l'ultima posizione di lettura e la percentuale di avanzamento (F-22, F-23)")
    public LibraryDtos.ReadingPositionResponse readPosition(@PathVariable UUID id) {
        return libraryService.getReadingPosition(CurrentUser.requireUserId(), id);
    }

    @PutMapping("/{id}/position")
    @Operation(summary = "Salva posizione di lettura e progresso con politica last-write-wins (F-22, F-23)")
    public LibraryDtos.ReadingPositionResponse updatePosition(
            @PathVariable UUID id,
            @Valid @RequestBody LibraryDtos.SavePositionRequest body
    ) {
        return libraryService.saveReadingPosition(CurrentUser.requireUserId(), id, body);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina un documento, i file sullo storage e libera la quota (F-15)")
    public void removeDocument(@PathVariable UUID id) {
        libraryService.deleteDocument(CurrentUser.requireUserId(), id);
    }

    @GetMapping("/{id}/content")
    @Operation(summary = "Reindirizza 302 a un URL firmato S3 valido 5 minuti per range request (F-20, F-21, NF-05)")
    public ResponseEntity<Void> redirectToSignedContent(
            @PathVariable UUID id,
            @RequestParam(name = "original", defaultValue = "false") boolean original,
            @RequestParam(name = "intent", required = false) String intent
    ) {
        boolean recordOpen = !"offline".equalsIgnoreCase(intent);
        String signedUrl = libraryService.presignContentUrl(CurrentUser.requireUserId(), id, original, recordOpen);
        return ResponseEntity.status(HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, URI.create(signedUrl).toString())
                .cacheControl(CacheControl.noStore())
                .build();
    }

    @GetMapping("/{id}/content-url")
    @Operation(summary = "Restituisce in JSON l'URL firmato S3 valido 5 minuti con dimensione ed ETag (F-20, F-21, F-140, NF-05, NF-21, NF-22)")
    public ResponseEntity<LibraryDtos.SignedContentUrlResponse> fetchSignedContentUrl(
            @PathVariable UUID id,
            @RequestParam(name = "original", defaultValue = "false") boolean original,
            @RequestParam(name = "intent", required = false) String intent
    ) {
        boolean recordOpen = !"offline".equalsIgnoreCase(intent);
        LibraryDtos.SignedContentUrlResponse payload = libraryService.buildSignedContentUrlResponse(
                CurrentUser.requireUserId(),
                id,
                original,
                recordOpen
        );
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(payload);
    }

    @PostMapping("/{id}/ocr")
    @Operation(summary = "Accoda il riconoscimento ottico del testo (OCR) su un PDF scansionato (F-120..F-122, NF-45)")
    public ResponseEntity<LibraryDtos.DocumentResponse> requestDocumentOcr(
            @PathVariable UUID id,
            @Valid @RequestBody(required = false) LibraryDtos.RequestOcrRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        ocrPipelineService.requestOcr(userId, id, body);
        return ResponseEntity.accepted().body(libraryService.getDocument(userId, id));
    }

    @DeleteMapping("/{id}/ocr")
    @Operation(summary = "Annulla un lavoro OCR in coda o richiede l'interruzione immediata di uno in esecuzione (F-121, F-122, ADR 0017)")
    public ResponseEntity<LibraryDtos.DocumentResponse> cancelDocumentOcr(@PathVariable UUID id) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        ocrPipelineService.cancelOcr(userId, id);
        return ResponseEntity.ok(libraryService.getDocument(userId, id));
    }

    @GetMapping("/{id}/cover")
    @Operation(summary = "Restituisce la miniatura di copertina WebP <= 400 px (F-12, NF-23)")
    public ResponseEntity<byte[]> serveCover(@PathVariable UUID id) {
        byte[] webp = libraryService.loadCoverWebp(CurrentUser.requireUserId(), id);
        return ResponseEntity.ok()
                .contentType(IMAGE_WEBP)
                .cacheControl(CacheControl.maxAge(1, TimeUnit.HOURS).cachePrivate())
                .body(webp);
    }
}
