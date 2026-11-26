package study.ancora.study;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.text.Normalizer;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.common.error.ApiProblemException;
import study.ancora.system.AppProperties;

/**
 * Esportazione delle flashcard verso Anki Desktop / AnkiDroid / AnkiMobile
 * sia in formato pacchetto nativo {@code .apkg} (ZIP con SQLite {@code collection.anki2} v11 + {@code media})
 * sia in formato {@code .tsv} con direttive native Anki 2.1.54+ (ADR 0004, F-123, F-124).
 *
 * Supporta filtro per libro, {@code #tag}, Progetto di studio o intera libreria,
 * preservando carte {@code qa} (Ancora Basic) e {@code cloze} (Ancora Cloze),
 * citazioni pagina/minuto, formule MathJax e GUID stabili anti-duplicazione.
 * Privacy NF-12: i testi delle carte non vengono mai loggati.
 */
@Service
public class AnkiExportService {

    private static final Logger log = LoggerFactory.getLogger(AnkiExportService.class);

    static final long MODEL_ID_BASIC = 1_701_202_600_001L;
    static final long MODEL_ID_CLOZE = 1_701_202_600_002L;
    private static final String FIELD_SEPARATOR = "\u001f";

    private static final Pattern CLOZE_TOKEN_PATTERN =
            Pattern.compile("\\{\\{(?:c(\\d+)::)?([^{}]+?)\\}\\}", Pattern.CASE_INSENSITIVE);
    private static final Pattern EXPLICIT_CLOZE_NUM_PATTERN =
            Pattern.compile("\\{\\{c(\\d+)::", Pattern.CASE_INSENSITIVE);
    private static final Pattern DISPLAY_MATH_PATTERN =
            Pattern.compile("\\$\\$([\\s\\S]+?)\\$\\$");
    private static final Pattern INLINE_MATH_PATTERN =
            Pattern.compile("(?<!\\\\)(?<!\\$)\\$([^$\\n]+?)\\$(?!\\$)");
    private static final Pattern CURRENCY_PROSE_PATTERN =
            Pattern.compile("^\\d+(?:[.,]\\d+)?\\s+\\p{L}+");
    private static final Pattern MATH_SYMBOL_PATTERN =
            Pattern.compile("[\\\\_^\\[\\]{}=<>+\\-*/()]");
    private static final Pattern HTML_TAG_PATTERN =
            Pattern.compile("<[^>]*>");

    private static final String ANKI_CARD_CSS = """
            .card {
              font-family: Georgia, "Noto Serif", serif;
              font-size: 18px;
              line-height: 1.55;
              color: #1E2228;
              background-color: #FAF8F3;
              text-align: left;
              padding: 18px;
              max-width: 680px;
              margin: 0 auto;
            }
            .nightMode.card, .nightMode .card {
              color: #E7E3DA;
              background-color: #121417;
            }
            .cloze {
              font-weight: 700;
              color: #1F3A5F;
            }
            .nightMode .cloze {
              color: #8FB3E0;
            }
            .ancora-meta {
              margin-top: 14px;
              font-family: system-ui, -apple-system, sans-serif;
              font-size: 12px;
              color: #5B6470;
            }
            .nightMode .ancora-meta {
              color: #A3ACB7;
            }
            .ancora-quote {
              margin: 14px 0 0;
              padding: 8px 12px;
              border-left: 3px solid #D99B26;
              font-size: 14px;
              color: #4A515C;
              background: rgba(217, 155, 38, 0.08);
              border-radius: 4px;
            }
            .nightMode .ancora-quote {
              color: #C7C3B9;
              background: rgba(242, 181, 68, 0.12);
            }
            .ancora-link {
              margin-top: 12px;
              font-family: system-ui, -apple-system, sans-serif;
              font-size: 12px;
            }
            .ancora-link a {
              color: #1F3A5F;
              text-decoration: none;
              font-weight: 600;
            }
            .nightMode .ancora-link a {
              color: #8FB3E0;
            }
            """;

    public record AnkiExportFile(
            String filename,
            String contentType,
            byte[] bytes,
            int cardCount
    ) {
    }

    private record PreparedCard(
            UUID id,
            String guid,
            boolean isCloze,
            String deckName,
            String frontHtml,
            String backHtml,
            String sourceLabel,
            String quoteHtml,
            String ancoraUrl,
            String sortFieldPlain,
            List<Integer> clozeOrdinals,
            List<String> tags
    ) {
    }

    private final CardService cardService;
    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final AppProperties appProperties;
    private final Clock clock;

