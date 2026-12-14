package study.ancora.library;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.List;
import javax.imageio.ImageIO;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.destination.PDPageDestination;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import study.ancora.library.pipeline.CoverWebpGenerator;
import study.ancora.library.pipeline.PdfProcessor;

/**
 * Test unitari del generatore PDF della guida di esempio (F-66, NF-23, NF-32, ADR 0014):
 * - PDF validi IT ed EN con 3 pagine, testo estraibile con caratteri accentati WinAnsi, 0 pagine scansionate
 * - Outline PDF ancorato via riferimento indiretto PDPage (compatibile con pdf.js getOutline())
 *   e identico alle voci persistite in DocumentTocService
 * - Copertina WebP <= 400 px e caching idempotente per lingua
 */
class SamplePdfGeneratorUnitTest {

    @Test
    void F_66_NF_23_NF_32_generatesValidItAndEnThreePagePdfsWithOutlineChunksAndWebpCover() throws Exception {
        SamplePdfGenerator generator = new SamplePdfGenerator(new CoverWebpGenerator());

        SamplePdfGenerator.GeneratedSamplePdf itPdf = generator.getWelcomeGuide("it-IT");
        SamplePdfGenerator.GeneratedSamplePdf itCached = generator.getWelcomeGuide("it");
        SamplePdfGenerator.GeneratedSamplePdf enPdf = generator.getWelcomeGuide("en-US");

        assertThat(itPdf).isSameAs(itCached);
        assertThat(itPdf.language()).isEqualTo("it");
        assertThat(itPdf.searchConfig()).isEqualTo("italian");
        assertThat(itPdf.title()).isEqualTo("Guida rapida ad Ancora");
        assertThat(itPdf.pageCount()).isEqualTo(3);
        assertThat(itPdf.chunks()).hasSize(3);
        assertThat(itPdf.tocItems()).hasSize(3);

        assertThat(enPdf.language()).isEqualTo("en");
        assertThat(enPdf.searchConfig()).isEqualTo("english");
        assertThat(enPdf.title()).isEqualTo("Quick Guide to Ancora");
        assertThat(enPdf.pageCount()).isEqualTo(3);
        assertThat(enPdf.chunks()).hasSize(3);
        assertThat(enPdf.tocItems()).hasSize(3);

        verifyPdfStructure(itPdf, List.of("più", "è", "FSRS", "Libreria"));
        verifyPdfStructure(enPdf, List.of("Active recall", "FSRS", "Library"));
    }

    private void verifyPdfStructure(
            SamplePdfGenerator.GeneratedSamplePdf sample,
            List<String> expectedTokens
    ) throws Exception {
        assertThat(sample.pdfBytes().length).isBetween(4_000, 100_000);

        BufferedImage cover = ImageIO.read(new ByteArrayInputStream(sample.coverWebpBytes()));
        assertThat(cover).isNotNull();
        assertThat(cover.getWidth()).isLessThanOrEqualTo(CoverWebpGenerator.MAX_COVER_WIDTH);
        assertThat(cover.getHeight()).isGreaterThan(0);

        try (PDDocument pdf = Loader.loadPDF(sample.pdfBytes())) {
            assertThat(pdf.getNumberOfPages()).isEqualTo(3);

            // Verifica che ogni pagina abbia testo selezionabile (0 pagine scansionate)
            PDFTextStripper stripper = new PDFTextStripper();
            StringBuilder combined = new StringBuilder();
            for (int p = 1; p <= 3; p++) {
                stripper.setStartPage(p);
                stripper.setEndPage(p);
                String pageText = stripper.getText(pdf).trim();
                assertThat(pageText.length()).isGreaterThan(150);
                combined.append(' ').append(pageText);
            }
            String full = combined.toString();
            for (String token : expectedTokens) {
                assertThat(full).contains(token);
            }
            assertThat(sample.extractedText()).contains(expectedTokens.getFirst());

            // Verifica Outline PDF: 3 voci con PDPage indiretto (mai solo pageNumber) e titoli identici al TOC
            PDDocumentOutline outline = pdf.getDocumentCatalog().getDocumentOutline();
            assertThat(outline).isNotNull();
            List<String> outlineTitles = new ArrayList<>();
            int idx = 0;
            for (PDOutlineItem item = outline.getFirstChild(); item != null; item = item.getNextSibling()) {
                outlineTitles.add(item.getTitle());
                assertThat(item.getDestination()).isInstanceOf(PDPageDestination.class);
                PDPage targetPage = ((PDPageDestination) item.getDestination()).getPage();
                assertThat(targetPage).isNotNull();
                assertThat(pdf.getPages().indexOf(targetPage)).isEqualTo(idx);
                idx++;
            }
            assertThat(outlineTitles)
                    .containsExactlyElementsOf(sample.tocItems().stream().map(t -> t.label()).toList());
        }

        // Verifica con PdfProcessor che non risulti alcuna pagina scansionata
        java.nio.file.Path tmp = java.nio.file.Files.createTempFile("sample-check-", ".pdf");
        try {
            java.nio.file.Files.write(tmp, sample.pdfBytes());
            PdfProcessor processor = new PdfProcessor(new study.ancora.library.pipeline.ExternalCommandRunner());
            PdfProcessor.PdfTextScanSummary summary = processor.inspectPdfText(tmp);
            assertThat(summary.pageCount()).isEqualTo(3);
            assertThat(summary.scannedPagesCount()).isZero();
        } finally {
            java.nio.file.Files.deleteIfExists(tmp);
        }
    }
}
