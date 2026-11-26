package study.ancora.library;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;

/**
 * Generatore deterministico di campioni liberi da diritti (PDF, EPUB, MOBI, AZW3,
 * DOCX con tabelle, ODT, CBZ) e file ostili (DRM, script XSS, zip bomb) per i test.
 */
public final class TestDocumentFixtures {

    private static final byte[] EPUB_MIME = "application/epub+zip".getBytes(StandardCharsets.US_ASCII);

    private TestDocumentFixtures() {
    }

    public static byte[] readTestdata(String relativePath) throws IOException {
        Path direct = Path.of("testdata").resolve(relativePath);
        if (Files.exists(direct)) {
            return Files.readAllBytes(direct);
        }
        Path parent = Path.of("..", "testdata").resolve(relativePath);
        if (Files.exists(parent)) {
            return Files.readAllBytes(parent);
        }
        throw new IOException("Fixture non trovata in testdata/: " + relativePath);
    }

    public static byte[] createValidPdf(String title, String author, String page1Text, String page2Text)
            throws IOException {
        try (PDDocument doc = new PDDocument();
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {

            PDDocumentInformation info = new PDDocumentInformation();
            info.setTitle(title);
            info.setAuthor(author);
            doc.setDocumentInformation(info);

            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);

            PDPage page1 = new PDPage(PDRectangle.A4);
            doc.addPage(page1);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page1)) {
                cs.beginText();
                cs.setFont(font, 14);
                cs.newLineAtOffset(50, 750);
                cs.showText(page1Text);
                cs.endText();
            }

            if (page2Text != null) {
                PDPage page2 = new PDPage(PDRectangle.A4);
                doc.addPage(page2);
                try (PDPageContentStream cs = new PDPageContentStream(doc, page2)) {
                    cs.beginText();
                    cs.setFont(font, 12);
                    cs.newLineAtOffset(50, 750);
                    cs.showText(page2Text);
                    cs.endText();
                }
            }

