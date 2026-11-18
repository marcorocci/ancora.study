package study.ancora.account;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EmailTokenRepository extends JpaRepository<EmailTokenEntity, UUID> {

    Optional<EmailTokenEntity> findByTokenHashAndType(String tokenHash, String type);

    @Modifying
    @Query("""
            UPDATE EmailTokenEntity t
            SET t.usedAt = :now
            WHERE t.tokenHash = :tokenHash
              AND t.type = :type
              AND t.usedAt IS NULL
              AND t.expiresAt > :now
            """)
    int consumeValidToken(
            @Param("tokenHash") String tokenHash,
            @Param("type") String type,
            @Param("now") Instant now
    );

    @Modifying
    @Query("""
            UPDATE EmailTokenEntity t
            SET t.usedAt = :now
            WHERE t.userId = :userId
              AND t.type = :type
              AND t.usedAt IS NULL
            """)
    int invalidateUnusedByUserAndType(
            @Param("userId") UUID userId,
            @Param("type") String type,
            @Param("now") Instant now
    );

    @Modifying
    @Query("DELETE FROM EmailTokenEntity t WHERE t.expiresAt < :cutoff")
    int deleteExpiredBefore(@Param("cutoff") Instant cutoff);
}
