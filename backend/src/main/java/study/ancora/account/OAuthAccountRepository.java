package study.ancora.account;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface OAuthAccountRepository extends JpaRepository<OAuthAccountEntity, UUID> {

    Optional<OAuthAccountEntity> findByProviderAndSubject(String provider, String subject);

    boolean existsByUserIdAndProvider(UUID userId, String provider);
}