    public AnkiExportService(
            CardService cardService,
            JdbcTemplate jdbcTemplate,
            ObjectMapper objectMapper,
            AppProperties appProperties,
            Clock clock
    ) {
        this.cardService = cardService;
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
        this.appProperties = appProperties;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public AnkiExportFile exportCards(
            UUID userId,
            String rawFormat,
            UUID documentId,
            UUID tagId,
            UUID projectId
    ) {
        String format = normalizeFormat(rawFormat);
        List<StudyDtos.CardResponse> cards = cardService.listCards(userId, documentId, tagId, projectId);
        if (cards.isEmpty()) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "no-cards-to-export",
                    "Nessuna flashcard da esportare",
                    "Non ci sono flashcard attive per il filtro selezionato."
            );
        }

        String scopeDocumentTitle = documentId != null ? cards.getFirst().documentTitle() : null;
        String scopeTagName = tagId != null ? loadTagName(userId, tagId) : null;
        String scopeProjectTitle = projectId != null ? loadProjectTitle(userId, projectId) : null;

        List<UUID> docIds = cards.stream().map(StudyDtos.CardResponse::documentId).distinct().toList();
        Map<UUID, List<String>> tagsByDoc = loadTagNamesByDocument(userId, docIds);

        List<PreparedCard> prepared = new ArrayList<>(cards.size());
        for (StudyDtos.CardResponse card : cards) {
            prepared.add(prepareCard(
                    card,
                    tagsByDoc.getOrDefault(card.documentId(), List.of()),
                    scopeTagName,
                    scopeProjectTitle
            ));
        }

        String baseSlug = buildBaseFilename(scopeDocumentTitle, scopeTagName, scopeProjectTitle);
        byte[] bytes;
        String contentType;
        String extension;
        if ("tsv".equals(format)) {
            bytes = buildTsv(prepared);
            contentType = "text/tab-separated-values; charset=UTF-8";
            extension = "tsv";
        } else {
            bytes = buildApkg(prepared);
            contentType = "application/octet-stream";
            extension = "apkg";
        }

