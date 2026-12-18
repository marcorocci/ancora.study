package study.ancora.account;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import java.net.URI;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestClientException;
import study.ancora.common.error.ApiProblemException;
import study.ancora.system.AppProperties;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/auth/google")
@Tag(name = "AncoraGoogleOAuth", description = "Accesso OpenID Connect con Google e consenso età (F-06, F-07)")
public class GoogleAuthController {

    private final GoogleOAuthService googleOAuth;
    private final AccountService accounts;
    private final SessionManager sessions;
    private final GuestGuard guestGuard;
    private final AppProperties appProps;

    public GoogleAuthController(
            GoogleOAuthService googleOAuth,
            AccountService accounts,
            SessionManager sessions,
            GuestGuard guestGuard,
            AppProperties appProps
    ) {
        this.googleOAuth = googleOAuth;
        this.accounts = accounts;
        this.sessions = sessions;
        this.guestGuard = guestGuard;
        this.appProps = appProps;
    }

    @GetMapping
    @Operation(summary = "Redirect al provider Google OIDC (F-06)")
    public ResponseEntity<Void> redirectToGoogle(
            @RequestParam(defaultValue = "false") boolean ageConfirmed,
            @RequestParam(defaultValue = "false") boolean termsAccepted,
            @RequestParam(defaultValue = "it") String locale,
            HttpServletRequest servletReq
    ) {
        guestGuard.currentGuestPrincipalId().ifPresent(guestId -> {
            guestGuard.expireGuestNow(guestId);
            sessions.invalidateCurrentSessionSilently(servletReq);
        });
        String url = googleOAuth.startAuthorization(
                servletReq.getSession(true), ageConfirmed, termsAccepted, locale);
        return ResponseEntity.status(HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, url)
                .build();
    }

    @GetMapping("/callback")
    @Operation(summary = "Callback da Google OIDC (F-06, F-07)")
    public ResponseEntity<Void> processGoogleCallback(
            @RequestParam(required = false) String code,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String error,
            HttpServletRequest servletReq,
            HttpServletResponse servletRes
    ) {
        String base = appProps.publicUrl().replaceAll("/+$", "");
        if (error != null && !error.isBlank()) {
            googleOAuth.clearFlowState(servletReq.getSession(false));
            return SocialAccountLinker.oauthErrorRedirect(base, "google", "cancelled");
        }

        GoogleOAuthService.CallbackOutcome outcome;
        try {
            outcome = googleOAuth.handleCallback(servletReq.getSession(true), code, state);
        } catch (ApiProblemException ex) {
            return SocialAccountLinker.oauthErrorRedirect(base, "google", ex.getCode());
        } catch (RestClientException ex) {
            return SocialAccountLinker.oauthErrorRedirect(base, "google", "google-unavailable");
        } catch (DataIntegrityViolationException | TransactionSystemException ex) {
            return SocialAccountLinker.oauthErrorRedirect(base, "google", "retry");
        }
        if (outcome.requiresConsentCompletion()) {
            return ResponseEntity.status(HttpStatus.FOUND)
                    .location(URI.create(base + "/register/complete-google"))
                    .build();
        }

        guestGuard.expireCurrentGuestIfPresent();
        sessions.establishSession(outcome.user(), servletReq, servletRes);
        return ResponseEntity.status(HttpStatus.FOUND)
                .location(URI.create(base + "/"))
                .build();
    }

    @GetMapping("/pending")
    @Operation(summary = "Dati temporanei Google in attesa di conferma età (F-07)")
    public AuthDtos.PendingGoogleResponse inspectPendingGoogle(HttpServletRequest servletReq) {
        return googleOAuth.getPendingSignup(servletReq.getSession(false));
    }

    @PostMapping("/complete")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Completa creazione account Google con età >= 14 e termini (F-07)")
    public AccountDtos.MeResponse finalizeGoogleSignup(
            @Valid @RequestBody AuthDtos.CompleteGoogleRequest payload,
            HttpServletRequest servletReq,
            HttpServletResponse servletRes
    ) {
        guestGuard.expireCurrentGuestIfPresent();
        UserEntity created = googleOAuth.completePendingSignup(servletReq.getSession(false), payload);
        sessions.establishSession(created, servletReq, servletRes);
        return accounts.getMe(created.getId());
    }
}
