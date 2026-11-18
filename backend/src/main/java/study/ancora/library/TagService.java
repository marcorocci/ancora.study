package study.ancora.library;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.common.error.ApiProblemException;

/**
 * Gestione tag personali per utente (F-14).
 */
@Service
public class TagService {

    private final TagRepository tagRepository;
    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    public TagService(TagRepository tagRepository, JdbcTemplate jdbcTemplate, Clock clock) {
        this.tagRepository = tagRepository;
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<LibraryDtos.TagResponse> listTags(UUID userId) {
        return jdbcTemplate.query(
                """
                SELECT t.id, t.name, COUNT(dt.document_id) AS doc_count
                FROM tags t
                LEFT JOIN document_tags dt ON dt.tag_id = t.id
                WHERE t.user_id = ?
                GROUP BY t.id, t.name
                ORDER BY LOWER(t.name) ASC
                """,
                (rs, rowNum) -> new LibraryDtos.TagResponse(
                        rs.getObject("id", UUID.class),
                        rs.getString("name"),
                        rs.getLong("doc_count")
                ),
                userId
        );
    }

    @Transactional
    public LibraryDtos.TagResponse createTag(UUID userId, LibraryDtos.CreateOrUpdateTagRequest request) {
        String cleanName = normalizeTagName(request.name());
        if (tagRepository.findByUserIdAndNameIgnoreCase(userId, cleanName).isPresent()) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "tag-already-exists",
                    "Tag già presente",
                    "Hai già un tag con questo nome."
            );
        }

        Instant now = Instant.now(clock);
        TagEntity tag = new TagEntity();
        tag.setId(UUID.randomUUID());
        tag.setUserId(userId);
        tag.setName(cleanName);
        tag.setCreatedAt(now);
        tag.setUpdatedAt(now);
        tagRepository.save(tag);

        return new LibraryDtos.TagResponse(tag.getId(), tag.getName(), 0L);
    }

    @Transactional
    public LibraryDtos.TagResponse renameTag(
            UUID userId,
            UUID tagId,
            LibraryDtos.CreateOrUpdateTagRequest request
    ) {
        TagEntity tag = tagRepository.findByIdAndUserId(tagId, userId)
                .orElseThrow(TagService::tagNotFound);

        String cleanName = normalizeTagName(request.name());
        tagRepository.findByUserIdAndNameIgnoreCase(userId, cleanName).ifPresent(existing -> {
            if (!existing.getId().equals(tagId)) {
                throw new ApiProblemException(
                        HttpStatus.CONFLICT,
                        "tag-already-exists",
                        "Tag già presente",
                        "Hai già un altro tag con questo nome."
                );
            }
        });

        tag.setName(cleanName);
        tag.setUpdatedAt(Instant.now(clock));
        tagRepository.save(tag);

        Long count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_tags WHERE tag_id = ?",
                Long.class,
                tagId
        );
        return new LibraryDtos.TagResponse(tag.getId(), tag.getName(), count != null ? count : 0L);
    }

    @Transactional
    public void deleteTag(UUID userId, UUID tagId) {
        TagEntity tag = tagRepository.findByIdAndUserId(tagId, userId)
                .orElseThrow(TagService::tagNotFound);
        tagRepository.delete(tag);
    }

    private static String normalizeTagName(String raw) {
        String cleaned = raw.trim().replaceAll("^#+\\s*", "").trim();
        if (cleaned.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-tag-name",
                    "Nome tag non valido",
                    "Inserisci almeno un carattere per il nome del tag."
            );
        }
        return cleaned;
    }

    private static ApiProblemException tagNotFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "tag-not-found",
                "Tag non trovato",
                "Il tag richiesto non esiste."
        );
    }
}
