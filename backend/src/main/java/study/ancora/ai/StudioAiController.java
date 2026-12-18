package study.ancora.ai;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.account.GuestGuard;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/documents/{documentId}/studio")
@Tag(name = "Studio AI", description = "Strumenti di studio AI delimitati per range: Riassunto, Mappa, Flashcard, Quiz e Verifica Feynman (F-101..F-106, F-170..F-174, NF-46)")
public class StudioAiController {

    private final StudioAiService studioAiService;
    private final GuestGuard guestGuard;

    public StudioAiController(StudioAiService studioAiService, GuestGuard guestGuard) {
        this.studioAiService = studioAiService;
        this.guestGuard = guestGuard;
    }

    @GetMapping("/artifacts")
    public List<StudioDtos.StudioArtifactResponse> listArtifacts(@PathVariable UUID documentId) {
        return studioAiService.listArtifacts(CurrentUser.requireUserId(), documentId);
    }

    @PostMapping("/generate")
    public StudioDtos.StudioGenerateResponse generateStudioTool(
            @PathVariable UUID documentId,
            @Valid @RequestBody StudioDtos.StudioGenerateRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return studioAiService.generate(userId, documentId, body);
    }

    @DeleteMapping("/artifacts/{artifactId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteArtifact(
            @PathVariable UUID documentId,
            @PathVariable UUID artifactId
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        studioAiService.deleteArtifact(userId, documentId, artifactId);
    }
}
