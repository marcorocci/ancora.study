package study.ancora.common.security;

import java.io.Serial;
import java.io.Serializable;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

/**
 * Principal serializzabile salvato nella sessione Postgres (Spring Session JDBC, NF-03).
 * getUsername() restituisce l'UUID dell'utente come stringa così SPRING_SESSION.PRINCIPAL_NAME
 * indicizza direttamente user_id e rimane invariante anche in caso di modifiche future.
 */
public record AncoraPrincipal(
        UUID userId,
        String email,
        String role,
        boolean active
) implements UserDetails, Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        String normalizedRole = role == null ? "USER" : role.toUpperCase(Locale.ROOT);
        return List.of(new SimpleGrantedAuthority("ROLE_" + normalizedRole));
    }

    @Override
    public String getPassword() {
        return null;
    }

    @Override
    public String getUsername() {
        return userId.toString();
    }

    @Override
    public boolean isEnabled() {
        return active;
    }
}
