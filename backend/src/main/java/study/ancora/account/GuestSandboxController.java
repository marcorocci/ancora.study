package study.ancora.account;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/auth")
@Tag(name = "AncoraAuth", description = "Accesso, verifica email, sandbox ospite e sessioni di Ancora")
public class GuestSandboxController {

    private final GuestSandboxService guestSandboxService;
    private final GuestSandboxProperties properties;
    private final SessionManager sessionManager;

    public GuestSandboxController(
            GuestSandboxService guestSandboxService,
            GuestSandboxProperties properties,
            SessionManager sessionManager
    ) {
        this.guestSandboxService = guestSandboxService;
        this.properties = properties;
        this.sessionManager = sessionManager;
    }

    @PostMapping("/guest")
    @Operation(
            summary = "Avvia o riusa una sandbox ospite effimera 24h con guida di esempio (F-67)",
            description = "Crea un account ospite isolato con TTL rigido 24 ore e la guida PDF pre-popolata nella lingua scelta, senza registrazione né chiamate AI esterne."
    )
    public ResponseEntity<GuestLaunchResponse> launchGuestSandbox(
            @Valid @RequestBody(required = false) GuestLaunchRequest request,
            HttpServletRequest servletReq,
            HttpServletResponse servletRes
    ) {
        String requestedLocale = request != null ? request.locale() : null;
        GuestSandboxService.GuestLaunchOutcome outcome = guestSandboxService.launchOrResumeGuest(requestedLocale);
        if (!outcome.reused()) {
            sessionManager.establishSession(outcome.user(), servletReq, servletRes, properties.ttlSeconds());
        }
        GuestLaunchResponse body = new GuestLaunchResponse(
                outcome.profile(),
                outcome.sampleDocumentId(),
                outcome.reused()
        );
        return ResponseEntity
                .status(outcome.reused() ? HttpStatus.OK : HttpStatus.CREATED)
                .body(body);
    }

    public record GuestLaunchRequest(
            @Size(max = 16) String locale
    ) {
    }

    public record GuestLaunchResponse(
            AccountDtos.MeResponse profile,
            UUID sampleDocumentId,
            boolean reused
    ) {
    }
}
