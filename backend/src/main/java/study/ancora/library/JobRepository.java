package study.ancora.library;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JobRepository extends JpaRepository<JobEntity, UUID> {

    List<JobEntity> findByDocumentIdOrderByCreatedAtDesc(UUID documentId);
}
