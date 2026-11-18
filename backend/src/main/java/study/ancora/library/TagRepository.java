package study.ancora.library;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface TagRepository extends JpaRepository<TagEntity, UUID> {

    List<TagEntity> findByUserIdOrderByNameAsc(UUID userId);

    Optional<TagEntity> findByIdAndUserId(UUID id, UUID userId);

    @Query("SELECT t FROM TagEntity t WHERE t.userId = :userId AND LOWER(t.name) = LOWER(:name)")
    Optional<TagEntity> findByUserIdAndNameIgnoreCase(
            @Param("userId") UUID userId,
            @Param("name") String name
    );
}
