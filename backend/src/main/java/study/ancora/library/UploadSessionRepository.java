package study.ancora.library;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface UploadSessionRepository extends JpaRepository<UploadSessionEntity, UUID> {

    Optional<UploadSessionEntity> findByIdAndUserId(UUID id, UUID userId);

    @Query("""
            SELECT u FROM UploadSessionEntity u
            WHERE u.userId = :userId
              AND u.clientFingerprint = :fingerprint
              AND u.sizeBytes = :sizeBytes
              AND u.status = 'initiated'
              AND u.expiresAt > :now
            ORDER BY u.createdAt DESC
            LIMIT 1
            """)
    Optional<UploadSessionEntity> findResumableSession(
            @Param("userId") UUID userId,
            @Param("fingerprint") String fingerprint,
            @Param("sizeBytes") long sizeBytes,
            @Param("now") Instant now
    );
}
