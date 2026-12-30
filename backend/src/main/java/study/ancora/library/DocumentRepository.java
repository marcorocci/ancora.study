package study.ancora.library;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface DocumentRepository extends JpaRepository<DocumentEntity, UUID> {

    @Query("SELECT d FROM DocumentEntity d WHERE d.id = :id AND d.userId = :userId AND d.hiddenAt IS NULL")
    Optional<DocumentEntity> findByIdAndUserId(@Param("id") UUID id, @Param("userId") UUID userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT d FROM DocumentEntity d WHERE d.id = :id AND d.userId = :userId AND d.hiddenAt IS NULL")
    Optional<DocumentEntity> findByIdAndUserIdForUpdate(@Param("id") UUID id, @Param("userId") UUID userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT d FROM DocumentEntity d WHERE d.id = :id")
    Optional<DocumentEntity> findByIdForUpdate(@Param("id") UUID id);

    /**
     * Cerca un eventuale documento di esempio senza filtrare hidden_at (ADR 0014):
     * consente di distinguere riga attiva, riga purgata per inattività (render_key IS NULL)
     * o nascosta da moderazione senza urtare il vincolo uq_documents_user_sample_key.
     */
    Optional<DocumentEntity> findByUserIdAndSampleKey(UUID userId, String sampleKey);
}
