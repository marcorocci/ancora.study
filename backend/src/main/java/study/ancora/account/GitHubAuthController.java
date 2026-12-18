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
@RequestMapping("/api/v1/auth/github")
@Tag(name = "AncoraGitHubOAuth", description = "Accesso OAuth PKCE con GitHub e consenso età (F-07, F-09)")
public class GitHubAuthController {

    private final GitHubOAuthService githubOAuth;
    private final AccountService accounts;
    private final SessionManager sessions;
    private final GuestGuard guestGuard;
    private final AppProperties appProps;

    public GitHubAuthController(
            GitHubOAuthService githubOAuth,
            AccountService accounts,
            SessionManager sessions,
            GuestGuard guestGuard,
            AppProperties appProps
    ) {
        this.githubOAuth = githubOAuth;
        this.accounts = accounts;
        this.sessions = sessions;
        this.guestGuard = guestGuard;
        this.appProps = appProps;
    }

    @GetMapping
    @Operation(summary = "Redirect al provider GitHub OAuth (F-09)")
    public ResponseEntity<Void> redirectToGitHub(
            @RequestParam(defaultValue = "false") boolean ageConfirmed,
            @RequestParam(defaultValue = "false") boolean termsAccepted,
            @RequestParam(defaultValue = "it") String locale,
            HttpServletRequest servletReq
    ) {
        guestGuard.currentGuestPrincipalId().ifPresent(guestId -> {
            guestGuard.expireGuestNow(guestId);
            sessions.invalidateCurrentSessionSilently(servletReq);
        });
        String url = githubOAuth.startAuthorization(
                servletReq.getSession(true), ageConfirmed, termsAccepted, locale);
        return ResponseEntity.status(HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, url)
                .build();
    }

    @GetMapping("/callback")
    @Operation(summary = "Callback da GitHub OAuth (F-07, F-09)")
    public ResponseEntity<Void> processGitHubCallback(
            @RequestParam(required = false) String code,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String error,
            HttpServletRequest servletReq,
            HttpServletResponse servletRes
    ) {
        String base = appProps.publicUrl().replaceAll("/+$", "");
        if (error != null && !error.isBlank()) {
            githubOAuth.clearFlowState(servletReq.getSession(false));
            String mapped = "access_denied".equalsIgnoreCase(error) ? "cancelled" : "provider-error";
            return SocialAccountLinker.oauthErrorRedirect(base, "github", mapped);
        }

        GitHubOAuthService.CallbackOutcome outcome;
        try {
            outcome = githubOAuth.handleCallback(servletReq.getSession(true), code, state);
        } catch (ApiProblemException ex) {
            return SocialAccountLinker.oauthErrorRedirect(base, "github", ex.getCode());
        } catch (RestClientException ex) {
            return SocialAccountLinker.oauthErrorRedirect(base, "github", "github-unavailable");
        } catch (DataIntegrityViolationException | TransactionSystemException ex) {
            return SocialAccountLinker.oauthErrorRedirect(base, "github", "retry");
        }

        if (outcome.requiresConsentCompletion()) {
            return ResponseEntity.status(HttpStatus.FOUND)
                    .location(URI.create(base + "/register/complete-github"))
                    .build();
        }

        guestGuard.expireCurrentGuestIfPresent();
        sessions.establishSession(outcome.user(), servletReq, servletRes);
        return ResponseEntity.status(HttpStatus.FOUND)
                .location(URI.create(base + "/"))
                .build();
    }

    @GetMapping("/pending")
    @Operation(summary = "Dati temporanei GitHub in attesa di conferma età (F-07, F-09)")
    public AuthDtos.PendingGoogleResponse inspectPendingGitHub(HttpServletRequest servletReq) {
        return githubOAuth.getPendingSignup(servletReq.getSession(false));
    }

    @PostMapping("/complete")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Completa creazione account GitHub con età >= 14 e termini (F-07, F-09)")
    public AccountDtos.MeResponse finalizeGitHubSignup(
            @Valid @RequestBody AuthDtos.CompleteGoogleRequest payload,
            HttpServletRequest servletReq,
            HttpServletResponse servletRes
    ) {
        guestGuard.expireCurrentGuestIfPresent();
        UserEntity created = githubOAuth.completePendingSignup(servletReq.getSession(false), payload);
        sessions.establishSession(created, servletReq, servletRes);
        return accounts.getMe(created.getId());
    }
}
