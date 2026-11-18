package study.ancora.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import study.ancora.library.pipeline.CoverWebpGenerator;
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
}