        log.info("Exported Anki cards userId={} format={} count={}", userId, format, prepared.size());
        return new AnkiExportFile(baseSlug + "." + extension, contentType, bytes, prepared.size());
    }

    private PreparedCard prepareCard(
            StudyDtos.CardResponse card,
            List<String> docTags,
            String scopeTagName,
            String scopeProjectTitle
    ) {
        String deckName = buildDeckName(card.documentTitle(), scopeTagName, scopeProjectTitle);
        String sourceLabel = buildSourceLabel(card.documentTitle(), card.locationLabel());
        String ancoraUrl = buildAncoraReaderUrl(card);

        boolean isCloze = "cloze".equalsIgnoreCase(card.type());
        String frontHtml;
        String backHtml;
        String sortFieldPlain;
        List<Integer> clozeOrdinals = List.of(0);

        if (isCloze) {
            String normalizedCloze = normalizeClozeSyntax(card.front(), card.back());
            List<Integer> detectedOrdinals = extractClozeOrdinals(normalizedCloze);
            if (detectedOrdinals.isEmpty()) {
                // Fallback sicuro a Basic se la carta cloze non contiene marcatori validi
                isCloze = false;
                frontHtml = formatRichTextForAnki(card.front());
                backHtml = formatRichTextForAnki(card.back());
                sortFieldPlain = stripHtml(frontHtml);
            } else {
                frontHtml = formatRichTextForAnki(normalizedCloze);
                String extra = buildClozeExtra(card.back(), card.originQuote());
                backHtml = formatRichTextForAnki(extra);
                sortFieldPlain = stripHtml(frontHtml);
                clozeOrdinals = detectedOrdinals;
            }
        } else {
            frontHtml = formatRichTextForAnki(card.front());
            backHtml = formatRichTextForAnki(card.back());
            sortFieldPlain = stripHtml(frontHtml);
        }

        String quoteHtml = (!isCloze && card.originQuote() != null && !card.originQuote().isBlank())
                ? formatRichTextForAnki(card.originQuote())
                : "";

        LinkedHashSet<String> ankiTags = new LinkedHashSet<>();
        ankiTags.add("ancora");
        for (String tag : docTags) {
            String safeTag = sanitizeAnkiTag(tag);
            if (!safeTag.isEmpty()) {
                ankiTags.add(safeTag);
            }
        }
        if (scopeProjectTitle != null && !scopeProjectTitle.isBlank()) {
            String safeProj = sanitizeAnkiTag(scopeProjectTitle);
            if (!safeProj.isEmpty()) {
                ankiTags.add("progetto::" + safeProj);
            }
        }

        return new PreparedCard(
                card.id(),
                deterministicGuid(card.id()),
                isCloze,
                deckName,
                frontHtml,
                backHtml,
                sourceLabel,
                quoteHtml,
                ancoraUrl,
                sortFieldPlain,
                clozeOrdinals,
                List.copyOf(ankiTags)
        );
    }

    private byte[] buildTsv(List<PreparedCard> cards) {
        StringBuilder sb = new StringBuilder();
        sb.append("#separator:tab\n");
        sb.append("#html:true\n");
        sb.append("#notetype column:1\n");
        sb.append("#deck column:2\n");
        sb.append("#tags column:6\n");

        for (PreparedCard c : cards) {
            String noteType = c.isCloze() ? "Cloze" : "Basic";
            String backWithContext = c.backHtml();
            if (!c.quoteHtml().isEmpty()) {
                backWithContext = backWithContext + "<br><br><blockquote>" + c.quoteHtml() + "</blockquote>";
            }
            String sourceCell = escapeHtml(c.sourceLabel());
            if (!c.ancoraUrl().isEmpty()) {
                sourceCell = sourceCell + " — <a href=\"" + escapeHtml(c.ancoraUrl()) + "\">Ancora</a>";
            }
            sb.append(sanitizeTsvField(noteType)).append('\t')
                    .append(sanitizeTsvField(c.deckName())).append('\t')
                    .append(sanitizeTsvField(c.frontHtml())).append('\t')
                    .append(sanitizeTsvField(backWithContext)).append('\t')
                    .append(sanitizeTsvField(sourceCell)).append('\t')
                    .append(sanitizeTsvField(String.join(" ", c.tags())))
                    .append('\n');
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    private byte[] buildApkg(List<PreparedCard> cards) {
        Path tempDb = null;
        try {
            tempDb = Files.createTempFile("ancora-anki-", ".anki2");
            Files.deleteIfExists(tempDb);

            Instant now = Instant.now(clock);
            long nowSec = now.getEpochSecond();
            long nowMs = now.toEpochMilli();

            Map<String, Long> deckIdsByName = new LinkedHashMap<>();
            for (PreparedCard c : cards) {
                deckIdsByName.computeIfAbsent(c.deckName(), AnkiExportService::deterministicDeckId);
            }
            long primaryDeckId = deckIdsByName.values().iterator().next();

            String modelsJson = objectMapper.writeValueAsString(buildAnkiModels(primaryDeckId, nowSec));
            String decksJson = objectMapper.writeValueAsString(buildAnkiDecks(deckIdsByName, nowSec));
            String dconfJson = objectMapper.writeValueAsString(buildDefaultDeckConf());
            String confJson = objectMapper.writeValueAsString(buildCollectionConf(primaryDeckId));

            try (Connection conn = DriverManager.getConnection("jdbc:sqlite:" + tempDb.toAbsolutePath())) {
                conn.setAutoCommit(false);
                try (Statement st = conn.createStatement()) {
                    st.execute("""
                            CREATE TABLE col (
                                id      integer primary key,
                                crt     integer not null,
                                mod     integer not null,
                                scm     integer not null,
                                ver     integer not null,
                                dty     integer not null,
                                usn     integer not null,
                                ls      integer not null,
                                conf    text not null,
                                models  text not null,
                                decks   text not null,
                                dconf   text not null,
                                tags    text not null
                            )""");
                    st.execute("""
                            CREATE TABLE notes (
                                id      integer primary key,
                                guid    text not null,
                                mid     integer not null,
                                mod     integer not null,
                                usn     integer not null,
                                tags    text not null,
                                flds    text not null,
                                sfld    text not null,
                                csum    integer not null,
                                flags   integer not null,
                                data    text not null
                            )""");
                    st.execute("""
                            CREATE TABLE cards (
                                id      integer primary key,
                                nid     integer not null,
                                did     integer not null,
                                ord     integer not null,
                                mod     integer not null,
                                usn     integer not null,
                                type    integer not null,
                                queue   integer not null,
                                due     integer not null,
                                ivl     integer not null,
                                factor  integer not null,
                                reps    integer not null,
                                lapses  integer not null,
                                left    integer not null,
                                odue    integer not null,
                                odid    integer not null,
                                flags   integer not null,
                                data    text not null
                            )""");
                    st.execute("""
                            CREATE TABLE revlog (
                                id      integer primary key,
                                cid     integer not null,
                                usn     integer not null,
                                ease    integer not null,
                                ivl     integer not null,
                                lastIvl integer not null,
                                factor  integer not null,
                                time    integer not null,
                                type    integer not null
                            )""");
                    st.execute("""
                            CREATE TABLE graves (
                                usn     integer not null,
                                oid     integer not null,
                                type    integer not null
                            )""");
                    st.execute("CREATE INDEX ix_notes_usn ON notes (usn)");
                    st.execute("CREATE INDEX ix_cards_usn ON cards (usn)");
                    st.execute("CREATE INDEX ix_revlog_usn ON revlog (usn)");
                    st.execute("CREATE INDEX ix_cards_nid ON cards (nid)");
                    st.execute("CREATE INDEX ix_cards_sched ON cards (did, queue, due)");
                    st.execute("CREATE INDEX ix_revlog_cid ON revlog (cid)");
                    st.execute("CREATE INDEX ix_notes_csum ON notes (csum)");
                }

                try (PreparedStatement colStmt = conn.prepareStatement("""
                        INSERT INTO col (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags)
                        VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')
                        """)) {
                    colStmt.setLong(1, nowSec);
                    colStmt.setLong(2, nowMs);
                    colStmt.setLong(3, nowMs);
                    colStmt.setString(4, confJson);
                    colStmt.setString(5, modelsJson);
                    colStmt.setString(6, decksJson);
                    colStmt.setString(7, dconfJson);
                    colStmt.executeUpdate();
                }

                long nextNoteId = nowMs;
                long nextCardId = nowMs + 100_000L;
                int dueOrder = 1;

                try (PreparedStatement noteStmt = conn.prepareStatement("""
                        INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
                        VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')
                        """);
                     PreparedStatement cardStmt = conn.prepareStatement("""
                        INSERT INTO cards (
                            id, nid, did, ord, mod, usn, type, queue, due,
                            ivl, factor, reps, lapses, left, odue, odid, flags, data
                        )
                        VALUES (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '{}')
                        """)) {
                    for (PreparedCard item : cards) {
                        long noteId = nextNoteId++;
                        long modelId = item.isCloze() ? MODEL_ID_CLOZE : MODEL_ID_BASIC;
                        long deckId = deckIdsByName.get(item.deckName());
                        String tagsField = item.tags().isEmpty()
                                ? ""
                                : " " + String.join(" ", item.tags()) + " ";

                        String flds;
                        if (item.isCloze()) {
                            flds = String.join(
                                    FIELD_SEPARATOR,
                                    item.frontHtml(),
                                    item.backHtml(),
                                    escapeHtml(item.sourceLabel()),
                                    escapeHtml(item.ancoraUrl())
                            );
                        } else {
                            flds = String.join(
                                    FIELD_SEPARATOR,
                                    item.frontHtml(),
                                    item.backHtml(),
                                    escapeHtml(item.sourceLabel()),
                                    item.quoteHtml(),
                                    escapeHtml(item.ancoraUrl())
                            );
                        }

                        noteStmt.setLong(1, noteId);
                        noteStmt.setString(2, item.guid());
                        noteStmt.setLong(3, modelId);
                        noteStmt.setLong(4, nowSec);
                        noteStmt.setString(5, tagsField);
                        noteStmt.setString(6, flds);
                        noteStmt.setString(7, item.sortFieldPlain());
                        noteStmt.setLong(8, ankiFieldChecksum(item.sortFieldPlain()));
                        noteStmt.addBatch();

                        for (int ord : item.clozeOrdinals()) {
                            cardStmt.setLong(1, nextCardId++);
                            cardStmt.setLong(2, noteId);
                            cardStmt.setLong(3, deckId);
                            cardStmt.setInt(4, ord);
                            cardStmt.setLong(5, nowSec);
                            cardStmt.setInt(6, dueOrder++);
                            cardStmt.addBatch();
                        }
                    }
                    noteStmt.executeBatch();
                    cardStmt.executeBatch();
                }

                conn.commit();
            }

            byte[] sqliteBytes = Files.readAllBytes(tempDb);
            try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
                 ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {
                zos.putNextEntry(new ZipEntry("collection.anki2"));
                zos.write(sqliteBytes);
                zos.closeEntry();

                zos.putNextEntry(new ZipEntry("media"));
                zos.write("{}".getBytes(StandardCharsets.UTF_8));
                zos.closeEntry();

                zos.finish();
                return baos.toByteArray();
            }
        } catch (Exception ex) {
            throw new IllegalStateException("Impossibile generare il pacchetto Anki .apkg", ex);
        } finally {
            if (tempDb != null) {
                try {
                    Files.deleteIfExists(tempDb);
                } catch (IOException ignored) {
                }
            }
        }
    }

    private Map<String, Object> buildAnkiModels(long defaultDeckId, long nowSec) {
        Map<String, Object> models = new LinkedHashMap<>();

        Map<String, Object> basic = new LinkedHashMap<>();
        basic.put("id", MODEL_ID_BASIC);
        basic.put("name", "Ancora Basic");
        basic.put("type", 0);
        basic.put("mod", nowSec);
        basic.put("usn", -1);
        basic.put("sortf", 0);
        basic.put("did", defaultDeckId);
        basic.put("tmpls", List.of(buildTemplate(
                "Card 1",
                "{{Front}}<div class=\"ancora-meta\">{{Source}}</div>",
                "{{FrontSide}}<hr id=\"answer\">{{Back}}"
                        + "{{#Quote}}<blockquote class=\"ancora-quote\">{{Quote}}</blockquote>{{/Quote}}"
                        + "{{#AncoraLink}}<div class=\"ancora-link\"><a href=\"{{AncoraLink}}\">Apri in Ancora ↗</a></div>{{/AncoraLink}}"
        )));
        basic.put("flds", List.of(
                buildField("Front", 0),
                buildField("Back", 1),
                buildField("Source", 2),
                buildField("Quote", 3),
                buildField("AncoraLink", 4)
        ));
        basic.put("css", ANKI_CARD_CSS);
        basic.put("latexPre", "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n");
        basic.put("latexPost", "\\end{document}");
        basic.put("latexsvg", false);
        basic.put("req", List.of(List.of(0, "any", List.of(0))));
        basic.put("tags", List.of());
        basic.put("vers", List.of());
        models.put(String.valueOf(MODEL_ID_BASIC), basic);

        Map<String, Object> cloze = new LinkedHashMap<>();
        cloze.put("id", MODEL_ID_CLOZE);
        cloze.put("name", "Ancora Cloze");
        cloze.put("type", 1);
        cloze.put("mod", nowSec);
        cloze.put("usn", -1);
        cloze.put("sortf", 0);
        cloze.put("did", defaultDeckId);
        cloze.put("tmpls", List.of(buildTemplate(
                "Cloze",
                "{{cloze:Text}}<div class=\"ancora-meta\">{{Source}}</div>",
                "{{cloze:Text}}<hr id=\"answer\">{{Extra}}"
                        + "{{#AncoraLink}}<div class=\"ancora-link\"><a href=\"{{AncoraLink}}\">Apri in Ancora ↗</a></div>{{/AncoraLink}}"
        )));
        cloze.put("flds", List.of(
                buildField("Text", 0),
                buildField("Extra", 1),
                buildField("Source", 2),
                buildField("AncoraLink", 3)
        ));
        cloze.put("css", ANKI_CARD_CSS);
        cloze.put("latexPre", "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n");
        cloze.put("latexPost", "\\end{document}");
        cloze.put("latexsvg", false);
        cloze.put("req", List.of(List.of(0, "any", List.of(0))));
        cloze.put("tags", List.of());
        cloze.put("vers", List.of());
        models.put(String.valueOf(MODEL_ID_CLOZE), cloze);

        return models;
    }

    private static Map<String, Object> buildField(String name, int ord) {
        Map<String, Object> field = new LinkedHashMap<>();
        field.put("name", name);
        field.put("ord", ord);
        field.put("sticky", false);
        field.put("rtl", false);
        field.put("font", "Arial");
        field.put("size", 18);
        field.put("media", List.of());
        return field;
    }

    private static Map<String, Object> buildTemplate(String name, String qfmt, String afmt) {
        Map<String, Object> tmpl = new LinkedHashMap<>();
        tmpl.put("name", name);
        tmpl.put("ord", 0);
        tmpl.put("qfmt", qfmt);
        tmpl.put("afmt", afmt);
        tmpl.put("bqfmt", "");
        tmpl.put("bafmt", "");
        tmpl.put("did", null);
        tmpl.put("bfont", "");
        tmpl.put("bsize", 0);
        return tmpl;
    }

    private static Map<String, Object> buildAnkiDecks(Map<String, Long> deckIdsByName, long nowSec) {
        Map<String, Object> decks = new LinkedHashMap<>();
        decks.put("1", buildSingleDeck(1L, "Default", 0L));
        for (Map.Entry<String, Long> entry : deckIdsByName.entrySet()) {
            decks.put(String.valueOf(entry.getValue()), buildSingleDeck(entry.getValue(), entry.getKey(), nowSec));
        }
        return decks;
    }

    private static Map<String, Object> buildSingleDeck(long id, String name, long mod) {
        Map<String, Object> deck = new LinkedHashMap<>();
        deck.put("id", id);
        deck.put("name", name);
        deck.put("mod", mod);
        deck.put("usn", -1);
        deck.put("lrnToday", List.of(0, 0));
        deck.put("revToday", List.of(0, 0));
        deck.put("newToday", List.of(0, 0));
        deck.put("timeToday", List.of(0, 0));
        deck.put("collapsed", false);
        deck.put("browserCollapsed", false);
        deck.put("desc", "Esportato da Ancora (ancora.study)");
        deck.put("dyn", 0);
        deck.put("conf", 1);
        deck.put("extendNew", 0);
        deck.put("extendRev", 0);
        return deck;
    }

    private static Map<String, Object> buildDefaultDeckConf() {
        Map<String, Object> newConf = new LinkedHashMap<>();
        newConf.put("bury", false);
        newConf.put("delays", List.of(1, 10));
        newConf.put("initialFactor", 2500);
        newConf.put("ints", List.of(1, 4, 0));
        newConf.put("order", 1);
        newConf.put("perDay", 20);

        Map<String, Object> revConf = new LinkedHashMap<>();
        revConf.put("bury", false);
        revConf.put("ease4", 1.3);
        revConf.put("ivlFct", 1);
        revConf.put("maxIvl", 36500);
        revConf.put("perDay", 200);
        revConf.put("hardFactor", 1.2);

        Map<String, Object> lapseConf = new LinkedHashMap<>();
        lapseConf.put("delays", List.of(10));
        lapseConf.put("leechAction", 1);
        lapseConf.put("leechFails", 8);
        lapseConf.put("minInt", 1);
        lapseConf.put("mult", 0);

        Map<String, Object> defaultConf = new LinkedHashMap<>();
        defaultConf.put("id", 1);
        defaultConf.put("name", "Default");
        defaultConf.put("mod", 0);
        defaultConf.put("usn", 0);
        defaultConf.put("maxTaken", 60);
        defaultConf.put("autoplay", true);
        defaultConf.put("timer", 0);
        defaultConf.put("replayq", true);
        defaultConf.put("new", newConf);
        defaultConf.put("rev", revConf);
        defaultConf.put("lapse", lapseConf);

        return Map.of("1", defaultConf);
    }

    private static Map<String, Object> buildCollectionConf(long primaryDeckId) {
        Map<String, Object> conf = new LinkedHashMap<>();
        conf.put("activeDecks", List.of(primaryDeckId));
        conf.put("curDeck", primaryDeckId);
        conf.put("newSpread", 0);
        conf.put("collapseTime", 1200);
        conf.put("timeLim", 0);
        conf.put("estTimes", true);
        conf.put("dueCounts", true);
        conf.put("curModel", MODEL_ID_BASIC);
        conf.put("nextPos", 1);
        conf.put("sortType", "noteFld");
        conf.put("sortBackwards", false);
        conf.put("addToCur", true);
        conf.put("dayLearnFirst", false);
        return conf;
    }

    static String normalizeClozeSyntax(String rawFront, String rawBack) {
        String text = rawFront == null ? "" : rawFront.trim();
        Matcher matcher = CLOZE_TOKEN_PATTERN.matcher(text);
        StringBuffer out = new StringBuffer();
        int autoIndex = 1;
        boolean foundAny = false;
        while (matcher.find()) {
            foundAny = true;
            String explicitNum = matcher.group(1);
            String inner = matcher.group(2).trim();
            int clozeNum;
            if (explicitNum != null && !explicitNum.isBlank()) {
                clozeNum = Math.max(1, Integer.parseInt(explicitNum));
                autoIndex = Math.max(autoIndex, clozeNum + 1);
            } else {
                clozeNum = autoIndex++;
            }
            matcher.appendReplacement(out, Matcher.quoteReplacement("{{c" + clozeNum + "::" + inner + "}}"));
        }
        matcher.appendTail(out);
        if (foundAny) {
            return out.toString();
        }
        if (rawBack != null && !rawBack.isBlank()) {
            String backTrim = rawBack.trim();
            int idx = text.toLowerCase(Locale.ROOT).indexOf(backTrim.toLowerCase(Locale.ROOT));
            if (idx >= 0) {
                String matched = text.substring(idx, idx + backTrim.length());
                return text.substring(0, idx) + "{{c1::" + matched + "}}" + text.substring(idx + backTrim.length());
            }
        }
        return text;
    }

    static List<Integer> extractClozeOrdinals(String normalizedClozeText) {
        Set<Integer> unique = new TreeSet<>();
        Matcher m = EXPLICIT_CLOZE_NUM_PATTERN.matcher(normalizedClozeText);
        while (m.find()) {
            int num = Integer.parseInt(m.group(1));
            if (num >= 1) {
                unique.add(num - 1);
            }
        }
        return List.copyOf(unique);
    }

    static String formatRichTextForAnki(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String normalized = raw.replace("\r\n", "\n").replace('\r', '\n').trim();
        String escaped = escapeHtml(normalized);
        String withDisplayMath = replaceMathDelimiters(escaped, DISPLAY_MATH_PATTERN, "\\[", "\\]", false);
        String withAllMath = replaceMathDelimiters(withDisplayMath, INLINE_MATH_PATTERN, "\\(", "\\)", true);
        return withAllMath.replace("\n", "<br>");
    }

    private static String replaceMathDelimiters(
            String input,
            Pattern pattern,
            String openDelim,
            String closeDelim,
            boolean skipCurrencyProse
    ) {
        Matcher m = pattern.matcher(input);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String expr = m.group(1);
            if (skipCurrencyProse && looksLikeCurrencyProse(expr)) {
                m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
                continue;
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(openDelim + expr + closeDelim));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static boolean looksLikeCurrencyProse(String expr) {
        if (!CURRENCY_PROSE_PATTERN.matcher(expr.trim()).find()) {
            return false;
        }
        return !MATH_SYMBOL_PATTERN.matcher(expr).find();
    }

    private static String buildClozeExtra(String back, String originQuote) {
        String cleanBack = back != null ? back.trim() : "";
        String cleanQuote = originQuote != null ? originQuote.trim() : "";
        if (!cleanQuote.isEmpty() && !cleanQuote.equalsIgnoreCase(cleanBack)) {
            if (!cleanBack.isEmpty()) {
                return cleanBack + "\n\n«" + cleanQuote + "»";
            }
            return "«" + cleanQuote + "»";
        }
        return cleanBack;
    }

    private static String buildDeckName(String documentTitle, String scopeTagName, String scopeProjectTitle) {
        String safeDoc = sanitizeDeckSegment(documentTitle, "Documento");
        if (scopeProjectTitle != null && !scopeProjectTitle.isBlank()) {
            return "Ancora::" + sanitizeDeckSegment(scopeProjectTitle, "Progetto") + "::" + safeDoc;
        }
        if (scopeTagName != null && !scopeTagName.isBlank()) {
            return "Ancora::#" + sanitizeDeckSegment(scopeTagName, "Tag") + "::" + safeDoc;
        }
        return "Ancora::" + safeDoc;
    }

    private static String sanitizeDeckSegment(String raw, String fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String cleaned = raw.replace("::", " - ")
                .replace('\t', ' ')
                .replace('\n', ' ')
                .replace('\r', ' ')
                .replace("\"", "")
                .replaceAll("\\s+", " ")
                .trim();
        if (cleaned.length() > 90) {
            cleaned = cleaned.substring(0, 90).trim();
        }
        return cleaned.isEmpty() ? fallback : cleaned;
    }

    private static String buildSourceLabel(String documentTitle, String locationLabel) {
        String title = documentTitle != null ? documentTitle.trim() : "";
        String loc = locationLabel != null ? locationLabel.trim() : "";
        if (!title.isEmpty() && !loc.isEmpty()) {
            return title + " · " + loc;
        }
        return !title.isEmpty() ? title : loc;
    }

    private String buildAncoraReaderUrl(StudyDtos.CardResponse card) {
        String base = appProperties.publicUrl() != null ? appProperties.publicUrl().trim() : "";
        if (base.endsWith("/")) {
            base = base.substring(0, base.length() - 1);
        }
        if (base.isEmpty()) {
            return "";
        }
        String path = base + "/read/" + card.documentId();
        Map<String, Object> locator = card.locator();
        if (locator != null && "media".equals(locator.get("kind")) && locator.get("start_ms") instanceof Number n) {
            long t = Math.max(0L, n.longValue());
            return card.highlightId() != null
                    ? path + "?t=" + t + "&highlight=" + card.highlightId()
                    : path + "?t=" + t;
        }
        if (card.highlightId() != null) {
            return path + "?highlight=" + card.highlightId();
        }
        if (locator != null && "pdf".equals(locator.get("kind")) && locator.get("page") instanceof Number p) {
            return path + "?page=" + Math.max(1, p.intValue());
        }
        if (locator != null && "ebook".equals(locator.get("kind")) && locator.get("cfi") instanceof String cfi) {
            return path + "?cfi=" + URLEncoder.encode(cfi, StandardCharsets.UTF_8);
        }
        return path;
    }

    static String deterministicGuid(UUID cardId) {
        byte[] raw = new byte[16];
        long msb = cardId.getMostSignificantBits();
        long lsb = cardId.getLeastSignificantBits();
        for (int i = 0; i < 8; i++) {
            raw[i] = (byte) (msb >>> (8 * (7 - i)));
            raw[8 + i] = (byte) (lsb >>> (8 * (7 - i)));
        }
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }

    static long deterministicDeckId(String deckName) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(("ancora-deck:" + deckName).getBytes(StandardCharsets.UTF_8));
            long val = 0L;
            for (int i = 0; i < 6; i++) {
                val = (val << 8) | (hash[i] & 0xFFL);
            }
            return 1_000_000_000_000L + (Math.abs(val) % 8_000_000_000_000L);
        } catch (Exception ex) {
            return 1_701_202_600_999L;
        }
    }

    static long ankiFieldChecksum(String plainSortField) {
        try {
            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            byte[] digest = sha1.digest(plainSortField.getBytes(StandardCharsets.UTF_8));
            return ((digest[0] & 0xFFL) << 24)
                    | ((digest[1] & 0xFFL) << 16)
                    | ((digest[2] & 0xFFL) << 8)
                    | (digest[3] & 0xFFL);
        } catch (Exception ex) {
            return 0L;
        }
    }

    private static String stripHtml(String html) {
        return HTML_TAG_PATTERN.matcher(html.replace("<br>", " "))
                .replaceAll("")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private static String escapeHtml(String s) {
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;");
    }

    private static String sanitizeTsvField(String value) {
        if (value == null) {
            return "";
        }
        return value.replace('\t', ' ').replace("\r\n", "<br>").replace('\n', ' ').replace('\r', ' ').trim();
    }

    private static String sanitizeAnkiTag(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String cleaned = raw.trim()
                .replaceAll("\\s+", "_")
                .replaceAll("[^\\p{L}\\p{N}_:-]", "");
        return cleaned.length() > 60 ? cleaned.substring(0, 60) : cleaned;
    }

    private static String buildBaseFilename(String docTitle, String tagName, String projectTitle) {
        String label = projectTitle != null ? "progetto-" + projectTitle
                : tagName != null ? "tag-" + tagName
                : docTitle != null ? docTitle
                : "libreria";
        String normalized = Normalizer.normalize(label, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        if (normalized.length() > 60) {
            normalized = normalized.substring(0, 60).replaceAll("-+$", "");
        }
        return "ancora-anki-" + (normalized.isEmpty() ? "carte" : normalized);
    }

    private static String normalizeFormat(String rawFormat) {
        if (rawFormat == null || rawFormat.isBlank()) {
            return "apkg";
        }
        String lower = rawFormat.trim().toLowerCase(Locale.ROOT);
        if ("apkg".equals(lower) || "tsv".equals(lower)) {
            return lower;
        }
        throw new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-export-format",
                "Formato di esportazione non valido",
                "I formati supportati per Anki sono 'apkg' (consigliato) e 'tsv'."
        );
    }

    private String loadTagName(UUID userId, UUID tagId) {
        List<String> rows = jdbcTemplate.query(
                "SELECT name FROM tags WHERE id = ? AND user_id = ?",
                (rs, rowNum) -> rs.getString("name"),
                tagId,
                userId
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private String loadProjectTitle(UUID userId, UUID projectId) {
        List<String> rows = jdbcTemplate.query(
                "SELECT title FROM study_projects WHERE id = ? AND user_id = ?",
                (rs, rowNum) -> rs.getString("title"),
                projectId,
                userId
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private Map<UUID, List<String>> loadTagNamesByDocument(UUID userId, List<UUID> documentIds) {
        if (documentIds.isEmpty()) {
            return Map.of();
        }
        String placeholders = String.join(",", Collections.nCopies(documentIds.size(), "?"));
        List<Object> args = new ArrayList<>(documentIds);
        args.add(userId);

        Map<UUID, List<String>> result = new LinkedHashMap<>();
        jdbcTemplate.query(
                """
                SELECT dt.document_id, t.name
                FROM document_tags dt
                JOIN tags t ON t.id = dt.tag_id
                WHERE dt.document_id IN (%s) AND t.user_id = ?
                ORDER BY LOWER(t.name) ASC
                """.formatted(placeholders),
                rs -> {
                    UUID docId = rs.getObject("document_id", UUID.class);
                    String name = rs.getString("name");
                    result.computeIfAbsent(docId, ignored -> new ArrayList<>()).add(name);
                },
                args.toArray()
        );
        return result;
    }
}
