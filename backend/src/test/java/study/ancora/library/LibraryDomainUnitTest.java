package study.ancora.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import study.ancora.library.pipeline.CoverWebpGenerator;
import study.ancora.library.pipeline.EbookAndDocumentConverter;
import study.ancora.library.pipeline.ExternalCommandRunner;
import study.ancora.library.pipeline.LanguageAndSearchConfigResolver;

/**
 * Test unitari sui componenti di dominio della libreria e pipeline (F-11, F-12, NF-08, NF-23, NF-34).
 */
class LibraryDomainUnitTest {

    @Test
    void F_11_supportedFormatMapsAllTwelveExtensionsCategoriesAndRenderKinds() {
        assertThat(SupportedFormat.values()).hasSize(12);
        assertThat(SupportedFormat.fromExtension("libro.EPUB")).contains(SupportedFormat.EPUB);
        assertThat(SupportedFormat.fromExtension("manuale.pdf")).contains(SupportedFormat.PDF);
        assertThat(SupportedFormat.fromExtension("fumetto.cbz")).contains(SupportedFormat.CBZ);
        assertThat(SupportedFormat.fromExtension("appunti.docx")).contains(SupportedFormat.DOCX);
        assertThat(SupportedFormat.fromExtension("nessuna-estensione")).isEmpty();
        assertThat(SupportedFormat.fromExtension("script.exe")).isEmpty();

        assertThat(SupportedFormat.PDF.renderKind()).isEqualTo("pdf");
        assertThat(SupportedFormat.PDF.category()).isEqualTo("document");
        assertThat(SupportedFormat.PDF.convertsToEpub()).isFalse();

        assertThat(SupportedFormat.EPUB.renderKind()).isEqualTo("ebook");
        assertThat(SupportedFormat.EPUB.category()).isEqualTo("book");
        assertThat(SupportedFormat.EPUB.convertsToEpub()).isFalse();

        assertThat(SupportedFormat.DOCX.renderKind()).isEqualTo("ebook");
        assertThat(SupportedFormat.DOCX.category()).isEqualTo("document");
        assertThat(SupportedFormat.DOCX.convertsToEpub()).isTrue();
    }

    @Test
    void NF_34_languageResolverMapsItalianEnglishAndFallbackToPostgresRegconfig() {
        LanguageAndSearchConfigResolver resolver = new LanguageAndSearchConfigResolver();

        String itDetected = resolver.detectLanguage(
                "Lo studio costante della letteratura italiana permette di comprendere meglio la storia moderna.",
                null
        );
        assertThat(itDetected).isEqualTo("it");
        assertThat(LanguageAndSearchConfigResolver.toPostgresSearchConfig(itDetected)).isEqualTo("italian");

        String enDetected = resolver.detectLanguage(
                "Active recall and spaced repetition improve long-term retention across university courses.",
                null
        );
        assertThat(enDetected).isEqualTo("en");
        assertThat(LanguageAndSearchConfigResolver.toPostgresSearchConfig(enDetected)).isEqualTo("english");

        assertThat(resolver.detectLanguage("breve", "en-US")).isEqualTo("en");
        assertThat(resolver.detectLanguage("breve", "it-IT")).isEqualTo("it");
        assertThat(LanguageAndSearchConfigResolver.toPostgresSearchConfig("de")).isEqualTo("simple");
        assertThat(LanguageAndSearchConfigResolver.toPostgresSearchConfig(null)).isEqualTo("simple");
    }

