package study.ancora.library.pipeline;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;
import javax.swing.text.Document;
import javax.swing.text.rtf.RTFEditorKit;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Attribute;
import org.jsoup.nodes.Element;
import org.jsoup.parser.Parser;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;
import study.ancora.library.SupportedFormat;

/**
 * Estrae metadati, testo e copertina dai formati ebook/documento, rimuove eventuali script (NF-06)
 * e converte DOCX, ODT, RTF, TXT, MD e HTML in EPUB 3 leggibili da foliate-js (F-11, F-12).
 */
@Component
public class EbookAndDocumentConverter {

    private static final int MAX_EXTRACTED_TEXT = 150_000;
    private static final byte[] EPUB_MIMETYPE_BYTES =
            "application/epub+zip".getBytes(StandardCharsets.US_ASCII);

    private final ExternalCommandRunner commandRunner;

    public EbookAndDocumentConverter(ExternalCommandRunner commandRunner) {
        this.commandRunner = commandRunner;
    }

    public EbookProcessingResult processNonPdf(
            SupportedFormat format,
            Path sourceFile,
            Path targetRenderFile,
            String fallbackTitle,
            Duration timeout
    ) {
        return switch (format) {
            case EPUB -> processAndSanitizeEpub(sourceFile, targetRenderFile, fallbackTitle);
            case MOBI, AZW3 -> processMobiOrAzw3(sourceFile, targetRenderFile, fallbackTitle);
            case FB2 -> processFb2(sourceFile, targetRenderFile, fallbackTitle);
            case CBZ -> processCbz(sourceFile, targetRenderFile, fallbackTitle);
            case DOCX -> convertDocxToEpub(sourceFile, targetRenderFile, fallbackTitle, timeout);
            case ODT -> convertOdtToEpub(sourceFile, targetRenderFile, fallbackTitle, timeout);
            case RTF -> convertRtfToEpub(sourceFile, targetRenderFile, fallbackTitle, timeout);
            case HTML -> convertHtmlToEpub(sourceFile, targetRenderFile, fallbackTitle, timeout);
            case MD -> convertMarkdownToEpub(sourceFile, targetRenderFile, fallbackTitle, timeout);
            case TXT -> convertPlainTextToEpub(sourceFile, targetRenderFile, fallbackTitle, timeout);
            case PDF -> throw new IllegalArgumentException("Usa PdfProcessor per i PDF");
        };
    }

