package study.ancora.media;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.account.GuestGuard;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.security.CurrentUser;
import study.ancora.system.AppProperties;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/integrations/youtube")
@Tag(name = "AncoraYouTubeIntegration", description = "Consenso incrementale OAuth e revoca canale YouTube (F-71, NF-14)")
public class YouTubeIntegrationController {

    private final YouTubeIntegrationService youtubeService;
    private final AppProperties appProps;
    private final GuestGuard guestGuard;

    public YouTubeIntegrationController(
            YouTubeIntegrationService youtubeService,
            AppProperties appProps,
            GuestGuard guestGuard
    ) {
        this.youtubeService = youtubeService;
        this.appProps = appProps;
        this.guestGuard = guestGuard;
    }

    @GetMapping
    @Operation(summary = "Stato del collegamento al canale YouTube (F-71)")
    public MediaDtos.YouTubeStatusResponse getStatus() {
        return youtubeService.getStatus(CurrentUser.requireUserId());
    }

    @PostMapping
    @Operation(summary = "Avvia consenso incrementale OAuth per il canale YouTube (F-71, NF-14)")
    public MediaDtos.YouTubeConnectResponse startConnect(HttpServletRequest request) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return youtubeService.startConnectFlow(userId, request.getSession(true));
    }

    @GetMapping("/callback")
    @Operation(summary = "Callback consenso incrementale OAuth YouTube (F-71, NF-14)")
    public ResponseEntity<Void> handleCallback(
            @RequestParam(required = false) String code,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String error,
            HttpServletRequest request
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        String base = appProps.publicUrl().replaceAll("/+$", "");
        if (error != null && !error.isBlank()) {
            return ResponseEntity.status(HttpStatus.FOUND)
                    .location(URI.create(base + "/profile?youtube=cancelled"))
                    .build();
        }
        try {
            youtubeService.completeConnectCallback(userId, request.getSession(false), code, state);
            return ResponseEntity.status(HttpStatus.FOUND)
                    .location(URI.create(base + "/profile?youtube=connected"))
                    .build();
        } catch (ApiProblemException ex) {
            String safeReason = URLEncoder.encode(
                    ex.getCode() != null && !ex.getCode().isBlank() ? ex.getCode() : "youtube-connect-failed",
                    StandardCharsets.UTF_8
            );
            return ResponseEntity.status(HttpStatus.FOUND)
                    .location(URI.create(base + "/profile?youtube=error&reason=" + safeReason))
                    .build();
        }
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Scollega il canale YouTube revocando e cancellando il token (NF-14)")
    public void disconnect() {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        youtubeService.disconnectYouTube(userId);
    }
}
