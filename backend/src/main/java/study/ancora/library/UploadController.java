package study.ancora.library;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import study.ancora.account.GuestGuard;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/uploads")
@Tag(name = "Uploads", description = "Caricamento multipart S3 con URL firmati e ripresa (F-10, F-11)")
public class UploadController {

    private final UploadService uploadService;
    private final GuestGuard guestGuard;

    public UploadController(UploadService uploadService, GuestGuard guestGuard) {
        this.uploadService = uploadService;
        this.guestGuard = guestGuard;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Avvia o riprende un caricamento multipart S3 verso Garage (F-10)")
    public UploadDtos.InitiateUploadResponse startUpload(
            @Valid @RequestBody UploadDtos.InitiateUploadRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return uploadService.initiateOrResumeUpload(userId, body);
    }

    @GetMapping("/{id}")
    @Operation(summary = "Stato e URL firmati rimanenti per riprendere un caricamento interrotto (F-10)")
    public UploadDtos.InitiateUploadResponse getUploadState(@PathVariable UUID id) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return uploadService.inspectUploadSession(userId, id);
    }

    @PostMapping("/{id}/complete")
    @Operation(summary = "Chiude il caricamento multipart e accoda la pipeline di elaborazione (F-10, F-11)")
    public LibraryDtos.DocumentResponse finishUpload(
            @PathVariable UUID id,
            @Valid @RequestBody UploadDtos.CompleteUploadRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return uploadService.completeUpload(userId, id, body);
    }
}