    private EbookProcessingResult processAndSanitizeEpub(
            Path sourceEpub,
            Path targetEpub,
            String fallbackTitle
    ) {
        String title = null;
        String author = null;
        String language = null;
        BufferedImage coverImage = null;
        StringBuilder extractedText = new StringBuilder();

        try (ZipFile zip = new ZipFile(sourceEpub.toFile())) {
            ZipEntry containerEntry = zip.getEntry("META-INF/container.xml");
            String opfPath = null;
            if (containerEntry != null) {
                try (InputStream is = zip.getInputStream(containerEntry)) {
                    org.jsoup.nodes.Document containerDoc =
                            Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                    Element rootfile = containerDoc.selectFirst("rootfile");
                    if (rootfile != null) {
                        opfPath = rootfile.attr("full-path");
                    }
                }
            }

            if (opfPath != null && zip.getEntry(opfPath) != null) {
                int slash = opfPath.lastIndexOf('/');
                String opfDir = slash >= 0 ? opfPath.substring(0, slash + 1) : "";

                try (InputStream is = zip.getInputStream(zip.getEntry(opfPath))) {
                    org.jsoup.nodes.Document opf =
                            Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                    title = textOrNull(opf.selectFirst("dc|title, title"));
                    author = textOrNull(opf.selectFirst("dc|creator, creator"));
                    language = textOrNull(opf.selectFirst("dc|language, language"));

                    Element coverItem = opf.selectFirst("item[properties*=cover-image]");
                    if (coverItem == null) {
                        Element metaCover = opf.selectFirst("meta[name=cover]");
                        if (metaCover != null && !metaCover.attr("content").isBlank()) {
                            coverItem = opf.selectFirst("item[id=" + metaCover.attr("content") + "]");
                        }
                    }
                    if (coverItem != null && !coverItem.attr("href").isBlank()) {
                        ZipEntry imgEntry = zip.getEntry(opfDir + coverItem.attr("href"));
                        if (imgEntry != null) {
                            try (InputStream imgIn = zip.getInputStream(imgEntry)) {
                                coverImage = ImageIO.read(imgIn);
                            }
                        }
                    }
                }
            }

            // NF-06: riscrive l'EPUB rimuovendo eventuali <script> e attributi on* dagli XHTML/HTML/SVG
            try (OutputStream fos = Files.newOutputStream(targetEpub);
                 ZipOutputStream zos = new ZipOutputStream(fos, StandardCharsets.UTF_8)) {

                writeStoredMimetype(zos);

                Enumeration<? extends ZipEntry> entries = zip.entries();
                while (entries.hasMoreElements()) {
                    ZipEntry entry = entries.nextElement();
                    if ("mimetype".equals(entry.getName())) {
                        continue;
                    }
                    zos.putNextEntry(new ZipEntry(entry.getName()));
                    if (!entry.isDirectory()) {
                        String lower = entry.getName().toLowerCase(Locale.ROOT);
                        if (lower.endsWith(".xhtml") || lower.endsWith(".html")
                                || lower.endsWith(".htm") || lower.endsWith(".svg")) {
                            byte[] rawBytes;
                            try (InputStream is = zip.getInputStream(entry)) {
                                rawBytes = is.readAllBytes();
                            }
                            String rawXml = new String(rawBytes, StandardCharsets.UTF_8);
                            if (!rawXml.isEmpty() && rawXml.charAt(0) == '\uFEFF') {
                                rawXml = rawXml.substring(1);
                            }
                            org.jsoup.nodes.Document xhtml = Jsoup.parse(rawXml, "", Parser.xmlParser());
                            stripExecutableMarkup(xhtml);
                            if (extractedText.length() < MAX_EXTRACTED_TEXT && !lower.endsWith(".svg")) {
                                appendCap(extractedText, xhtml.text());
                            }
                            zos.write(xhtml.outerHtml().getBytes(StandardCharsets.UTF_8));
                        } else {
                            try (InputStream is = zip.getInputStream(entry)) {
                                is.transferTo(zos);
                            }
                        }
                    }
                    zos.closeEntry();
                }
            }
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile leggere il file EPUB.");
        }

        return new EbookProcessingResult(
                title != null ? title : fallbackTitle,
                author,
                language,
                null,
                extractedText.toString(),
                coverImage
        );
    }

    private EbookProcessingResult processMobiOrAzw3(
            Path sourceFile,
            Path targetFile,
            String fallbackTitle
    ) {
        String palmTitle = null;
        try {
            byte[] head = Files.readAllBytes(sourceFile);
            int nameEnd = 0;
            while (nameEnd < 32 && nameEnd < head.length && head[nameEnd] != 0) {
                nameEnd++;
            }
            if (nameEnd > 0) {
                String parsed = new String(head, 0, nameEnd, StandardCharsets.UTF_8).trim();
                if (!parsed.isEmpty()) {
                    palmTitle = parsed.replace('_', ' ');
                }
            }
            String exthAuthor = extractMobiExthAuthor(head);
            Files.copy(sourceFile, targetFile, StandardCopyOption.REPLACE_EXISTING);
            return new EbookProcessingResult(
                    palmTitle != null ? palmTitle : fallbackTitle,
                    exthAuthor,
                    null,
                    null,
                    palmTitle != null ? palmTitle : fallbackTitle,
                    null
            );
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile elaborare il file MOBI/AZW3.");
        }
    }