            doc.save(baos);
            return baos.toByteArray();
        }
    }

    public static byte[] createScannedPdfWithoutTextLayer() throws IOException {
        try (PDDocument doc = new PDDocument();
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {

            PDPage page = new PDPage(PDRectangle.A4);
            doc.addPage(page);

            byte[] pngBytes = createSamplePng(620, 860, new Color(0xE8, 0xE2, 0xD5));
            PDImageXObject pdImage = PDImageXObject.createFromByteArray(doc, pngBytes, "scan-page-1.png");
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                cs.drawImage(pdImage, 20, 20, 550, 780);
            }

            doc.save(baos);
            return baos.toByteArray();
        }
    }

    public static byte[] createScannedPdfWithRenderedText(String headline) throws IOException {
        try (PDDocument doc = new PDDocument();
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {

            PDPage page = new PDPage(PDRectangle.A4);
            doc.addPage(page);

            BufferedImage img = new BufferedImage(1240, 1754, BufferedImage.TYPE_INT_RGB);
            Graphics2D g = img.createGraphics();
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, img.getWidth(), img.getHeight());
            g.setColor(Color.BLACK);
            g.setFont(new java.awt.Font("SansSerif", java.awt.Font.BOLD, 48));
            g.drawString(headline != null ? headline : "ALGORITMO DI DIJKSTRA", 80, 220);
            g.setFont(new java.awt.Font("SansSerif", java.awt.Font.PLAIN, 36));
            g.drawString("Cammini minimi su grafi pesati non negativi.", 80, 320);
            g.dispose();

            ByteArrayOutputStream pngOut = new ByteArrayOutputStream();
            ImageIO.write(img, "png", pngOut);
            PDImageXObject pdImage = PDImageXObject.createFromByteArray(doc, pngOut.toByteArray(), "scan-text.png");
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                cs.drawImage(pdImage, 20, 20, 550, 780);
            }

            doc.save(baos);
            return baos.toByteArray();
        }
    }

    public static byte[] createMixedTextBlankAndScannedPdf(String nativePageText) throws IOException {
        try (PDDocument doc = new PDDocument();
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {

            PDType1Font font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);

            // Pagina 1: testo nativo
            PDPage page1 = new PDPage(PDRectangle.A4);
            doc.addPage(page1);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page1)) {
                cs.beginText();
                cs.setFont(font, 14);
                cs.newLineAtOffset(50, 750);
                cs.showText(nativePageText);
                cs.endText();
            }

            // Pagina 2: completamente bianca (non deve generare falsi positivi OCR)
            doc.addPage(new PDPage(PDRectangle.A4));

            // Pagina 3: scansione immagine priva di livello testuale
            PDPage page3 = new PDPage(PDRectangle.A4);
            doc.addPage(page3);
            byte[] pngBytes = createSamplePng(620, 860, new Color(0xF0, 0xEC, 0xE2));
            PDImageXObject pdImage = PDImageXObject.createFromByteArray(doc, pngBytes, "scan-page-3.png");
            try (PDPageContentStream cs = new PDPageContentStream(doc, page3)) {
                cs.drawImage(pdImage, 20, 20, 550, 780);
            }

            doc.save(baos);
            return baos.toByteArray();
        }
    }

    public static byte[] createDrmRestrictedPdf() throws IOException {
        try (PDDocument doc = new PDDocument();
             ByteArrayOutputStream baos = new ByteArrayOutputStream()) {

            PDPage page = new PDPage(PDRectangle.A4);
            doc.addPage(page);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                cs.beginText();
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                cs.newLineAtOffset(50, 700);
                cs.showText("Contenuto bloccato da DRM");
                cs.endText();
            }

            AccessPermission ap = new AccessPermission();
            ap.setCanExtractContent(false);
            StandardProtectionPolicy policy = new StandardProtectionPolicy("owner-secret-123", "user-pass-123", ap);
            policy.setEncryptionKeyLength(128);
            doc.protect(policy);

            doc.save(baos);
            return baos.toByteArray();
        }
    }

    public static byte[] createEpub(
            String title,
            String author,
            String lang,
            String bodyInnerXhtml,
            boolean withWideCover,
            boolean withDrmEncryption
    ) throws IOException {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
             ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {

            CRC32 crc = new CRC32();
            crc.update(EPUB_MIME);
            ZipEntry mime = new ZipEntry("mimetype");
            mime.setMethod(ZipEntry.STORED);
            mime.setSize(EPUB_MIME.length);
            mime.setCompressedSize(EPUB_MIME.length);
            mime.setCrc(crc.getValue());
            zos.putNextEntry(mime);
            zos.write(EPUB_MIME);
            zos.closeEntry();

            putUtf8(zos, "META-INF/container.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                      <rootfiles>
                        <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
                      </rootfiles>
                    </container>
                    """);

            if (withDrmEncryption) {
                putUtf8(zos, "META-INF/encryption.xml", """
                        <?xml version="1.0" encoding="UTF-8"?>
                        <encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
                                    xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
                          <enc:EncryptedData>
                            <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
                            <enc:CipherData>
                              <enc:CipherReference URI="OEBPS/chapter-1.xhtml"/>
                            </enc:CipherData>
                          </enc:EncryptedData>
                        </encryption>
                        """);
            }

            String coverManifest = withWideCover
                    ? "<item id=\"cover-img\" href=\"cover.png\" media-type=\"image/png\" properties=\"cover-image\"/>"
                    : "";

            putUtf8(zos, "OEBPS/content.opf", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
                      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                        <dc:identifier id="bookid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
                        <dc:title>%s</dc:title>
                        <dc:creator>%s</dc:creator>
                        <dc:language>%s</dc:language>
                      </metadata>
                      <manifest>
                        %s
                        <item id="ch1" href="chapter-1.xhtml" media-type="application/xhtml+xml"/>
                      </manifest>
                      <spine>
                        <itemref idref="ch1"/>
                      </spine>
                    </package>
                    """.formatted(title, author, lang, coverManifest));

            if (withWideCover) {
                zos.putNextEntry(new ZipEntry("OEBPS/cover.png"));
                zos.write(createSamplePng(640, 960, new Color(0x1F, 0x3A, 0x5F)));
                zos.closeEntry();
            }

            putUtf8(zos, "OEBPS/chapter-1.xhtml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <html xmlns="http://www.w3.org/1999/xhtml" xml:lang="%s">
                      <head><title>%s</title></head>
                      <body>%s</body>
                    </html>
                    """.formatted(lang, title, bodyInnerXhtml));

            zos.finish();
            return baos.toByteArray();
        }
    }

    public static byte[] createPalmMobi(String palmTitle, String exthAuthor, boolean drmProtected) {
        byte[] authorBytes = exthAuthor.getBytes(StandardCharsets.UTF_8);
        int exthRecordLen = 8 + authorBytes.length;
        int exthTotalLen = 12 + exthRecordLen;
        while (exthTotalLen % 4 != 0) {
            exthTotalLen++;
        }

        ByteBuffer buf = ByteBuffer.allocate(512 + exthTotalLen).order(ByteOrder.BIG_ENDIAN);
        byte[] titleAscii = palmTitle.getBytes(StandardCharsets.US_ASCII);
        buf.position(0);
        buf.put(titleAscii, 0, Math.min(titleAscii.length, 31));

        // Magic "BOOKMOBI" a offset 60
        buf.position(60);
        buf.put("BOOKMOBI".getBytes(StandardCharsets.US_ASCII));

        // 1 record PalmDB con offset 96
        buf.putShort(76, (short) 1);
        buf.putInt(78, 96);

        // Record 0 (PalmDOC header di 16 byte a offset 96)
        int rec0 = 96;
        buf.putShort(rec0, (short) 1); // compression = None
        buf.putInt(rec0 + 4, 64);      // text length
        buf.putShort(rec0 + 8, (short) 1);
        buf.putShort(rec0 + 10, (short) 4096);
        buf.putShort(rec0 + 12, (short) (drmProtected ? 2 : 0)); // encryptionType (0 = chiaro, 2 = Mobipocket DRM)

        // Intestazione MOBI + blocco EXTH opzionale per l'autore
        int mobiPos = rec0 + 16;
        buf.position(mobiPos);
        buf.put("MOBI".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(mobiPos + 4, 132); // header length

        int exthPos = mobiPos + 132;
        buf.position(exthPos);
        buf.put("EXTH".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(exthPos + 4, exthTotalLen);
        buf.putInt(exthPos + 8, 1); // 1 record EXTH
        buf.putInt(exthPos + 12, 100); // codice 100 = Author
        buf.putInt(exthPos + 16, exthRecordLen);
        buf.position(exthPos + 20);
        buf.put(authorBytes);

        return buf.array();
    }

    public static byte[] createDocxWithTable(
            String title,
            String author,
            String paragraph,
            String colHeader1,
            String colHeader2
    ) throws IOException {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
             ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {

            putUtf8(zos, "[Content_Types].xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
                      <Default Extension="xml" ContentType="application/xml"/>
                      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
                      <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
                    </Types>
                    """);

            putUtf8(zos, "_rels/.rels", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
                      <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
                    </Relationships>
                    """);

            putUtf8(zos, "docProps/core.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
                                       xmlns:dc="http://purl.org/dc/elements/1.1/">
                      <dc:title>%s</dc:title>
                      <dc:creator>%s</dc:creator>
                    </cp:coreProperties>
                    """.formatted(title, author));

            putUtf8(zos, "word/document.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                      <w:body>
                        <w:p><w:r><w:t>%s</w:t></w:r></w:p>
                        <w:tbl>
                          <w:tr>
                            <w:tc><w:p><w:r><w:t>%s</w:t></w:r></w:p></w:tc>
                            <w:tc><w:p><w:r><w:t>%s</w:t></w:r></w:p></w:tc>
                          </w:tr>
                        </w:tbl>
                      </w:body>
                    </w:document>
                    """.formatted(paragraph, colHeader1, colHeader2));

            zos.finish();
            return baos.toByteArray();
        }
    }

    public static byte[] createOdt(String title, String author, String heading, String paragraph) throws IOException {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
             ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {

            putUtf8(zos, "mimetype", "application/vnd.oasis.opendocument.text");
            putUtf8(zos, "META-INF/manifest.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">
                      <manifest:file-entry manifest:media-type="application/vnd.oasis.opendocument.text" manifest:full-path="/"/>
                      <manifest:file-entry manifest:media-type="text/xml" manifest:full-path="content.xml"/>
                      <manifest:file-entry manifest:media-type="text/xml" manifest:full-path="meta.xml"/>
                    </manifest:manifest>
                    """);
            putUtf8(zos, "meta.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
                                          xmlns:dc="http://purl.org/dc/elements/1.1/">
                      <office:meta>
                        <dc:title>%s</dc:title>
                        <dc:creator>%s</dc:creator>
                      </office:meta>
                    </office:document-meta>
                    """.formatted(title, author));
            putUtf8(zos, "content.xml", """
                    <?xml version="1.0" encoding="UTF-8"?>
                    <office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
                                             xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
                      <office:body>
                        <office:text>
                          <text:h text:outline-level="1">%s</text:h>
                          <text:p>%s</text:p>
                        </office:text>
                      </office:body>
                    </office:document-content>
                    """.formatted(heading, paragraph));

            zos.finish();
            return baos.toByteArray();
        }
    }

    public static byte[] createCbz(int pages) throws IOException {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
             ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {
            for (int i = 1; i <= pages; i++) {
                zos.putNextEntry(new ZipEntry("page-%02d.png".formatted(i)));
                zos.write(createSamplePng(500, 750, new Color(0xF2, 0xB5, 0x44)));
                zos.closeEntry();
            }
            zos.finish();
            return baos.toByteArray();
        }
    }

    public static byte[] createZipBombEpub() throws IOException {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
             ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {

            putUtf8(zos, "META-INF/container.xml", "<container/>");

            // 3 MB di zeri si comprimono in ~3 KB (rapporto ~1000:1 > limite 100:1)
            zos.putNextEntry(new ZipEntry("OEBPS/zero-bomb.bin"));
            byte[] zeros = new byte[64 * 1024];
            for (int i = 0; i < 48; i++) {
                zos.write(zeros);
            }
            zos.closeEntry();
            zos.finish();
            return baos.toByteArray();
        }
    }

    private static byte[] createSamplePng(int width, int height, Color bg) throws IOException {
        BufferedImage img = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        try {
            g.setColor(bg);
            g.fillRect(0, 0, width, height);
            g.setColor(Color.WHITE);
            g.fillRect(40, 40, width - 80, 40);
        } finally {
            g.dispose();
        }
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            ImageIO.write(img, "png", out);
            return out.toByteArray();
        }
    }

    private static void putUtf8(ZipOutputStream zos, String name, String xml) throws IOException {
        zos.putNextEntry(new ZipEntry(name));
        zos.write(xml.getBytes(StandardCharsets.UTF_8));
        zos.closeEntry();
    }
}
