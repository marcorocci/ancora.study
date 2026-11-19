package study.ancora.library.pipeline;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.List;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Component;

/**
 * Estrae metadati, conteggio pagine, testo e prima pagina dal PDF,
 * e linearizza con qpdf --linearize per le range request (F-12, NF-21).
 */
@Component
public class PdfProcessor {

    private static final int MAX_EXTRACTED_TEXT_CHARS = 150_000;
    private static final int MAX_TEXT_PAGES = 80;

    private final ExternalCommandRunner commandRunner;

    public PdfProcessor(ExternalCommandRunner commandRunner) {
        this.commandRunner = commandRunner;
    }

    public PdfExtractionResult processPdf(Path sourcePdf, Path targetLinearizedPdf, Duration timeout) {
        String title = null;
        String author = null;
        int pageCount;
        String extractedText = "";
        BufferedImage firstPageImage = null;

        try (PDDocument doc = Loader.loadPDF(sourcePdf.toFile())) {
            pageCount = doc.getNumberOfPages();
            PDDocumentInformation info = doc.getDocumentInformation();
            if (info != null) {
                title = cleanMeta(info.getTitle());
                author = cleanMeta(info.getAuthor());
            }

            PDFTextStripper stripper = new PDFTextStripper();
            stripper.setStartPage(1);
            stripper.setEndPage(Math.min(pageCount, MAX_TEXT_PAGES));
            String rawText = stripper.getText(doc);
            if (rawText != null) {
                extractedText = rawText.length() > MAX_EXTRACTED_TEXT_CHARS
                        ? rawText.substring(0, MAX_EXTRACTED_TEXT_CHARS)
                        : rawText;
            }

            PDFRenderer renderer = new PDFRenderer(doc);
            firstPageImage = renderer.renderImageWithDPI(0, 96f, ImageType.RGB);
        } catch (Exception ex) {
            throw new DocumentValidationException(
                    "malformed-file",
                    "Impossibile elaborare il file PDF: struttura danneggiata."
            );
        }

        if (commandRunner.isBinaryAvailable("qpdf")) {
            try {
                commandRunner.runWithTimeout(
                        List.of(
                                "qpdf",
                                "--linearize",
                                sourcePdf.toAbsolutePath().toString(),
                                targetLinearizedPdf.toAbsolutePath().toString()
                        ),
                        sourcePdf.getParent(),
                        timeout
                );
            } catch (DocumentValidationException ex) {
                if ("process-timeout".equals(ex.getReasonCode())) {
                    throw ex;
                }
                try {
                    if (!Files.exists(targetLinearizedPdf) || Files.size(targetLinearizedPdf) == 0) {
                        Files.copy(sourcePdf, targetLinearizedPdf, StandardCopyOption.REPLACE_EXISTING);
                    }
                } catch (IOException ioEx) {
                    throw new IllegalStateException("Impossibile copiare il PDF elaborato", ioEx);
                }
            }
        } else {
            try {
                Files.copy(sourcePdf, targetLinearizedPdf, StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException ex) {
                throw new IllegalStateException("Impossibile copiare il PDF elaborato", ex);
            }
        }

        return new PdfExtractionResult(title, author, pageCount, extractedText, firstPageImage);
    }

    private static String cleanMeta(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    public record PdfExtractionResult(
            String title,
            String author,
            int pageCount,
            String extractedText,
            BufferedImage coverImage
    ) {
    }
}
