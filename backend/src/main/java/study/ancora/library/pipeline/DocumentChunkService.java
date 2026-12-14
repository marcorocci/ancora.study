package study.ancora.library.pipeline;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.parser.Parser;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import study.ancora.library.DocumentEntity;
import study.ancora.storage.StorageProperties;

/**
 * Estrae e indicizza i passaggi per pagina/sezione/blocco temporale in {@code document_chunks}
 * con indice full-text per lingua (ADR 0003, F-112, F-114, NF-12, NF-34).
 * Include il backfill idempotente per i documenti già presenti in libreria prima della Fase 10.
 */
@Service
public class DocumentChunkService {

    private static final Logger log = LoggerFactory.getLogger(DocumentChunkService.class);
    private static final int MAX_WORDS_PER_CHUNK = 400;
    private static final long MEDIA_BLOCK_MAX_MS = 90_000L;
    private static final int MEDIA_BLOCK_MAX_WORDS = 260;
    private static final Pattern INLINE_PAGE_MARKER =
            Pattern.compile("\\[(?:p\\.|pag\\.)\\s*(\\d+)]", Pattern.CASE_INSENSITIVE);

    public record ChunkSeed(
            int unitIndex,
            String unitLabel,
            Map<String, Object> locator,
            String text,
            int wordCount
    ) {
    }

    private record TranscriptSegRow(long startMs, long endMs, String text) {
    }

    private final JdbcTemplate jdbcTemplate;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public DocumentChunkService(
            JdbcTemplate jdbcTemplate,
            S3Client s3Client,
            StorageProperties storageProperties,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional
    public void indexRenderedFile(
            UUID userId,
            UUID documentId,
            String renderKind,
            String renderExtension,
            Path renderedFile,
            String fallbackText,
            String searchConfig
    ) {
        List<ChunkSeed> seeds;
        if ("pdf".equalsIgnoreCase(renderKind) && renderedFile != null && Files.exists(renderedFile)) {
            seeds = extractPdfChunks(renderedFile, fallbackText);
        } else {
            seeds = extractEpubOrFallbackChunks(renderedFile, renderExtension, fallbackText, renderKind);
        }
        replaceDocumentChunks(userId, documentId, searchConfig, seeds);
    }

    @Transactional
    public void indexSampleChunks(UUID userId, UUID documentId, String searchConfig, List<ChunkSeed> seeds) {
        replaceDocumentChunks(userId, documentId, searchConfig, seeds);
    }

    @Transactional
    public void indexMediaTranscriptChunks(UUID userId, UUID documentId, String searchConfig) {
        List<TranscriptSegRow> segments = jdbcTemplate.query(
                """
                SELECT start_ms, end_ms, text
                FROM transcript_segments
                WHERE user_id = ? AND document_id = ?
                ORDER BY idx ASC
                """,
                (rs, rowNum) -> new TranscriptSegRow(
                        rs.getLong("start_ms"),
                        rs.getLong("end_ms"),
                        rs.getString("text")
                ),
                userId,
                documentId
        );

        List<ChunkSeed> seeds = new ArrayList<>();
        StringBuilder buf = new StringBuilder();
        long blockStartMs = -1L;
        long blockEndMs = 0L;
        int wordsInBlock = 0;

        for (TranscriptSegRow seg : segments) {
            String clean = normalizeWhitespace(seg.text());
            if (clean.isEmpty()) {
                continue;
            }
            int segWords = countWords(clean);
            if (blockStartMs < 0L) {
                blockStartMs = Math.max(0L, seg.startMs());
            }
            boolean timeExceeded = (seg.endMs() - blockStartMs) > MEDIA_BLOCK_MAX_MS && wordsInBlock >= 40;
            boolean wordsExceeded = (wordsInBlock + segWords) > MEDIA_BLOCK_MAX_WORDS && wordsInBlock > 0;
            if (timeExceeded || wordsExceeded) {
                seeds.add(buildMediaSeed(blockStartMs, blockEndMs, buf.toString(), wordsInBlock));
                buf.setLength(0);
                blockStartMs = Math.max(0L, seg.startMs());
                wordsInBlock = 0;
            }
            if (!buf.isEmpty()) {
                buf.append(' ');
            }
            buf.append(clean);
            blockEndMs = Math.max(blockStartMs, seg.endMs());
            wordsInBlock += segWords;
        }

        if (!buf.isEmpty() && blockStartMs >= 0L) {
            seeds.add(buildMediaSeed(blockStartMs, blockEndMs, buf.toString(), wordsInBlock));
        }

        replaceDocumentChunks(userId, documentId, searchConfig, seeds);
    }

    /**
     * Backfill idempotente: se un documento {@code ready} non ha ancora righe in {@code document_chunks},
     * lo indicizza una sola volta leggendo da Garage S3 (o dal testo/trascrizione già in DB come fallback).
     */
    @Transactional
    public void ensureDocumentIndexed(DocumentEntity doc) {
        if (doc == null || !"ready".equalsIgnoreCase(doc.getStatus())) {
            return;
        }
        Boolean alreadyIndexed = jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM document_chunks WHERE document_id = ? AND user_id = ?)",
                Boolean.class,
                doc.getId(),
                doc.getUserId()
        );
        if (Boolean.TRUE.equals(alreadyIndexed)) {
            return;
        }

