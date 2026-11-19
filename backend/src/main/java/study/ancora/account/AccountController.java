package study.ancora.account;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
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
@Tag(name = "Account", description = "Profilo utente, impostazioni, esportazione ZIP ed eliminazione (F-04, F-05)")
public class AccountController {

    private final AccountService accounts;
    private final SessionManager sessions;

    public AccountController(AccountService accounts, SessionManager sessions) {
        this.accounts = accounts;
        this.sessions = sessions;
    }

    @GetMapping("/me")
    @Operation(summary = "Restituisce il profilo dell'utente autenticato")
    public AccountDtos.MeResponse currentProfile() {
        return accounts.getMe(CurrentUser.requireUserId());
    }

    @DeleteMapping("/me")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina definitivamente account, sessioni e file nello storage (F-04)")
    public void deleteMyAccount(HttpServletRequest servletReq, HttpServletResponse servletRes) {
        UUID userId = CurrentUser.requireUserId();
        accounts.deleteAccount(userId);
        sessions.clearCurrentSession(servletReq, servletRes);
    }

    @PostMapping("/me/export")
    @Operation(summary = "Esporta un archivio ZIP con dati, note Markdown e flashcard CSV (F-05)")
    public ResponseEntity<byte[]> exportMyData() {
        UUID userId = CurrentUser.requireUserId();
        byte[] zipBytes = accounts.exportUserDataZip(userId);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("application/zip"));
        headers.setContentDisposition(
                ContentDisposition.attachment().filename("ancora-export.zip").build()
        );
        return new ResponseEntity<>(zipBytes, headers, HttpStatus.OK);
    }

    @PutMapping("/me/onboarding")
    @Operation(summary = "Segna il primo avvio guidato come completato o saltato (F-62)")
    public AccountDtos.MeResponse completeOnboarding() {
        return accounts.completeOnboarding(CurrentUser.requireUserId());
    }

    @GetMapping("/settings")
    @Operation(summary = "Legge le preferenze personali di studio e lettura")
    public AccountDtos.UserSettingsResponse getMySettings() {
        return accounts.getSettings(CurrentUser.requireUserId());
    }

    @PutMapping("/settings")
    @Operation(summary = "Aggiorna le preferenze personali di studio e lettura")
    public AccountDtos.UserSettingsResponse saveMySettings(
            @Valid @RequestBody AccountDtos.UpdateSettingsRequest payload
    ) {
        return accounts.updateSettings(CurrentUser.requireUserId(), payload);
    }
}
