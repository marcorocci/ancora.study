package study.ancora.projects;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.ai.AiActionStreamService;
import study.ancora.ai.AiContextTextSplitter;
import study.ancora.ai.StudioAiService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.pipeline.DocumentChunkService;
import study.ancora.study.CardService;

/**
 * Retrieval ibrido multi-sorgente per Tutor e Studio AI di Progetto (ADR 0003, F-112, F-114, F-115, NF-12, NF-46):
 * combina sottolineature/note dell'utente e passaggi top-K da {@code document_chunks} bilanciando equamente
 * il budget tra tutte le sorgenti spuntate ({@code ai_enabled = true}), entro il tetto rigido di 15.000 parole.
 */
@Service
public class ProjectRetrievalService implements AiActionStreamService.ProjectTutorContextProvider {

    private static final int TARGET_TOTAL_WORDS = 12_500;
    private static final int HIGHLIGHTS_BUDGET_WORDS = 2_500;
    private static final int MAX_OR_KEYWORDS = 16;
    private static final Set<String> CONVERSATIONAL_STOPWORDS = Set.of(
            "allora", "anche", "abbiamo", "avere", "capitolo", "cioe", "cioè", "come", "cosa", "cose",
            "dalla", "dalle", "dallo", "degli", "della", "delle", "dello", "deve", "dice", "diciamo",
            "dopo", "dove", "essere", "fatto", "fino", "funziona", "hanno", "infatti", "inoltre",
            "libro", "mentre", "molto", "nella", "nelle", "nello", "nostro", "pagina", "pagine",
            "paragrafo", "parla", "parte", "perche", "perché", "pero", "però", "prima", "proprio",
            "quale", "quali", "quando", "quello", "quella", "quelle", "quelli", "questa", "queste",
            "questi", "questo", "quindi", "secondo", "sempre", "senza", "sezione", "siamo", "sono",
            "sopra", "sotto", "spiega", "spiegazione", "studio", "sulla", "sulle", "sullo", "testo",
            "tutto", "tutti", "tutte", "verso", "viene", "visto", "about", "after", "again", "also",
            "because", "before", "being", "between", "chapter", "could", "does", "from", "have",
            "into", "just", "more", "most", "other", "over", "page", "pages", "paragraph", "section",
            "should", "some", "such", "text", "than", "that", "their", "them", "then", "there",
            "these", "they", "this", "through", "very", "what", "when", "where", "which", "while",
            "with", "would"
    );
    private static final Pattern SOURCE_INDEX_PATTERN =
            Pattern.compile("\\[?\\bS(\\d+)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern TOKEN_SPLIT =
            Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };

    public record IndexedSource(
            int index,
            UUID documentId,
            String title,
            String shortTitle,
            String renderKind,
            String language
    ) {
    }

    public record AssembledProjectContext(
            UUID projectId,
            String projectTitle,
            String scopeMode,
            String rangeLabel,
            String primaryLanguage,
            String exampleCitation,
            String assembledText,
            int wordCount,
            List<IndexedSource> sources,
            StudioAiService.CitationSourceResolver citationResolver
    ) {
        public List<UUID> sourceDocumentIds() {
            return sources.stream().map(IndexedSource::documentId).toList();
        }
    }

    private record ProjectMetaRow(UUID id, String title) {
    }

    private record HighlightRow(Map<String, Object> locator, String quote, String note) {
    }

    private record ChunkRow(int ordinal, String unitLabel, String text, int wordCount) {
    }

    private record CrossSourceChunkRow(UUID documentId, int ordinal, String unitLabel, String text, int wordCount) {
    }

    private record AnnotationsAppendResult(int usedWords, int blocksAdded, Set<UUID> contributingDocIds) {
    }

    private final JdbcTemplate jdbcTemplate;
    private final DocumentRepository documentRepository;
    private final DocumentChunkService documentChunkService;
    private final ObjectMapper objectMapper;

    public ProjectRetrievalService(
            JdbcTemplate jdbcTemplate,
            DocumentRepository documentRepository,
            DocumentChunkService documentChunkService,
            ObjectMapper objectMapper
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.documentRepository = documentRepository;
        this.documentChunkService = documentChunkService;
        this.objectMapper = objectMapper;
    }

    @Override
    @Transactional
    public AiActionStreamService.ProjectTutorContext resolveProjectTutorContext(
            UUID userId,
            UUID projectId,
            String scopeMode,
            String query
    ) {
        return resolveProjectTutorContext(userId, projectId, scopeMode, query, false);
    }

