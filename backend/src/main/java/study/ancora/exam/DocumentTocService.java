package study.ancora.exam;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Persistenza idempotente dell'Indice di primo livello dei documenti PDF ed ebook (F-163, F-05, F-93).
 */
@Service
public class DocumentTocService {

    private static final Logger log = LoggerFactory.getLogger(DocumentTocService.class);
    private static final int MAX_TOC_ITEMS = 1000;
    private static final int MAX_LABEL_LENGTH = 300;
    private static final int MAX_SECTION_INDEX = 10_000;
    private static final TypeReference<List<ExamDtos.TocEntryInput>> TOC_LIST_TYPE = new TypeReference<>() {
    };

    private final JdbcTemplate jdbcTemplate;
    private final DocumentRepository documentRepository;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public DocumentTocService(
            JdbcTemplate jdbcTemplate,
            DocumentRepository documentRepository,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.documentRepository = documentRepository;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional
    public void saveToc(UUID userId, UUID documentId, ExamDtos.SaveDocumentTocRequest request) {
        DocumentEntity doc = documentRepository.findByIdAndUserId(documentId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Contenuto non trovato",
                        "Il documento richiesto non esiste o non è accessibile."
                ));

        String renderKind = doc.getRenderKind() == null ? "" : doc.getRenderKind().trim().toLowerCase();
        if (!"pdf".equals(renderKind) && !"ebook".equals(renderKind)) {
            throw invalidToc("L'indice persistito è supportato solo per documenti PDF ed ebook.");
        }

        if (request == null || request.items() == null || request.items().isEmpty()) {
            throw invalidToc("L'indice deve contenere almeno una voce.");
        }
        if (request.items().size() > MAX_TOC_ITEMS) {
            throw invalidToc("L'indice non può superare " + MAX_TOC_ITEMS + " voci.");
        }

        List<ExamDtos.TocEntryInput> normalized = new ArrayList<>(request.items().size());
        for (ExamDtos.TocEntryInput raw : request.items()) {
            if (raw == null || raw.label() == null) {
                throw invalidToc("Ogni voce dell'indice deve avere un'etichetta valida.");
            }
            String label = raw.label().trim();
            if (label.isEmpty() || label.length() > MAX_LABEL_LENGTH) {
                throw invalidToc("Ogni etichetta dell'indice deve essere lunga tra 1 e " + MAX_LABEL_LENGTH + " caratteri.");
            }
            if ("pdf".equals(renderKind)) {
                if (raw.pageNumber() == null || raw.sectionIndex() != null) {
                    throw invalidToc("Per i PDF ogni voce dell'indice deve indicare solo pageNumber.");
                }
                int page = raw.pageNumber();
                if (page < 1 || (doc.getPageCount() != null && doc.getPageCount() > 0 && page > doc.getPageCount())) {
                    throw invalidToc("Numero di pagina fuori dall'intervallo del documento.");
                }
                normalized.add(new ExamDtos.TocEntryInput(label, page, null));
            } else {
                if (raw.sectionIndex() == null || raw.pageNumber() != null) {
                    throw invalidToc("Per gli ebook ogni voce dell'indice deve indicare solo sectionIndex.");
                }
                int sec = raw.sectionIndex();
                if (sec < 0 || sec > MAX_SECTION_INDEX) {
                    throw invalidToc("Indice sezione ebook fuori dall'intervallo consentito.");
                }
                normalized.add(new ExamDtos.TocEntryInput(label, null, sec));
            }
        }

        String canonicalJson = writeCanonicalJson(normalized);
        String tocHash = sha256Hex(canonicalJson);
        Timestamp nowTs = Timestamp.from(Instant.now(clock));

        jdbcTemplate.update(
                """
                INSERT INTO document_tocs (document_id, user_id, toc_hash, items, updated_at)
                VALUES (?, ?, ?, ?::jsonb, ?)
                ON CONFLICT (document_id) DO UPDATE
                SET toc_hash = EXCLUDED.toc_hash,
                    items = EXCLUDED.items,
                    updated_at = EXCLUDED.updated_at
                WHERE document_tocs.toc_hash <> EXCLUDED.toc_hash
                  AND document_tocs.user_id = EXCLUDED.user_id
                """,
                documentId,
                userId,
                tocHash,
                canonicalJson,
                nowTs
        );

        log.debug("Persisted document TOC userId={} documentId={} count={}", userId, documentId, normalized.size());
    }

    @Transactional(readOnly = true)
    public Map<UUID, List<ExamDtos.TocEntryInput>> loadTocsByDocumentIds(UUID userId, Collection<UUID> documentIds) {
        if (documentIds == null || documentIds.isEmpty()) {
            return Map.of();
        }
        String placeholders = String.join(",", documentIds.stream().map(ignored -> "?").toList());
        String sql = "SELECT dt.document_id, dt.items::text AS items_json "
                + "FROM document_tocs dt "
                + "JOIN documents d ON d.id = dt.document_id AND d.user_id = dt.user_id AND d.hidden_at IS NULL "
                + "WHERE dt.user_id = ? AND dt.document_id IN (" + placeholders + ")";

        List<Object> params = new ArrayList<>(documentIds.size() + 1);
        params.add(userId);
        params.addAll(documentIds);

        Map<UUID, List<ExamDtos.TocEntryInput>> result = new LinkedHashMap<>();
        jdbcTemplate.query(sql, rs -> {
            UUID docId = rs.getObject("document_id", UUID.class);
            List<ExamDtos.TocEntryInput> items = parseTocJson(rs.getString("items_json"));
            if (!items.isEmpty()) {
                result.put(docId, items);
            }
        }, params.toArray());
        return result;
    }

    @Transactional(readOnly = true)
    public List<ExamDtos.DocumentTocExportDto> exportUserDocumentTocs(UUID userId) {
        return jdbcTemplate.query(
                """
                SELECT dt.document_id, dt.toc_hash, dt.items::text AS items_json, dt.updated_at
                FROM document_tocs dt
                JOIN documents d ON d.id = dt.document_id AND d.user_id = dt.user_id AND d.hidden_at IS NULL
                WHERE dt.user_id = ?
                ORDER BY dt.updated_at DESC, dt.document_id ASC
                """,
                (rs, rowNum) -> new ExamDtos.DocumentTocExportDto(
                        rs.getObject("document_id", UUID.class),
                        rs.getString("toc_hash").trim(),
                        parseTocJson(rs.getString("items_json")),
                        rs.getTimestamp("updated_at").toInstant()
                ),
                userId
        );
    }

    private String writeCanonicalJson(List<ExamDtos.TocEntryInput> items) {
        try {
            return objectMapper.writeValueAsString(items);
        } catch (Exception ex) {
            throw new IllegalStateException("Impossibile serializzare l'indice del documento.", ex);
        }
    }

    private List<ExamDtos.TocEntryInput> parseTocJson(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            List<ExamDtos.TocEntryInput> parsed = objectMapper.readValue(json, TOC_LIST_TYPE);
            return parsed != null ? parsed : List.of();
        } catch (Exception ex) {
            return List.of();
        }
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 non disponibile", ex);
        }
    }

    private static ApiProblemException invalidToc(String detail) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-toc",
                "Indice non valido",
                detail
        );
    }
}