        String searchConfig = doc.getSearchConfig() != null ? doc.getSearchConfig() : "simple";
        if ("media".equalsIgnoreCase(doc.getRenderKind())) {
            indexMediaTranscriptChunks(doc.getUserId(), doc.getId(), searchConfig);
            Boolean mediaHasChunks = jdbcTemplate.queryForObject(
                    "SELECT EXISTS (SELECT 1 FROM document_chunks WHERE document_id = ? AND user_id = ?)",
                    Boolean.class,
                    doc.getId(),
                    doc.getUserId()
            );
            if (!Boolean.TRUE.equals(mediaHasChunks) && doc.getExtractedText() != null && !doc.getExtractedText().isBlank()) {
                List<ChunkSeed> fallbackSeeds = buildFallbackSeedsFromText(doc.getExtractedText(), "media");
                replaceDocumentChunks(doc.getUserId(), doc.getId(), searchConfig, fallbackSeeds);
            }
            return;
        }

        Path tempFile = null;
        try {
            if (doc.getRenderKey() != null && !doc.getRenderKey().isBlank()) {
                String ext = extractExtension(doc.getRenderKey(), doc.getRenderKind());
                tempFile = Files.createTempFile("ancora-backfill-" + doc.getId(), "." + ext);
                s3Client.getObject(
                        GetObjectRequest.builder()
                                .bucket(storageProperties.bucket())
                                .key(doc.getRenderKey())
                                .build(),
                        ResponseTransformer.toFile(tempFile)
                );
                indexRenderedFile(
                        doc.getUserId(),
                        doc.getId(),
                        doc.getRenderKind(),
                        ext,
                        tempFile,
                        doc.getExtractedText(),
                        searchConfig
                );
                return;
            }
        } catch (Exception ex) {
            log.debug("Backfill S3 non disponibile per documentId={}, uso fallback extracted_text ({})",
                    doc.getId(), ex.getClass().getSimpleName());
        } finally {
            if (tempFile != null) {
                try {
                    Files.deleteIfExists(tempFile);
                } catch (Exception ignored) {
                }
            }
        }

