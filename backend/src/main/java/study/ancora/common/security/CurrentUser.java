package study.ancora.common.security;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import study.ancora.common.error.ApiProblemException;

public final class CurrentUser {

    private CurrentUser() {
    }

    public static AncoraPrincipal requirePrincipal() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof AncoraPrincipal principal) {
            return principal;
        }
        throw new ApiProblemException(
                HttpStatus.UNAUTHORIZED,
                "unauthorized",
                "Autenticazione richiesta",
                "Effettua l'accesso per continuare."
        );
    }

    public static UUID requireUserId() {
        return requirePrincipal().userId();
    }
}