    private static String extractMobiExthAuthor(byte[] bytes) {
        for (int i = 68; i < Math.min(bytes.length - 16, 8192); i++) {
            if (bytes[i] == 'E' && bytes[i + 1] == 'X' && bytes[i + 2] == 'T' && bytes[i + 3] == 'H') {
                ByteBuffer buf = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN);
                int count = buf.getInt(i + 8);
                int pos = i + 12;
                for (int r = 0; r < count && pos + 8 <= bytes.length; r++) {
                    int recType = buf.getInt(pos);
                    int recLen = buf.getInt(pos + 4);
                    if (recLen < 8 || pos + recLen > bytes.length) {
                        break;
                    }
                    if (recType == 100) {
                        return new String(bytes, pos + 8, recLen - 8, StandardCharsets.UTF_8).trim();
                    }
                    pos += recLen;
                }
                break;
            }
        }
        return null;
    }

    private EbookProcessingResult processFb2(
            Path sourceFile,
            Path targetFile,
            String fallbackTitle
    ) {
        try (InputStream is = Files.newInputStream(sourceFile)) {
            org.jsoup.nodes.Document doc =
                    Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
            stripExecutableMarkup(doc);

            String title = textOrNull(doc.selectFirst("description title-info book-title"));
            Element authorEl = doc.selectFirst("description title-info author");
            String author = null;
            if (authorEl != null) {
                String first = textOrEmpty(authorEl.selectFirst("first-name"));
                String last = textOrEmpty(authorEl.selectFirst("last-name"));
                String joined = (first + " " + last).trim();
                if (!joined.isEmpty()) {
                    author = joined;
                }
            }
            String lang = textOrNull(doc.selectFirst("description title-info lang"));

            BufferedImage coverImage = null;
            Element binary = doc.selectFirst("binary[content-type^=image/]");
            if (binary != null && !binary.text().isBlank()) {
                try {
                    byte[] imgBytes = Base64.getMimeDecoder().decode(binary.text().trim());
                    coverImage = ImageIO.read(new ByteArrayInputStream(imgBytes));
                } catch (Exception ignored) {
                    coverImage = null;
                }
            }

            Element bodyEl = doc.selectFirst("body");
            String text = bodyEl != null ? truncate(bodyEl.text(), MAX_EXTRACTED_TEXT) : "";

            Files.writeString(targetFile, doc.outerHtml(), StandardCharsets.UTF_8);
            return new EbookProcessingResult(
                    title != null ? title : fallbackTitle,
                    author,
                    lang,
                    null,
                    text,
                    coverImage
            );
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile elaborare il file FB2.");
        }
    }

    private EbookProcessingResult processCbz(
            Path sourceFile,
            Path targetFile,
            String fallbackTitle
    ) {
        BufferedImage firstPage = null;
        int imageCount = 0;

        try (ZipFile zip = new ZipFile(sourceFile.toFile())) {
            List<? extends ZipEntry> imageEntries = zip.stream()
                    .filter(e -> !e.isDirectory() && isImageName(e.getName()))
                    .sorted(Comparator.comparing(ZipEntry::getName))
                    .toList();
            imageCount = imageEntries.size();
            if (!imageEntries.isEmpty()) {
                try (InputStream is = zip.getInputStream(imageEntries.getFirst())) {
                    firstPage = ImageIO.read(is);
                }
            }
            Files.copy(sourceFile, targetFile, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile elaborare l'archivio CBZ.");
        }

        return new EbookProcessingResult(
                fallbackTitle,
                null,
                null,
                imageCount,
                fallbackTitle,
                firstPage
        );
    }

    private EbookProcessingResult convertDocxToEpub(
            Path sourceFile,
            Path targetEpub,
            String fallbackTitle,
            Duration timeout
    ) {
        String title = null;
        String author = null;
        StringBuilder bodyHtml = new StringBuilder();
        StringBuilder plainText = new StringBuilder();

        try (ZipFile zip = new ZipFile(sourceFile.toFile())) {
            ZipEntry core = zip.getEntry("docProps/core.xml");
            if (core != null) {
                try (InputStream is = zip.getInputStream(core)) {
                    org.jsoup.nodes.Document coreDoc =
                            Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                    title = textOrNull(coreDoc.selectFirst("dc|title, title"));
                    author = textOrNull(coreDoc.selectFirst("dc|creator, creator"));
                }
            }

            ZipEntry docXml = zip.getEntry("word/document.xml");
            if (docXml == null) {
                throw new DocumentValidationException("malformed-file", "Contenuto DOCX mancante.");
            }
            try (InputStream is = zip.getInputStream(docXml)) {
                org.jsoup.nodes.Document wordDoc =
                        Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                Element body = wordDoc.selectFirst("w|body, body");
                if (body != null) {
                    for (Element child : body.children()) {
                        String tag = child.tagName();
                        if (tag.endsWith("p")) {
                            String pText = child.text().trim();
                            if (!pText.isEmpty()) {
                                bodyHtml.append("<p>").append(HtmlUtils.htmlEscape(pText)).append("</p>\n");
                                appendCap(plainText, pText);
                            }
                        } else if (tag.endsWith("tbl")) {
                            bodyHtml.append("<table>\n");
                            for (Element row : child.select("w|tr, tr")) {
                                bodyHtml.append("<tr>");
                                for (Element cell : row.select("w|tc, tc")) {
                                    String cText = cell.text().trim();
                                    bodyHtml.append("<td>").append(HtmlUtils.htmlEscape(cText)).append("</td>");
                                    appendCap(plainText, cText);
                                }
                                bodyHtml.append("</tr>\n");
                            }
                            bodyHtml.append("</table>\n");
                        }
                    }
                }
            }
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "File DOCX danneggiato.");
        }

        String finalTitle = title != null ? title : fallbackTitle;
        if (!tryPandocConvert("docx", sourceFile, targetEpub, finalTitle, timeout)) {
            writePackagedEpub3(targetEpub, finalTitle, author, "it", bodyHtml.toString());
        }
        return new EbookProcessingResult(finalTitle, author, null, null, plainText.toString(), null);
    }

    private EbookProcessingResult convertOdtToEpub(
            Path sourceFile,
            Path targetEpub,
            String fallbackTitle,
            Duration timeout
    ) {
        String title = null;
        String author = null;
        StringBuilder bodyHtml = new StringBuilder();
        StringBuilder plainText = new StringBuilder();

        try (ZipFile zip = new ZipFile(sourceFile.toFile())) {
            ZipEntry meta = zip.getEntry("meta.xml");
            if (meta != null) {
                try (InputStream is = zip.getInputStream(meta)) {
                    org.jsoup.nodes.Document metaDoc =
                            Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                    title = textOrNull(metaDoc.selectFirst("dc|title, title"));
                    author = textOrNull(metaDoc.selectFirst("dc|creator, initial-creator, creator"));
                }
            }

            ZipEntry content = zip.getEntry("content.xml");
            if (content == null) {
                throw new DocumentValidationException("malformed-file", "Contenuto ODT mancante.");
            }
            try (InputStream is = zip.getInputStream(content)) {
                org.jsoup.nodes.Document odtDoc =
                        Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                for (Element el : odtDoc.select("text|h, text|p")) {
                    String t = el.text().trim();
                    if (!t.isEmpty()) {
                        String htmlTag = el.tagName().endsWith("h") ? "h2" : "p";
                        bodyHtml.append("<").append(htmlTag).append(">")
                                .append(HtmlUtils.htmlEscape(t))
                                .append("</").append(htmlTag).append(">\n");
                        appendCap(plainText, t);
                    }
                }
            }
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "File ODT danneggiato.");
        }

        String finalTitle = title != null ? title : fallbackTitle;
        if (!tryPandocConvert("odt", sourceFile, targetEpub, finalTitle, timeout)) {
            writePackagedEpub3(targetEpub, finalTitle, author, "it", bodyHtml.toString());
        }
        return new EbookProcessingResult(finalTitle, author, null, null, plainText.toString(), null);
    }

    private EbookProcessingResult convertRtfToEpub(
            Path sourceFile,
            Path targetEpub,
            String fallbackTitle,
            Duration timeout
    ) {
        String extracted;
        try (InputStream is = Files.newInputStream(sourceFile)) {
            RTFEditorKit kit = new RTFEditorKit();
            Document doc = kit.createDefaultDocument();
            kit.read(is, doc, 0);
            extracted = doc.getText(0, doc.getLength());
        } catch (Exception ex) {
            throw new DocumentValidationException("malformed-file", "File RTF non valido o danneggiato.");
        }

        String bodyHtml = paragraphsToHtml(extracted);
        if (!tryPandocConvert("rtf", sourceFile, targetEpub, fallbackTitle, timeout)) {
            writePackagedEpub3(targetEpub, fallbackTitle, null, "it", bodyHtml);
        }
        return new EbookProcessingResult(
                fallbackTitle,
                null,
                null,
                null,
                truncate(extracted, MAX_EXTRACTED_TEXT),
                null
        );
    }

    private EbookProcessingResult convertHtmlToEpub(
            Path sourceFile,
            Path targetEpub,
            String fallbackTitle,
            Duration timeout
    ) {
        try {
            String raw = Files.readString(sourceFile, StandardCharsets.UTF_8);
            org.jsoup.nodes.Document htmlDoc = Jsoup.parse(raw);
            stripExecutableMarkup(htmlDoc);
            htmlDoc.outputSettings().syntax(org.jsoup.nodes.Document.OutputSettings.Syntax.xml);

            String title = textOrNull(htmlDoc.selectFirst("title"));
            if (title == null) {
                title = textOrNull(htmlDoc.selectFirst("h1"));
            }
            String author = null;
            Element metaAuthor = htmlDoc.selectFirst("meta[name=author]");
            if (metaAuthor != null && !metaAuthor.attr("content").isBlank()) {
                author = metaAuthor.attr("content").trim();
            }
            String lang = htmlDoc.selectFirst("html") != null
                    ? textOrNullAttr(htmlDoc.selectFirst("html"), "lang")
                    : null;

            String finalTitle = title != null ? title : fallbackTitle;
            String bodyHtml = htmlDoc.body() != null ? htmlDoc.body().html() : "<p></p>";
            String text = truncate(htmlDoc.text(), MAX_EXTRACTED_TEXT);

            if (!tryPandocConvert("html", sourceFile, targetEpub, finalTitle, timeout)) {
                writePackagedEpub3(targetEpub, finalTitle, author, lang != null ? lang : "it", bodyHtml);
            }
            return new EbookProcessingResult(finalTitle, author, lang, null, text, null);
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile leggere il file HTML.");
        }
    }

    private EbookProcessingResult convertMarkdownToEpub(
            Path sourceFile,
            Path targetEpub,
            String fallbackTitle,
            Duration timeout
    ) {
        try {
            String md = Files.readString(sourceFile, StandardCharsets.UTF_8);
            String detectedHeading = null;
            StringBuilder html = new StringBuilder();
            StringBuilder plain = new StringBuilder();

            for (String line : md.split("\\R")) {
                String trimmed = line.trim();
                if (trimmed.isEmpty()) {
                    continue;
                }
                if (trimmed.startsWith("# ")) {
                    String h = trimmed.substring(2).trim();
                    if (detectedHeading == null && !h.isEmpty()) {
                        detectedHeading = h;
                    }
                    html.append("<h1>").append(HtmlUtils.htmlEscape(h)).append("</h1>\n");
                    appendCap(plain, h);
                } else if (trimmed.startsWith("## ")) {
                    String h = trimmed.substring(3).trim();
                    html.append("<h2>").append(HtmlUtils.htmlEscape(h)).append("</h2>\n");
                    appendCap(plain, h);
                } else if (trimmed.startsWith("### ")) {
                    String h = trimmed.substring(4).trim();
                    html.append("<h3>").append(HtmlUtils.htmlEscape(h)).append("</h3>\n");
                    appendCap(plain, h);
                } else {
                    html.append("<p>").append(HtmlUtils.htmlEscape(trimmed)).append("</p>\n");
                    appendCap(plain, trimmed);
                }
            }

            String finalTitle = detectedHeading != null ? detectedHeading : fallbackTitle;
            if (!tryPandocConvert("markdown", sourceFile, targetEpub, finalTitle, timeout)) {
                writePackagedEpub3(targetEpub, finalTitle, null, "it", html.toString());
            }
            return new EbookProcessingResult(finalTitle, null, null, null, plain.toString(), null);
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile leggere il file Markdown.");
        }
    }

    private EbookProcessingResult convertPlainTextToEpub(
            Path sourceFile,
            Path targetEpub,
            String fallbackTitle,
            Duration timeout
    ) {
        try {
            String text = Files.readString(sourceFile, StandardCharsets.UTF_8);
            String html = paragraphsToHtml(text);
            if (!tryPandocConvert("markdown", sourceFile, targetEpub, fallbackTitle, timeout)) {
                writePackagedEpub3(targetEpub, fallbackTitle, null, "it", html);
            }
            return new EbookProcessingResult(
                    fallbackTitle,
                    null,
                    null,
                    null,
                    truncate(text, MAX_EXTRACTED_TEXT),
                    null
            );
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile leggere il file di testo.");
        }
    }

    private boolean tryPandocConvert(
            String fromFormat,
            Path sourceFile,
            Path targetEpub,
            String title,
            Duration timeout
    ) {
        if (!commandRunner.isBinaryAvailable("pandoc")) {
            return false;
        }
        try {
            commandRunner.runWithTimeout(
                    List.of(
                            "pandoc",
                            "--sandbox",
                            "-f", fromFormat,
                            "-t", "epub3",
                            "--metadata", "title=" + title,
                            "-o", targetEpub.toAbsolutePath().toString(),
                            sourceFile.toAbsolutePath().toString()
                    ),
                    sourceFile.getParent(),
                    timeout
            );
            return Files.exists(targetEpub) && Files.size(targetEpub) > 0;
        } catch (DocumentValidationException ex) {
            if ("process-timeout".equals(ex.getReasonCode())) {
                throw ex;
            }
            return false;
        } catch (IOException ex) {
            return false;
        }
    }

    public static void writePackagedEpub3(
            Path targetEpub,
            String title,
            String author,
            String language,
            String sanitizedBodyXhtml
    ) {
        String safeTitle = HtmlUtils.htmlEscape(title != null && !title.isBlank() ? title : "Documento");
        String safeAuthor = author != null && !author.isBlank() ? HtmlUtils.htmlEscape(author) : null;
        String safeLang = language != null && !language.isBlank() ? HtmlUtils.htmlEscape(language) : "it";
        String bookUuid = "urn:uuid:" + UUID.randomUUID();
        String modified = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
        String bodyContent = (sanitizedBodyXhtml == null || sanitizedBodyXhtml.isBlank())
                ? "<p>" + safeTitle + "</p>"
                : sanitizedBodyXhtml;

        try (OutputStream fos = Files.newOutputStream(targetEpub);
             ZipOutputStream zos = new ZipOutputStream(fos, StandardCharsets.UTF_8)) {

            writeStoredMimetype(zos);

            writeUtf8Entry(zos, "META-INF/container.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                      <rootfiles>
                        <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
                      </rootfiles>
                    </container>
                    """);

            String creatorLine = safeAuthor != null
                    ? "    <dc:creator>" + safeAuthor + "</dc:creator>\n"
                    : "";

            writeUtf8Entry(zos, "OEBPS/content.opf", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
                      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                        <dc:identifier id="pub-id">%s</dc:identifier>
                        <dc:title>%s</dc:title>
                    %s    <dc:language>%s</dc:language>
                        <meta property="dcterms:modified">%s</meta>
                      </metadata>
                      <manifest>
                        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                        <item id="ch1" href="chapter-1.xhtml" media-type="application/xhtml+xml"/>
                      </manifest>
                      <spine>
                        <itemref idref="ch1"/>
                      </spine>
                    </package>
                    """.formatted(bookUuid, safeTitle, creatorLine, safeLang, modified));

            writeUtf8Entry(zos, "OEBPS/nav.xhtml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <!DOCTYPE html>
                    <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="%s">
                      <head><title>%s</title></head>
                      <body>
                        <nav epub:type="toc" id="toc">
                          <ol><li><a href="chapter-1.xhtml">%s</a></li></ol>
                        </nav>
                      </body>
                    </html>
                    """.formatted(safeLang, safeTitle, safeTitle));

            writeUtf8Entry(zos, "OEBPS/chapter-1.xhtml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <!DOCTYPE html>
                    <html xmlns="http://www.w3.org/1999/xhtml" xml:lang="%s">
                      <head><title>%s</title></head>
                      <body>
                        %s
                      </body>
                    </html>
                    """.formatted(safeLang, safeTitle, bodyContent));
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile creare il pacchetto EPUB 3", ex);
        }
    }

    static void stripExecutableMarkup(org.jsoup.nodes.Document doc) {
        doc.select("script, iframe, object, embed, applet").remove();
        for (Element el : doc.getAllElements()) {
            List<String> toRemove = new ArrayList<>();
            for (Attribute attr : el.attributes()) {
                String key = attr.getKey().toLowerCase(Locale.ROOT);
                String val = attr.getValue().trim().toLowerCase(Locale.ROOT);
                if (key.startsWith("on") || val.startsWith("javascript:")) {
                    toRemove.add(attr.getKey());
                }
            }
            for (String attrKey : toRemove) {
                el.removeAttr(attrKey);
            }
        }
    }

    private static void writeStoredMimetype(ZipOutputStream zos) throws IOException {
        CRC32 crc = new CRC32();
        crc.update(EPUB_MIMETYPE_BYTES);
        ZipEntry mimeEntry = new ZipEntry("mimetype");
        mimeEntry.setMethod(ZipEntry.STORED);
        mimeEntry.setSize(EPUB_MIMETYPE_BYTES.length);
        mimeEntry.setCompressedSize(EPUB_MIMETYPE_BYTES.length);
        mimeEntry.setCrc(crc.getValue());
        zos.putNextEntry(mimeEntry);
        zos.write(EPUB_MIMETYPE_BYTES);
        zos.closeEntry();
    }

    private static void writeUtf8Entry(ZipOutputStream zos, String name, String content) throws IOException {
        zos.putNextEntry(new ZipEntry(name));
        zos.write(content.getBytes(StandardCharsets.UTF_8));
        zos.closeEntry();
    }

    private static String paragraphsToHtml(String text) {
        StringBuilder sb = new StringBuilder();
        for (String block : text.split("\\R{2,}")) {
            String trimmed = block.trim();
            if (!trimmed.isEmpty()) {
                sb.append("<p>")
                        .append(HtmlUtils.htmlEscape(trimmed).replace("\n", "<br/>"))
                        .append("</p>\n");
            }
        }
        return sb.isEmpty() ? "<p></p>" : sb.toString();
    }

    private static boolean isImageName(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".jpg")
                || lower.endsWith(".jpeg")
                || lower.endsWith(".png")
                || lower.endsWith(".webp")
                || lower.endsWith(".gif");
    }

    private static String textOrNull(Element el) {
        if (el == null) {
            return null;
        }
        String t = el.text().trim();
        return t.isEmpty() ? null : t;
    }

    private static String textOrNullAttr(Element el, String attr) {
        if (el == null) {
            return null;
        }
        String val = el.attr(attr).trim();
        return val.isEmpty() ? null : val;
    }

    private static String textOrEmpty(Element el) {
        return el == null ? "" : el.text().trim();
    }

    private static void appendCap(StringBuilder sb, String part) {
        if (part == null || part.isEmpty() || sb.length() >= MAX_EXTRACTED_TEXT) {
            return;
        }
        if (!sb.isEmpty()) {
            sb.append(' ');
        }
        int remaining = MAX_EXTRACTED_TEXT - sb.length();
        sb.append(part.length() <= remaining ? part : part.substring(0, remaining));
    }

    private static String truncate(String s, int max) {
        if (s == null) {
            return "";
        }
        return s.length() <= max ? s : s.substring(0, max);
    }

    public record EbookProcessingResult(
            String title,
            String author,
            String declaredLanguage,
            Integer pageCount,
            String extractedText,
            BufferedImage coverImage
    ) {
    }
}