        if (doc.getExtractedText() != null && !doc.getExtractedText().isBlank()) {
            List<ChunkSeed> fallbackSeeds = buildFallbackSeedsFromText(doc.getExtractedText(), doc.getRenderKind());
            replaceDocumentChunks(doc.getUserId(), doc.getId(), searchConfig, fallbackSeeds);
        }
    }

    private List<ChunkSeed> extractPdfChunks(Path pdfFile, String fallbackText) {
        List<ChunkSeed> seeds = new ArrayList<>();
        try (PDDocument pdf = Loader.loadPDF(pdfFile.toFile())) {
            int totalPages = pdf.getNumberOfPages();
            PDFTextStripper stripper = new PDFTextStripper();
            for (int page = 1; page <= totalPages; page++) {
                stripper.setStartPage(page);
                stripper.setEndPage(page);
                String pageText = normalizeWhitespace(stripper.getText(pdf));
                if (pageText.isEmpty()) {
                    continue;
                }
                Map<String, Object> locator = Map.of("kind", "pdf", "page", page);
                String label = "p. " + page;
                for (String piece : splitByWords(pageText, MAX_WORDS_PER_CHUNK)) {
                    int wc = countWords(piece);
                    if (wc > 0) {
                        seeds.add(new ChunkSeed(page, label, locator, piece, wc));
                    }
                }
            }
        } catch (Exception ex) {
            log.warn("Impossibile estrarre chunk PDF pagina per pagina ({}), uso fallback", ex.getClass().getSimpleName());
        }
        if (seeds.isEmpty() && fallbackText != null && !fallbackText.isBlank()) {
            return buildFallbackSeedsFromText(fallbackText, "pdf");
        }
        return seeds;
    }

    private List<ChunkSeed> extractEpubOrFallbackChunks(
            Path renderFile,
            String renderExtension,
            String fallbackText,
            String renderKind
    ) {
        List<ChunkSeed> seeds = new ArrayList<>();
        if ("epub".equalsIgnoreCase(renderExtension) && renderFile != null && Files.exists(renderFile)) {
            try (ZipFile zip = new ZipFile(renderFile.toFile())) {
                ZipEntry container = zip.getEntry("META-INF/container.xml");
                String opfPath = null;
                if (container != null) {
                    try (InputStream is = zip.getInputStream(container)) {
                        Document doc = Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                        Element root = doc.selectFirst("rootfile");
                        if (root != null) {
                            opfPath = root.attr("full-path");
                        }
                    }
                }
                if (opfPath != null && zip.getEntry(opfPath) != null) {
                    int slash = opfPath.lastIndexOf('/');
                    String opfDir = slash >= 0 ? opfPath.substring(0, slash + 1) : "";
                    List<String> spineHrefs = new ArrayList<>();
                    try (InputStream is = zip.getInputStream(zip.getEntry(opfPath))) {
                        Document opf = Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                        Map<String, String> manifest = new LinkedHashMap<>();
                        for (Element item : opf.select("manifest > item, item")) {
                            String id = item.attr("id");
                            String href = item.attr("href");
                            if (!id.isBlank() && !href.isBlank()) {
                                manifest.put(id, href);
                            }
                        }
                        for (Element itemref : opf.select("spine > itemref, itemref")) {
                            String href = manifest.get(itemref.attr("idref"));
                            if (href != null) {
                                spineHrefs.add(opfDir + href);
                            }
                        }
                    }

                    int sectionIdx = 0;
                    for (String entryPath : spineHrefs) {
                        ZipEntry chapEntry = zip.getEntry(entryPath);
                        if (chapEntry == null) {
                            continue;
                        }
                        sectionIdx++;
                        try (InputStream chapIn = zip.getInputStream(chapEntry)) {
                            Document html = Jsoup.parse(chapIn, StandardCharsets.UTF_8.name(), "");
                            String sectionText = normalizeWhitespace(html.text());
                            if (sectionText.isEmpty()) {
                                continue;
                            }
                            Map<String, Object> locator = Map.of("kind", "ebook", "section", sectionIdx);
                            String label = "§ " + sectionIdx;
                            for (String piece : splitByWords(sectionText, MAX_WORDS_PER_CHUNK)) {
                                int wc = countWords(piece);
                                if (wc > 0) {
                                    seeds.add(new ChunkSeed(sectionIdx, label, locator, piece, wc));
                                }
                            }
                        }
                    }
                }
            } catch (Exception ex) {
                log.warn("Impossibile estrarre chunk EPUB per sezione ({}), uso fallback", ex.getClass().getSimpleName());
            }
        }

        if (seeds.isEmpty() && fallbackText != null && !fallbackText.isBlank()) {
            return buildFallbackSeedsFromText(fallbackText, renderKind);
        }
        return seeds;
    }

    List<ChunkSeed> buildFallbackSeedsFromText(String rawText, String renderKind) {
        List<ChunkSeed> seeds = new ArrayList<>();
        String normalized = rawText == null ? "" : rawText.trim();
        if (normalized.isEmpty()) {
            return seeds;
        }

        // Se il testo contiene marcatori [p. X] espliciti, preserva i numeri di pagina reali
        Matcher pageMatcher = INLINE_PAGE_MARKER.matcher(normalized);
        if ("pdf".equalsIgnoreCase(renderKind) && pageMatcher.find()) {
            pageMatcher.reset();
            List<int[]> spans = new ArrayList<>();
            List<Integer> pages = new ArrayList<>();
            while (pageMatcher.find()) {
                spans.add(new int[]{pageMatcher.start(), pageMatcher.end()});
                pages.add(Math.max(1, Integer.parseInt(pageMatcher.group(1))));
            }
            for (int i = 0; i < spans.size(); i++) {
                int contentStart = spans.get(i)[1];
                int contentEnd = (i + 1 < spans.size()) ? spans.get(i + 1)[0] : normalized.length();
                int page = pages.get(i);
                String body = normalizeWhitespace(normalized.substring(contentStart, contentEnd));
                if (body.isEmpty()) {
                    continue;
                }
                Map<String, Object> locator = Map.of("kind", "pdf", "page", page);
                for (String piece : splitByWords(body, MAX_WORDS_PER_CHUNK)) {
                    int wc = countWords(piece);
                    if (wc > 0) {
                        seeds.add(new ChunkSeed(page, "p. " + page, locator, piece, wc));
                    }
                }
            }
            if (!seeds.isEmpty()) {
                return seeds;
            }
        }

        List<String> blocks = splitByWords(normalizeWhitespace(normalized), MAX_WORDS_PER_CHUNK);
        for (int i = 0; i < blocks.size(); i++) {
            String piece = blocks.get(i);
            int wc = countWords(piece);
            if (wc == 0) {
                continue;
            }
            int unit = i + 1;
            if ("media".equalsIgnoreCase(renderKind)) {
                long startMs = i * 60_000L;
                seeds.add(buildMediaSeed(startMs, startMs + 60_000L, piece, wc));
            } else if ("ebook".equalsIgnoreCase(renderKind)) {
                seeds.add(new ChunkSeed(unit, "§ " + unit, Map.of("kind", "ebook", "section", unit), piece, wc));
            } else {
                seeds.add(new ChunkSeed(unit, "p. " + unit, Map.of("kind", "pdf", "page", unit), piece, wc));
            }
        }
        return seeds;
    }

    private void replaceDocumentChunks(
            UUID userId,
            UUID documentId,
            String rawSearchConfig,
            List<ChunkSeed> seeds
    ) {
        String searchConfig = normalizeSearchConfig(rawSearchConfig);
        jdbcTemplate.update(
                "DELETE FROM document_chunks WHERE document_id = ? AND user_id = ?",
                documentId,
                userId
        );
        if (seeds == null || seeds.isEmpty()) {
            return;
        }

        Timestamp nowTs = Timestamp.from(Instant.now(clock));
        List<Object[]> batchArgs = new ArrayList<>(seeds.size());
        for (int ordinal = 0; ordinal < seeds.size(); ordinal++) {
            ChunkSeed seed = seeds.get(ordinal);
            batchArgs.add(new Object[]{
                    UUID.randomUUID(),
                    userId,
                    documentId,
                    ordinal,
                    seed.unitIndex(),
                    seed.unitLabel(),
                    toJson(seed.locator()),
                    seed.text(),
                    seed.wordCount(),
                    searchConfig,
                    nowTs
            });
        }

        jdbcTemplate.batchUpdate(
                """
                INSERT INTO document_chunks (
                    id, user_id, document_id, ordinal, unit_index, unit_label,
                    locator, text, word_count, search_config, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, ?)
                """,
                batchArgs
        );
        log.info("Indexed document chunks documentId={} chunks={}", documentId, batchArgs.size());
    }

    private ChunkSeed buildMediaSeed(long startMs, long endMs, String text, int wordCount) {
        int sec = (int) Math.max(0L, startMs / 1000L);
        String label = formatDurationLabel(sec);
        Map<String, Object> locator = new LinkedHashMap<>();
        locator.put("kind", "media");
        locator.put("start_ms", startMs);
        locator.put("end_ms", Math.max(startMs, endMs));
        return new ChunkSeed(sec, label, locator, text, wordCount);
    }

    private static String formatDurationLabel(int totalSeconds) {
        int hrs = totalSeconds / 3600;
        int mins = (totalSeconds % 3600) / 60;
        int secs = totalSeconds % 60;
        if (hrs > 0) {
            return "%d:%02d:%02d".formatted(hrs, mins, secs);
        }
        return "%02d:%02d".formatted(mins, secs);
    }

    private static List<String> splitByWords(String text, int maxWords) {
        if (text == null || text.isBlank()) {
            return List.of();
        }
        String[] words = text.trim().split("\\s+");
        if (words.length <= maxWords) {
            return List.of(text.trim());
        }
        List<String> slices = new ArrayList<>();
        int idx = 0;
        while (idx < words.length) {
            int end = Math.min(words.length, idx + maxWords);
            StringBuilder sb = new StringBuilder();
            for (int j = idx; j < end; j++) {
                if (j > idx) {
                    sb.append(' ');
                }
                sb.append(words[j]);
            }
            slices.add(sb.toString());
            idx = end;
        }
        return slices;
    }

    private static int countWords(String text) {
        if (text == null || text.isBlank()) {
            return 0;
        }
        return text.trim().split("\\s+").length;
    }

    private static String normalizeWhitespace(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.replace('\u0000', ' ').replaceAll("\\s+", " ").trim();
    }

    private static String normalizeSearchConfig(String cfg) {
        if (cfg == null) {
            return "simple";
        }
        return switch (cfg.trim().toLowerCase(Locale.ROOT)) {
            case "italian" -> "italian";
            case "english" -> "english";
            default -> "simple";
        };
    }

    private static String extractExtension(String key, String renderKind) {
        int dot = key.lastIndexOf('.');
        if (dot >= 0 && dot < key.length() - 1) {
            return key.substring(dot + 1).toLowerCase(Locale.ROOT);
        }
        return "pdf".equalsIgnoreCase(renderKind) ? "pdf" : "epub";
    }

    private String toJson(Map<String, Object> map) {
        try {
            return objectMapper.writeValueAsString(map);
        } catch (JsonProcessingException ex) {
            return "{}";
        }
    }
}
