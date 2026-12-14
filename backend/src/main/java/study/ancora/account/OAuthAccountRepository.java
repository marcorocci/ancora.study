package study.ancora.account;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface OAuthAccountRepository extends JpaRepository<OAuthAccountEntity, UUID> {

    Optional<OAuthAccountEntity> findByProviderAndSubject(String provider, String subject);

    Optional<OAuthAccountEntity> findFirstByUserIdAndProvider(UUID userId, String provider);

    List<OAuthAccountEntity> findAllByUserIdAndProviderOrderByUpdatedAtDesc(UUID userId, String provider);

    List<OAuthAccountEntity> findAllByUserIdOrderByCreatedAtAsc(UUID userId);

    boolean existsByUserIdAndProvider(UUID userId, String provider);

    /**
     * Seleziona deterministicamente l'account Google dell'utente preferendo la riga con scope YouTube
     * e refresh token cifrato presente, così eventuali righe storiche duplicate non oscurano il collegamento YouTube (F-06, NF-14).
     */
    default Optional<OAuthAccountEntity> findBestYouTubeGoogleAccount(UUID userId) {
        List<OAuthAccountEntity> rows = findAllByUserIdAndProviderOrderByUpdatedAtDesc(userId, "google");
        for (OAuthAccountEntity row : rows) {
            if (row.getScopes() != null
                    && row.getScopes().contains("youtube")
                    && row.getRefreshTokenCiphertext() != null
                    && row.getNonce() != null) {
                return Optional.of(row);
            }
        }
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }
}