    @Override
    @Transactional
    public AiActionStreamService.ProjectTutorContext resolveProjectTutorContext(
            UUID userId,
            UUID projectId,
            String scopeMode,
            String query,
            boolean allowEmptyForImageSnip
    ) {
        AssembledProjectContext ctx = assembleContext(userId, projectId, scopeMode, query, allowEmptyForImageSnip);
        UUID primaryDoc = ctx.sources().isEmpty() ? null : ctx.sources().getFirst().documentId();
        return new AiActionStreamService.ProjectTutorContext(
                ctx.projectTitle(),
                primaryDoc,
                ctx.primaryLanguage(),
                ctx.rangeLabel(),
                ctx.assembledText()
        );
    }

    @Transactional
    public AssembledProjectContext assembleContext(
            UUID userId,
            UUID projectId,
            String rawScopeMode,
            String rawQuery
    ) {
        return assembleContext(userId, projectId, rawScopeMode, rawQuery, false);
    }

    @Transactional
    public AssembledProjectContext assembleContext(
            UUID userId,
            UUID projectId,
            String rawScopeMode,
            String rawQuery,
            boolean allowEmptyContext
    ) {
        ProjectMetaRow project = requireOwnedProjectMeta(userId, projectId);
        String scopeMode = normalizeScopeMode(rawScopeMode);

        List<UUID> enabledDocIds = jdbcTemplate.query(
                """
                SELECT sps.document_id
                FROM study_project_sources sps
                JOIN documents d ON d.id = sps.document_id AND d.user_id = ? AND d.hidden_at IS NULL
                WHERE sps.project_id = ? AND sps.ai_enabled = TRUE
                ORDER BY sps.position ASC, sps.added_at ASC
                """,
                (rs, rowNum) -> rs.getObject("document_id", UUID.class),
                userId,
                projectId
        );

        if (enabledDocIds.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "project-sources-empty",
                    "Nessuna sorgente selezionata",
                    "Spunta almeno una sorgente [✓] nel progetto per interrogare l'AI multi-sorgente."
            );
        }

        // Batch load in 1 sola query invece di N findByIdAndUserId (F-183)
        Map<UUID, DocumentEntity> docsById = new HashMap<>();
        for (DocumentEntity d : documentRepository.findAllById(enabledDocIds)) {
            if (userId.equals(d.getUserId()) && d.getHiddenAt() == null) {
                docsById.put(d.getId(), d);
            }
        }

        List<DocumentEntity> docs = new ArrayList<>();
        List<IndexedSource> indexedSources = new ArrayList<>();
        Map<UUID, IndexedSource> sourceByDocId = new HashMap<>();
        String primaryLang = null;
        int idx = 1;
        for (UUID docId : enabledDocIds) {
            DocumentEntity doc = docsById.get(docId);
            if (doc == null) {
                continue;
            }
            docs.add(doc);
            String shortTitle = shortenTitle(doc.getTitle());
            IndexedSource indexed = new IndexedSource(
                    idx,
                    doc.getId(),
                    doc.getTitle(),
                    shortTitle,
                    doc.getRenderKind(),
                    doc.getLanguage()
            );
            indexedSources.add(indexed);
            sourceByDocId.put(doc.getId(), indexed);
            if (primaryLang == null && doc.getLanguage() != null && !doc.getLanguage().isBlank()) {
                primaryLang = doc.getLanguage();
            }
            idx++;
        }

