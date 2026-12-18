package study.ancora.account;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/auth")
@Tag(name = "AncoraAuth", description = "Accesso, verifica email e sessioni di Ancora")
public class EmailAuthController {

    private final AuthService auth;
    private final AccountService accounts;
    private final SessionManager sessions;
    private final GuestGuard guestGuard;

    public EmailAuthController(
            AuthService auth,
            AccountService accounts,
            SessionManager sessions,
            GuestGuard guestGuard
    ) {
        this.auth = auth;
        this.accounts = accounts;
        this.sessions = sessions;
        this.guestGuard = guestGuard;
    }

    @GetMapping("/csrf")
    @Operation(summary = "Token CSRF per SPA (NF-03)")
    public Map<String, String> initCsrf(CsrfToken csrf) {
        return Map.of("headerName", csrf.getHeaderName());
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Registrazione email + password + età >= 14 (F-01, F-07)")
    public AccountDtos.MeResponse createAncoraAccount(
            @Valid @RequestBody AuthDtos.RegisterRequest payload,
            HttpServletRequest servletReq,
            HttpServletResponse servletRes
    ) {
        guestGuard.expireCurrentGuestIfPresent();
        UserEntity user = auth.register(payload);
        sessions.establishSession(user, servletReq, servletRes);
        return accounts.getMe(user.getId());
    }

    @PostMapping("/verify")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Conferma indirizzo email (F-01)")
    public void verifyAncoraEmail(@Valid @RequestBody AuthDtos.VerifyEmailRequest payload) {
        auth.verifyEmail(payload.token());
    }

    @PostMapping("/verify/resend")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @Operation(summary = "Nuovo invio email di conferma (F-01)")
    public void resendAncoraVerification() {
        auth.resendVerificationEmail(CurrentUser.requireUserId());
    }

    @PostMapping("/login")
    @Operation(summary = "Accesso persistente 30 giorni (F-02)")
    public AccountDtos.MeResponse signIntoAncora(
            @Valid @RequestBody AuthDtos.LoginRequest payload,
            HttpServletRequest servletReq,
            HttpServletResponse servletRes
    ) {
        guestGuard.expireCurrentGuestIfPresent();
        UserEntity user = auth.login(payload);
        sessions.establishSession(user, servletReq, servletRes);
        return accounts.getMe(user.getId());
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Chiusura sessione (F-02)")
    public void signOutOfAncora(HttpServletRequest servletReq, HttpServletResponse servletRes) {
        guestGuard.currentGuestPrincipalId().ifPresent(guestId -> {
            guestGuard.expireGuestNow(guestId);
            sessions.deleteAllUserSessions(guestId);
        });
        sessions.clearCurrentSession(servletReq, servletRes);
    }

    @GetMapping("/sessions")
    @Operation(summary = "Elenco sessioni personali (F-02)")
    public List<AuthDtos.SessionInfoResponse> listMySessions(HttpServletRequest servletReq) {
        UUID me = CurrentUser.requireUserId();
        HttpSession active = servletReq.getSession(false);
        return sessions.listUserSessions(me, active != null ? active.getId() : "");
    }

    @DeleteMapping("/sessions/{sessionId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Revoca sessione personale (F-02)")
    public void revokeMySession(@PathVariable String sessionId) {
        sessions.revokeUserSession(CurrentUser.requireUserId(), sessionId);
    }

    @PostMapping("/password/forgot")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @Operation(summary = "Invio link recupero password 1 ora (F-03)")
    public void triggerPasswordRecovery(@Valid @RequestBody AuthDtos.ForgotPasswordRequest payload) {
        auth.requestPasswordReset(payload.email());
    }

    @PostMapping("/password/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Cambio password tramite token monouso (F-03)")
    public void completePasswordRecovery(@Valid @RequestBody AuthDtos.ResetPasswordRequest payload) {
        auth.resetPassword(payload);
    }
}
