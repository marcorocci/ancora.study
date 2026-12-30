package study.ancora.account;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface UserRepository extends JpaRepository<UserEntity, UUID> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM UserEntity u WHERE u.id = :id")
    Optional<UserEntity> findByIdForUpdate(@Param("id") UUID id);

    @Query("SELECT u FROM UserEntity u WHERE LOWER(u.email) = LOWER(:email)")
    Optional<UserEntity> findByEmailIgnoreCase(@Param("email") String email);

    Optional<UserEntity> findByBillingCustomerId(String billingCustomerId);

    boolean existsByBillingCustomerId(String billingCustomerId);

    @Query("""
            SELECT u FROM UserEntity u
            WHERE u.plan = 'free'
              AND u.status = 'active'
              AND u.guest = false
              AND u.lastActiveAt <= :warnCutoff
              AND u.inactivityWarnedAt IS NULL
            """)
    List<UserEntity> findFreeAccountsToWarn(@Param("warnCutoff") Instant warnCutoff);

    @Query("""
            SELECT u FROM UserEntity u
            WHERE u.plan = 'free'
              AND u.guest = false
              AND u.lastActiveAt <= :purgeCutoff
              AND u.inactivityWarnedAt IS NOT NULL
              AND u.inactivityFilesPurgedAt IS NULL
            """)
    List<UserEntity> findFreeAccountsToPurgeFiles(@Param("purgeCutoff") Instant purgeCutoff);
}