        if (indexedSources.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "project-sources-empty",
                    "Nessuna sorgente disponibile",
                    "Le sorgenti selezionate non sono disponibili."
            );
        }

        // Individua sorgenti con testo effettivamente leggibile/trascrivibile (salta media senza trascrizione!)
        List<Integer> textCapableIndices = new ArrayList<>();
        List<UUID> textCapableDocIds = new ArrayList<>();
        int omittedMediaWithoutTranscript = 0;
        for (int i = 0; i < docs.size(); i++) {
            DocumentEntity doc = docs.get(i);
            boolean mediaWithoutTranscript = "media".equalsIgnoreCase(doc.getRenderKind())
                    && !"ready".equalsIgnoreCase(doc.getTranscriptStatus())
                    && (doc.getExtractedText() == null || doc.getExtractedText().isBlank());
            if (mediaWithoutTranscript) {
                omittedMediaWithoutTranscript++;
            } else {
                textCapableIndices.add(i);
                textCapableDocIds.add(doc.getId());
            }
        }

        StringBuilder bodyOut = new StringBuilder();
        int contentBlocksAdded = 0;
        int bodyWords = 0;
        Set<UUID> headerDocIds = new LinkedHashSet<>();

        if ("project_highlights".equals(scopeMode)) {
            AnnotationsAppendResult ann = appendProjectHighlightsAndNotesBatch(
                    userId,
                    projectId,
                    indexedSources,
                    bodyOut,
                    0,
                    AiActionStreamService.MAX_STUDIO_RANGE_WORDS - 400
            );
            bodyWords = ann.usedWords();
            contentBlocksAdded += ann.blocksAdded();
            headerDocIds.addAll(ann.contributingDocIds());
            if (contentBlocksAdded == 0 && !allowEmptyContext) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "range-empty",
                        "Nessuna sottolineatura o nota",
                        "Aggiungi almeno una sottolineatura o una nota sulle sorgenti selezionate, oppure scegli «Sorgenti spuntate del progetto»."
                );
            }
        } else {
            // 1. Sottolineature e note in batch (3 query totali invece di 2*N)
            AnnotationsAppendResult ann = appendProjectHighlightsAndNotesBatch(
                    userId,
                    projectId,
                    indexedSources,
                    bodyOut,
                    0,
                    HIGHLIGHTS_BUDGET_WORDS
            );
            bodyWords = ann.usedWords();
            contentBlocksAdded += ann.blocksAdded();
            headerDocIds.addAll(ann.contributingDocIds());

            // 2. Solo sorgenti dotate di testo/trascrizione: backfill idempotente, FTS cross-sorgente e copertura bilanciata
            if (!textCapableIndices.isEmpty()) {
                for (int sIdx : textCapableIndices) {
                    documentChunkService.ensureDocumentIndexed(docs.get(sIdx));
                }

                String cleanQuery = rawQuery == null ? "" : rawQuery.trim();
                Set<String> addedChunkKeys = new HashSet<>();
                int maxBodyWords = AiActionStreamService.MAX_STUDIO_RANGE_WORDS - 600;
                int remainingWords = Math.max(1_500, TARGET_TOTAL_WORDS - bodyWords);

                // Passo A: FTS cross-sorgente su tutti i documenti con testo (raggiunge anche le lezioni oltre S25 su 200 fonti!)
                if (!cleanQuery.isEmpty()) {
                    int crossBudget = Math.max(1_200, remainingWords / 2);
                    List<CrossSourceChunkRow> crossHits = selectCrossSourceFtsChunks(
                            userId,
                            textCapableDocIds,
                            cleanQuery
                    );
                    int crossUsed = 0;
                    for (CrossSourceChunkRow hit : crossHits) {
                        IndexedSource src = sourceByDocId.get(hit.documentId());
                        if (src == null) {
                            continue;
                        }
                        String key = hit.documentId() + ":" + hit.ordinal();
                        if (!addedChunkKeys.add(key)) {
                            continue;
                        }
                        int blockWords = hit.wordCount() + 6;
                        if ((crossUsed + blockWords > crossBudget && crossUsed > 0)
                                || bodyWords + blockWords > maxBodyWords) {
                            break;
                        }
                        bodyOut.append(formatSourceMarker(src, hit.unitLabel()))
                                .append("\n")
                                .append(hit.text())
                                .append("\n\n");
                        bodyWords += blockWords;
                        crossUsed += blockWords;
                        contentBlocksAdded++;
                        headerDocIds.add(src.documentId());
                    }
                }

                // Passo B: copertura bilanciata sulle sorgenti dotate di testo (pavimento 120 parole su progetti ampi)
                int leftForBalanced = Math.max(800, TARGET_TOTAL_WORDS - bodyWords);
                int perSourceBudget = Math.max(120, leftForBalanced / textCapableIndices.size());

                for (int sIdx : textCapableIndices) {
                    if (bodyWords >= maxBodyWords) {
                        break;
                    }
                    DocumentEntity doc = docs.get(sIdx);
                    IndexedSource src = indexedSources.get(sIdx);

                    List<ChunkRow> picked = selectRelevantOrRepresentativeChunks(
                            userId,
                            doc.getId(),
                            cleanQuery,
                            perSourceBudget
                    );
                    if (picked.isEmpty() && doc.getExtractedText() != null && !doc.getExtractedText().isBlank()) {
                        String snippet = AiContextTextSplitter.limitWords(doc.getExtractedText(), perSourceBudget);
                        String unitFallback = defaultUnitForKind(doc.getRenderKind());
                        int blockWords = AiContextTextSplitter.wordCount(snippet) + 6;
                        if (bodyWords + blockWords <= maxBodyWords) {
                            bodyOut.append(formatSourceMarker(src, unitFallback))
                                    .append("\n")
                                    .append(snippet)
                                    .append("\n\n");
                            bodyWords += blockWords;
                            contentBlocksAdded++;
                            headerDocIds.add(src.documentId());
                        }
                        continue;
                    }

                    for (ChunkRow chunk : picked) {
                        String key = doc.getId() + ":" + chunk.ordinal();
                        if (!addedChunkKeys.add(key)) {
                            continue;
                        }
                        int blockWords = chunk.wordCount() + 6;
                        if (bodyWords + blockWords > maxBodyWords) {
                            break;
                        }
                        bodyOut.append(formatSourceMarker(src, chunk.unitLabel()))
                                .append("\n")
                                .append(chunk.text())
                                .append("\n\n");
                        bodyWords += blockWords;
                        contentBlocksAdded++;
                        headerDocIds.add(src.documentId());
                    }
                }
            }

            if (contentBlocksAdded == 0 && !allowEmptyContext) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "range-empty",
                        "Contesto vuoto",
                        "Nessuna trascrizione, testo o nota disponibile nelle sorgenti selezionate: carica i sottotitoli .srt/.vtt o incolla la trascrizione su almeno una lezione prima di usare lo Studio AI."
                );
            }
        }

        // Intestazione compatta con le sole sorgenti che contribuiscono (evita 3.000 parole di titoli vuoti)
        StringBuilder out = new StringBuilder();
        out.append("=== SORGENTI ATTIVE DEL PROGETTO «").append(project.title()).append("» ===\n");
        if (headerDocIds.isEmpty()) {
            IndexedSource first = indexedSources.getFirst();
            out.append("- S").append(first.index()).append(": ").append(first.shortTitle())
                    .append(" (").append(first.renderKind()).append(")\n");
        } else {
            for (IndexedSource src : indexedSources) {
                if (headerDocIds.contains(src.documentId())) {
                    out.append("- S").append(src.index()).append(": ").append(src.shortTitle())
                            .append(" (").append(src.renderKind()).append(")\n");
                }
            }
        }
        if (omittedMediaWithoutTranscript > 0 && "project_sources".equals(scopeMode)) {
            out.append("(Nota: ").append(omittedMediaWithoutTranscript)
                    .append(omittedMediaWithoutTranscript == 1
                            ? " sorgente multimediale priva di trascrizione omessa dal contesto testuale.)\n"
                            : " sorgenti multimediali prive di trascrizione omesse dal contesto testuale.)\n");
        }
        out.append("\n").append(bodyOut);

        String finalAssembled = out.toString().trim();
        int totalWords = AiContextTextSplitter.wordCount(finalAssembled);
        if (totalWords > AiActionStreamService.MAX_STUDIO_RANGE_WORDS) {
            finalAssembled = AiContextTextSplitter.limitWords(
                    finalAssembled,
                    AiActionStreamService.MAX_STUDIO_RANGE_WORDS
            );
            totalWords = AiContextTextSplitter.wordCount(finalAssembled);
        }

        IndexedSource firstSrc = indexedSources.getFirst();
        String exampleCitation = formatSourceMarker(firstSrc, defaultUnitForKind(firstSrc.renderKind()));
        String rangeLabel = "project_highlights".equals(scopeMode)
                ? "Sottolineature e note (" + indexedSources.size() + " fonti)"
                : indexedSources.size() + (indexedSources.size() == 1 ? " sorgente del progetto" : " sorgenti del progetto");

        StudioAiService.CitationSourceResolver resolver = citation -> resolveDocumentFromCitation(citation, indexedSources);

        return new AssembledProjectContext(
                projectId,
                project.title(),
                scopeMode,
                rangeLabel,
                primaryLang,
                exampleCitation,
                finalAssembled,
                totalWords,
                indexedSources,
                resolver
        );
    }

    private AnnotationsAppendResult appendProjectHighlightsAndNotesBatch(
            UUID userId,
            UUID projectId,
            List<IndexedSource> sources,
            StringBuilder out,
            int currentWords,
            int maxWordsCap
    ) {
        int words = currentWords;
        int blocksAdded = 0;
        Set<UUID> contributingDocIds = new LinkedHashSet<>();

        List<UUID> docIds = sources.stream().map(IndexedSource::documentId).toList();
        Map<UUID, List<HighlightRow>> highlightsByDoc = new HashMap<>();
        Map<UUID, List<String>> notesByDoc = new HashMap<>();

        if (!docIds.isEmpty()) {
            String placeholders = String.join(",", Collections.nCopies(docIds.size(), "?"));
            List<Object> args = new ArrayList<>(docIds.size() + 1);
            args.add(userId);
            args.addAll(docIds);

            jdbcTemplate.query(
                    """
                    SELECT document_id, locator::text AS locator_json, quote, note
                    FROM highlights
                    WHERE user_id = ? AND deleted_at IS NULL AND document_id IN (%s)
                    ORDER BY created_at ASC
                    """.formatted(placeholders),
                    rs -> {
                        UUID dId = rs.getObject("document_id", UUID.class);
                        List<HighlightRow> bucket = highlightsByDoc.computeIfAbsent(dId, k -> new ArrayList<>());
                        if (bucket.size() < 40) {
                            bucket.add(new HighlightRow(
                                    parseJsonMap(rs.getString("locator_json")),
                                    rs.getString("quote"),
                                    rs.getString("note")
                            ));
                        }
                    },
                    args.toArray()
            );

            jdbcTemplate.query(
                    """
                    SELECT document_id, body
                    FROM notes
                    WHERE user_id = ? AND deleted_at IS NULL AND document_id IN (%s)
                    ORDER BY created_at DESC
                    """.formatted(placeholders),
                    rs -> {
                        UUID dId = rs.getObject("document_id", UUID.class);
                        List<String> bucket = notesByDoc.computeIfAbsent(dId, k -> new ArrayList<>());
                        if (bucket.size() < 20) {
                            bucket.add(rs.getString("body"));
                        }
                    },
                    args.toArray()
            );
        }

        for (IndexedSource src : sources) {
            for (HighlightRow hl : highlightsByDoc.getOrDefault(src.documentId(), List.of())) {
                String locLabel = compactUnitLabel(hl.locator(), src.renderKind());
                String marker = formatSourceMarker(src, locLabel);
                String text = "Sottolineatura: «" + hl.quote() + "»"
                        + (hl.note() != null && !hl.note().isBlank() ? " — Nota: " + hl.note() : "");
                int w = AiContextTextSplitter.wordCount(text) + 6;
                if (words + w > maxWordsCap) {
                    return new AnnotationsAppendResult(words, blocksAdded, contributingDocIds);
                }
                out.append(marker).append(" ").append(text).append("\n");
                words += w;
                blocksAdded++;
                contributingDocIds.add(src.documentId());
            }

            for (String body : notesByDoc.getOrDefault(src.documentId(), List.of())) {
                String marker = formatSourceMarker(src, defaultUnitForKind(src.renderKind()));
                String text = "Nota sul testo: " + body;
                int w = AiContextTextSplitter.wordCount(text) + 6;
                if (words + w > maxWordsCap) {
                    return new AnnotationsAppendResult(words, blocksAdded, contributingDocIds);
                }
                out.append(marker).append(" ").append(text).append("\n");
                words += w;
                blocksAdded++;
                contributingDocIds.add(src.documentId());
            }
        }

        List<String> projNotes = jdbcTemplate.queryForList(
                """
                SELECT body
                FROM notes
                WHERE user_id = ? AND project_id = ? AND deleted_at IS NULL
                ORDER BY created_at DESC
                LIMIT 20
                """,
                String.class,
                userId,
                projectId
        );
        if (!projNotes.isEmpty() && !sources.isEmpty()) {
            IndexedSource first = sources.getFirst();
            for (String body : projNotes) {
                String text = "[Nota di progetto · " + first.shortTitle() + "] " + body;
                int w = AiContextTextSplitter.wordCount(text) + 4;
                if (words + w > maxWordsCap) {
                    return new AnnotationsAppendResult(words, blocksAdded, contributingDocIds);
                }
                out.append(text).append("\n");
                words += w;
                blocksAdded++;
                contributingDocIds.add(first.documentId());
            }
        }
        if (blocksAdded > 0) {
            out.append("\n");
        }
        return new AnnotationsAppendResult(words, blocksAdded, contributingDocIds);
    }

    private List<CrossSourceChunkRow> selectCrossSourceFtsChunks(
            UUID userId,
            List<UUID> documentIds,
            String query
    ) {
        if (documentIds.isEmpty() || query == null || query.isBlank()) {
            return List.of();
        }
        String placeholders = String.join(",", Collections.nCopies(documentIds.size(), "?"));
        int queryWordCount = AiContextTextSplitter.wordCount(query);
        List<CrossSourceChunkRow> results = new ArrayList<>();

        if (queryWordCount <= 6) {
            List<Object> args = new ArrayList<>();
            args.add(userId);
            args.addAll(documentIds);
            for (int i = 0; i < 6; i++) {
                args.add(query);
            }
            results.addAll(jdbcTemplate.query(
                    """
                    SELECT document_id, ordinal, unit_label, text, word_count
                    FROM document_chunks
                    WHERE user_id = ? AND document_id IN (%s)
                      AND (
                          tsv @@ websearch_to_tsquery('italian', ?)
                          OR tsv @@ websearch_to_tsquery('english', ?)
                          OR tsv @@ websearch_to_tsquery('simple', ?)
                      )
                    ORDER BY GREATEST(
                        ts_rank_cd(tsv, websearch_to_tsquery('italian', ?)),
                        ts_rank_cd(tsv, websearch_to_tsquery('english', ?)),
                        ts_rank_cd(tsv, websearch_to_tsquery('simple', ?))
                    ) DESC, ordinal ASC
                    LIMIT 24
                    """.formatted(placeholders),
                    (rs, rowNum) -> new CrossSourceChunkRow(
                            rs.getObject("document_id", UUID.class),
                            rs.getInt("ordinal"),
                            rs.getString("unit_label"),
                            rs.getString("text"),
                            rs.getInt("word_count")
                    ),
                    args.toArray()
            ));
        }

        if (results.size() < 6) {
            String orTsQuery = buildOrKeywordTsQuery(query);
            if (!orTsQuery.isEmpty()) {
                List<Object> args = new ArrayList<>();
                args.add(userId);
                args.addAll(documentIds);
                for (int i = 0; i < 6; i++) {
                    args.add(orTsQuery);
                }
                results.addAll(jdbcTemplate.query(
                        """
                        SELECT document_id, ordinal, unit_label, text, word_count
                        FROM document_chunks
                        WHERE user_id = ? AND document_id IN (%s)
                          AND (
                              tsv @@ to_tsquery('italian', ?)
                              OR tsv @@ to_tsquery('english', ?)
                              OR tsv @@ to_tsquery('simple', ?)
                          )
                        ORDER BY GREATEST(
                            ts_rank_cd(tsv, to_tsquery('italian', ?)),
                            ts_rank_cd(tsv, to_tsquery('english', ?)),
                            ts_rank_cd(tsv, to_tsquery('simple', ?))
                        ) DESC, ordinal ASC
                        LIMIT 24
                        """.formatted(placeholders),
                        (rs, rowNum) -> new CrossSourceChunkRow(
                                rs.getObject("document_id", UUID.class),
                                rs.getInt("ordinal"),
                                rs.getString("unit_label"),
                                rs.getString("text"),
                                rs.getInt("word_count")
                        ),
                        args.toArray()
                ));
            }
        }
        return results;
    }

    private List<ChunkRow> selectRelevantOrRepresentativeChunks(
            UUID userId,
            UUID documentId,
            String query,
            int wordBudget
    ) {
        Map<Integer, ChunkRow> selectedByOrdinal = new LinkedHashMap<>();
        int accumulatedWords = 0;

        if (query != null && !query.isBlank()) {
            // 1. Ricerca full-text diretta con websearch_to_tsquery solo per query brevi (<= 6 parole):
            // query lunghe (es. termini estratti dalla spiegazione Feynman) vanno in OR ordinato per ts_rank_cd (B5)
            int queryWordCount = AiContextTextSplitter.wordCount(query);
            if (queryWordCount <= 6) {
                List<ChunkRow> ftsHits = jdbcTemplate.query(
                        """
                        SELECT ordinal, unit_label, text, word_count
                        FROM document_chunks
                        WHERE user_id = ? AND document_id = ?
                          AND (
                              tsv @@ websearch_to_tsquery('italian', ?)
                              OR tsv @@ websearch_to_tsquery('english', ?)
                              OR tsv @@ websearch_to_tsquery('simple', ?)
                          )
                        ORDER BY GREATEST(
                            ts_rank_cd(tsv, websearch_to_tsquery('italian', ?)),
                            ts_rank_cd(tsv, websearch_to_tsquery('english', ?)),
                            ts_rank_cd(tsv, websearch_to_tsquery('simple', ?))
                        ) DESC, ordinal ASC
                        LIMIT 12
                        """,
                        (rs, rowNum) -> new ChunkRow(
                                rs.getInt("ordinal"),
                                rs.getString("unit_label"),
                                rs.getString("text"),
                                rs.getInt("word_count")
                        ),
                        userId,
                        documentId,
                        query,
                        query,
                        query,
                        query,
                        query,
                        query
                );
                for (ChunkRow hit : ftsHits) {
                    if (accumulatedWords + hit.wordCount() > wordBudget && !selectedByOrdinal.isEmpty()) {
                        break;
                    }
                    selectedByOrdinal.put(hit.ordinal(), hit);
                    accumulatedWords += hit.wordCount();
                }
            }

            // 2. Se la domanda discorsiva contiene molte parole e l'AND di websearch trova poco,
            // cerca in OR sulle parole significative (>= 4 caratteri)
            if (selectedByOrdinal.size() < 3 && accumulatedWords < wordBudget / 2) {
                String orTsQuery = buildOrKeywordTsQuery(query);
                if (!orTsQuery.isEmpty()) {
                    List<ChunkRow> orHits = jdbcTemplate.query(
                            """
                            SELECT ordinal, unit_label, text, word_count
                            FROM document_chunks
                            WHERE user_id = ? AND document_id = ?
                              AND (
                                  tsv @@ to_tsquery('italian', ?)
                                  OR tsv @@ to_tsquery('english', ?)
                                  OR tsv @@ to_tsquery('simple', ?)
                              )
                            ORDER BY GREATEST(
                                ts_rank_cd(tsv, to_tsquery('italian', ?)),
                                ts_rank_cd(tsv, to_tsquery('english', ?)),
                                ts_rank_cd(tsv, to_tsquery('simple', ?))
                            ) DESC, ordinal ASC
                            LIMIT 10
                            """,
                            (rs, rowNum) -> new ChunkRow(
                                    rs.getInt("ordinal"),
                                    rs.getString("unit_label"),
                                    rs.getString("text"),
                                    rs.getInt("word_count")
                            ),
                            userId,
                            documentId,
                            orTsQuery,
                            orTsQuery,
                            orTsQuery,
                            orTsQuery,
                            orTsQuery,
                            orTsQuery
                    );
                    for (ChunkRow hit : orHits) {
                        if (selectedByOrdinal.containsKey(hit.ordinal())) {
                            continue;
                        }
                        if (accumulatedWords + hit.wordCount() > wordBudget && !selectedByOrdinal.isEmpty()) {
                            break;
                        }
                        selectedByOrdinal.put(hit.ordinal(), hit);
                        accumulatedWords += hit.wordCount();
                    }
                }
            }
        }

        // 3. Completa con chunk rappresentativi distribuiti lungo il documento se c'è ancora budget
        if (accumulatedWords < wordBudget / 2) {
            List<ChunkRow> allMeta = jdbcTemplate.query(
                    """
                    SELECT ordinal, unit_label, text, word_count
                    FROM document_chunks
                    WHERE user_id = ? AND document_id = ?
                    ORDER BY ordinal ASC
                    LIMIT 120
                    """,
                    (rs, rowNum) -> new ChunkRow(
                            rs.getInt("ordinal"),
                            rs.getString("unit_label"),
                            rs.getString("text"),
                            rs.getInt("word_count")
                    ),
                    userId,
                    documentId
            );
            if (!allMeta.isEmpty()) {
                int step = Math.max(1, allMeta.size() / 8);
                for (int i = 0; i < allMeta.size(); i += step) {
                    ChunkRow row = allMeta.get(i);
                    if (selectedByOrdinal.containsKey(row.ordinal())) {
                        continue;
                    }
                    if (accumulatedWords + row.wordCount() > wordBudget && !selectedByOrdinal.isEmpty()) {
                        break;
                    }
                    selectedByOrdinal.put(row.ordinal(), row);
                    accumulatedWords += row.wordCount();
                }
            }
        }

        return selectedByOrdinal.values().stream()
                .sorted((a, b) -> Integer.compare(a.ordinal(), b.ordinal()))
                .toList();
    }

    public static String validateScopeMode(String raw) {
        return normalizeScopeMode(raw);
    }

    /**
     * Estrae fino a 16 termini significativi distribuiti lungo tutta la spiegazione Feynman
     * (e nell'eventuale focusPrompt), rimuovendo trattini/punteggiatura e stopword colloquiali IT+EN (B5).
     */
    public static String buildFeynmanRetrievalQuery(String focusPrompt, String studentExplanation) {
        Set<String> selected = new LinkedHashSet<>();
        if (focusPrompt != null && !focusPrompt.isBlank()) {
            for (String token : extractInformativeTokens(focusPrompt)) {
                if (selected.size() >= 4) {
                    break;
                }
                selected.add(token);
            }
        }
        List<String> explanationTokens = extractInformativeTokens(studentExplanation);
        int remainingSlots = MAX_OR_KEYWORDS - selected.size();
        if (explanationTokens.size() <= remainingSlots) {
            for (String token : explanationTokens) {
                if (selected.size() >= MAX_OR_KEYWORDS) {
                    break;
                }
                selected.add(token);
            }
        } else if (remainingSlots > 0) {
            // Campiona uniformemente lungo tutta la spiegazione così da coprire anche gli ultimi paragrafi
            double step = (double) (explanationTokens.size() - 1) / Math.max(1, remainingSlots - 1);
            for (int i = 0; i < remainingSlots && selected.size() < MAX_OR_KEYWORDS; i++) {
                int idx = Math.min(explanationTokens.size() - 1, (int) Math.round(i * step));
                selected.add(explanationTokens.get(idx));
            }
            for (String token : explanationTokens) {
                if (selected.size() >= MAX_OR_KEYWORDS) {
                    break;
                }
                selected.add(token);
            }
        }
        String joined = String.join(" ", selected);
        return joined.length() <= 320 ? joined : joined.substring(0, 320).trim();
    }

    private static List<String> extractInformativeTokens(String raw) {
        if (raw == null || raw.isBlank()) {
            return List.of();
        }
        Set<String> primary = new LinkedHashSet<>();
        Set<String> fallback = new LinkedHashSet<>();
        for (String token : TOKEN_SPLIT.split(raw.toLowerCase(Locale.ROOT))) {
            if (token.length() < 4) {
                continue;
            }
            fallback.add(token);
            if (!CONVERSATIONAL_STOPWORDS.contains(token)) {
                primary.add(token);
            }
        }
        return new ArrayList<>(primary.isEmpty() ? fallback : primary);
    }

    static String buildOrKeywordTsQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return "";
        }
        List<String> tokens = extractInformativeTokens(rawQuery);
        Set<String> terms = new LinkedHashSet<>();
        for (String token : tokens) {
            if (terms.size() >= MAX_OR_KEYWORDS) {
                break;
            }
            terms.add(token);
        }
        return String.join(" | ", terms);
    }

    static UUID resolveDocumentFromCitation(String citation, List<IndexedSource> sources) {
        if (sources == null || sources.isEmpty()) {
            return null;
        }
        if (citation != null && !citation.isBlank()) {
            Matcher m = SOURCE_INDEX_PATTERN.matcher(citation);
            if (m.find()) {
                int idx = Integer.parseInt(m.group(1));
                for (IndexedSource s : sources) {
                    if (s.index() == idx) {
                        return s.documentId();
                    }
                }
            }
            String lower = citation.toLowerCase(Locale.ROOT);
            for (IndexedSource s : sources) {
                if (lower.contains(s.shortTitle().toLowerCase(Locale.ROOT))
                        || lower.contains(s.title().toLowerCase(Locale.ROOT))) {
                    return s.documentId();
                }
            }
        }
        return sources.getFirst().documentId();
    }

    private ProjectMetaRow requireOwnedProjectMeta(UUID userId, UUID projectId) {
        List<ProjectMetaRow> rows = jdbcTemplate.query(
                "SELECT id, title FROM study_projects WHERE id = ? AND user_id = ?",
                (rs, rowNum) -> new ProjectMetaRow(
                        rs.getObject("id", UUID.class),
                        rs.getString("title")
                ),
                projectId,
                userId
        );
        if (rows.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.NOT_FOUND,
                    "project-not-found",
                    "Progetto non trovato",
                    "Il progetto richiesto non esiste nel tuo account."
            );
        }
        return rows.getFirst();
    }

    private static String normalizeScopeMode(String raw) {
        if (raw == null) {
            return "project_sources";
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        if ("project_highlights".equals(norm)) {
            return "project_highlights";
        }
        if ("project_sources".equals(norm)) {
            return "project_sources";
        }
        throw new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-range-mode",
                "Ambito progetto non valido",
                "Specifica project_sources oppure project_highlights."
        );
    }

    private static String formatSourceMarker(IndexedSource src, String unitLabel) {
        return "[S" + src.index() + " · " + src.shortTitle() + ", " + unitLabel + "]";
    }

    private static String defaultUnitForKind(String renderKind) {
        if ("media".equalsIgnoreCase(renderKind)) {
            return "00:00";
        }
        if ("ebook".equalsIgnoreCase(renderKind)) {
            return "§ 1";
        }
        return "p. 1";
    }

    private static String compactUnitLabel(Map<String, Object> locator, String renderKind) {
        String label = CardService.describeLocatorLabel(locator);
        if (label.startsWith("Pagina ")) {
            return "p. " + label.substring("Pagina ".length());
        }
        if (label.startsWith("Capitolo ")) {
            return "§ " + label.substring("Capitolo ".length());
        }
        if (!label.isBlank()) {
            return label;
        }
        return defaultUnitForKind(renderKind);
    }

    private static String shortenTitle(String title) {
        if (title == null || title.isBlank()) {
            return "Fonte";
        }
        String clean = title.replace('[', '(').replace(']', ')').replaceAll("\\s+", " ").trim();
        return clean.length() <= 42 ? clean : clean.substring(0, 42).trim() + "…";
    }

    private Map<String, Object> parseJsonMap(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        try {
            return objectMapper.readValue(json, MAP_TYPE);
        } catch (Exception ex) {
            return Map.of();
        }
    }
}
