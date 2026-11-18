package study.ancora.account;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.security.CurrentUser;

/**
 * Guardia F-01 sul punto di caricamento: senza email verificata nessun file può essere caricato.
 * La pipeline multipart S3 completa sostituirà questo endpoint nella Fase 2.
 */
@RestController
@Profile("!worker")
@RequestMapping("/api/v1/uploads")
@Tag(name = "Uploads", description = "Avvio caricamento file (F-01, F-10)")
public class UploadGuardController {

    private final AccountService accounts;

    public UploadGuardController(AccountService accounts) {
        this.accounts = accounts;
    }

    @PostMapping
    @Operation(summary = "Verifica prerequisito email confermata prima del caricamento (F-01)")
    public void initiateUpload() {
        accounts.requireVerifiedEmail(CurrentUser.requireUserId());
        throw new ApiProblemException(
                HttpStatus.NOT_IMPLEMENTED,
                "uploads-available-in-phase-2",
                "Pipeline di caricamento nella Fase 2",
                "L'indirizzo email è verificato; la pipeline di caricamento multipart sarà attiva nella Fase 2."
        );
    }
}
