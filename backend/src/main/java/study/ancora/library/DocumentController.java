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
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/documents")
@Tag(name = "Documents", description = "Libreria personale, metadati, tag e accesso firmato ai file (F-12..F-15, NF-05)")
public class DocumentController {

    private static final MediaType IMAGE_WEBP = MediaType.parseMediaType("image/webp");

    private final LibraryService libraryService;

    public DocumentController(LibraryService libraryService) {
        this.libraryService = libraryService;
    }

    @GetMapping
    @Operation(summary = "Elenco paginato a cursore della libreria con ricerca full-text e filtri (F-13, NF-24, NF-34)")
    public LibraryDtos.DocumentPageResponse listLibrary(
            @RequestParam(name = "q", required = false) String q,
            @RequestParam(name = "tag", required = false) List<UUID> tagIds,
            @RequestParam(name = "format", required = false) String format,
            @RequestParam(name = "category", required = false) String category,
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
                sort,
                cursor,
                limit
        );
    }

    @GetMapping("/{id}")
    @Operation(summary = "Scheda dettaglio di un documento o libro (F-12)")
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

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina un documento, i file sullo storage e libera la quota (F-15)")
    public void removeDocument(@PathVariable UUID id) {
        libraryService.deleteDocument(CurrentUser.requireUserId(), id);
    }

    @GetMapping("/{id}/content")
    @Operation(summary = "Reindirizza a un URL firmato S3 valido 5 minuti per scaricare o leggere il file (NF-05)")
    public ResponseEntity<Void> redirectToSignedContent(
            @PathVariable UUID id,
            @RequestParam(name = "original", defaultValue = "false") boolean original
    ) {
        String signedUrl = libraryService.presignContentUrl(CurrentUser.requireUserId(), id, original);
        return ResponseEntity.status(HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, URI.create(signedUrl).toString())
                .cacheControl(CacheControl.noStore())
                .build();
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