    @Test
    void F_12_NF_23_coverGeneratorScalesWideImagesAndGeneratesTypographicCover() {
        CoverWebpGenerator generator = new CoverWebpGenerator();

        BufferedImage wide = new BufferedImage(1200, 1800, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = wide.createGraphics();
        g.setColor(Color.BLUE);
        g.fillRect(0, 0, 1200, 1800);
        g.dispose();

        byte[] scaledWebp = generator.toWebpCover(wide, "Titolo Lungo", "Autore", "pdf");
        assertThat(scaledWebp).hasSizeGreaterThan(20);

        byte[] typoWebp = generator.toWebpCover(
                null,
                "Un titolo molto lungo per verificare l'andata a capo automatica sulla copertina tipografica",
                "Autore con un nome decisamente esteso per il test di troncamento",
                "epub"
        );
        assertThat(typoWebp).hasSizeGreaterThan(20);
    }

    @Test
    void NF_08_externalCommandRunnerChecksAvailabilityAndHandlesFailures(@TempDir Path tempDir) {
        ExternalCommandRunner runner = new ExternalCommandRunner();
        assertThat(runner.isBinaryAvailable("comando-inesistente-ancora-xyz")).isFalse();

        Path javaBin = Path.of(System.getProperty("java.home"), "bin",
                System.getProperty("os.name").toLowerCase().contains("win") ? "java.exe" : "java");
        if (Files.exists(javaBin)) {
            runner.runWithTimeout(List.of(javaBin.toString(), "-version"), tempDir, Duration.ofSeconds(15));
        }

        assertThatThrownBy(() -> runner.runWithTimeout(
                List.of("comando-inesistente-ancora-xyz"),
                tempDir,
                Duration.ofSeconds(2)
        )).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void NF_06_epubSanitizerStripsUtf8BomScriptsAndPreservesTocFiles(@TempDir Path tempDir) throws Exception {
        Path sourceEpub = tempDir.resolve("source.epub");
        Path targetEpub = tempDir.resolve("sanitized.epub");

        try (OutputStream fos = Files.newOutputStream(sourceEpub);
             ZipOutputStream zos = new ZipOutputStream(fos, StandardCharsets.UTF_8)) {
            zos.putNextEntry(new ZipEntry("META-INF/container.xml"));
            zos.write("""
                    <?xml version="1.0" encoding="UTF-8"?>
                    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                      <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
                    </container>
                    """.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();

            zos.putNextEntry(new ZipEntry("OEBPS/content.opf"));
            zos.write("""
                    <?xml version="1.0" encoding="UTF-8"?>
                    <package xmlns="http://www.idpf.org/2007/opf" version="2.0">
                      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Libro Test</dc:title></metadata>
                      <manifest>
                        <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
                        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                      </manifest>
                      <spine toc="ncx"><itemref idref="nav"/></spine>
                    </package>
                    """.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();

            zos.putNextEntry(new ZipEntry("OEBPS/toc.ncx"));
            zos.write("""
                    <?xml version="1.0" encoding="UTF-8"?>
                    <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
                      <navMap><navPoint id="n1"><navLabel><text>Capitolo Reale</text></navLabel><content src="nav.xhtml"/></navPoint></navMap>
                    </ncx>
                    """.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();

            zos.putNextEntry(new ZipEntry("OEBPS/nav.xhtml"));
            String bomNav = "\uFEFF<?xml version=\"1.0\" encoding=\"UTF-8\"?>"
                    + "<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\">"
                    + "<body><script>alert(1)</script><nav epub:type=\"toc\"><ol><li><a href=\"nav.xhtml\">Capitolo Reale</a></li></ol></nav></body></html>";
            zos.write(bomNav.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();
        }

        EbookAndDocumentConverter converter = new EbookAndDocumentConverter(new ExternalCommandRunner());
        EbookAndDocumentConverter.EbookProcessingResult res = converter.processNonPdf(
                SupportedFormat.EPUB,
                sourceEpub,
                targetEpub,
                "Fallback",
                Duration.ofSeconds(10)
        );
        assertThat(res.title()).isEqualTo("Libro Test");

        try (ZipFile outZip = new ZipFile(targetEpub.toFile())) {
            String navOut = new String(outZip.getInputStream(outZip.getEntry("OEBPS/nav.xhtml")).readAllBytes(), StandardCharsets.UTF_8);
            assertThat(navOut).doesNotStartWith("\uFEFF");
            assertThat(navOut).doesNotContain("<script");
            assertThat(navOut).contains("Capitolo Reale");

            String ncxOut = new String(outZip.getInputStream(outZip.getEntry("OEBPS/toc.ncx")).readAllBytes(), StandardCharsets.UTF_8);
            assertThat(ncxOut).contains("Capitolo Reale");
        }
    }
}
