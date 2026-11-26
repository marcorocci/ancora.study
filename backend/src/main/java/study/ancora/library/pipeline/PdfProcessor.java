package study.ancora.library.pipeline;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.List;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.graphics.PDXObject;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Component;

/**
 * Estrae metadati, conteggio pagine, testo, conteggio pagine scansionate prive di livello testuale
 * e prima pagina dal PDF, e linearizza con qpdf --linearize per le range request (F-12, F-120, NF-21).
 */
@Component
public class PdfProcessor {

    private static final int MAX_EXTRACTED_TEXT_CHARS = 150_000;
    private static final int MAX_TEXT_PAGES = 80;
    private static final int MAX_SCAN_INSPECT_PAGES = 2_000;
    private static final int MIN_ALPHANUMERIC_CHARS_PER_TEXT_PAGE = 20;
    private static final int MAX_XOBJECT_RECURSION_DEPTH = 3;

    private final ExternalCommandRunner commandRunner;

    public PdfProcessor(ExternalCommandRunner commandRunner) {
        this.commandRunner = commandRunner;
    }

    public PdfExtractionResult processPdf(Path sourcePdf, Path targetLinearizedPdf, Duration timeout) {
        String title = null;
        String author = null;
        int pageCount;
        String extractedText;
        int scannedPagesCount;
        BufferedImage firstPageImage;

        try (PDDocument doc = Loader.loadPDF(sourcePdf.toFile())) {
            pageCount = doc.getNumberOfPages();
            PDDocumentInformation info = doc.getDocumentInformation();
            if (info != null) {
                title = cleanMeta(info.getTitle());
                author = cleanMeta(info.getAuthor());
            }

            extractedText = extractSearchableText(doc);
            scannedPagesCount = countScannedPages(doc);

            PDFRenderer renderer = new PDFRenderer(doc);
            firstPageImage = renderer.renderImageWithDPI(0, 96f, ImageType.RGB);
        } catch (Exception ex) {
            throw new DocumentValidationException(
                    "malformed-file",
                    "Impossibile elaborare il file PDF: struttura danneggiata."
            );
        }

        linearizePdf(sourcePdf, targetLinearizedPdf, timeout);
        return new PdfExtractionResult(title, author, pageCount, extractedText, scannedPagesCount, firstPageImage);
    }

    public PdfTextScanSummary inspectPdfText(Path pdfFile) {
        try (PDDocument doc = Loader.loadPDF(pdfFile.toFile())) {
            int pageCount = doc.getNumberOfPages();
            String extractedText = extractSearchableText(doc);
            int scannedPagesCount = countScannedPages(doc);
            return new PdfTextScanSummary(pageCount, extractedText, scannedPagesCount);
        } catch (Exception ex) {
            throw new DocumentValidationException(
                    "malformed-file",
                    "Impossibile leggere il testo del file PDF elaborato."
            );
        }
    }

    public void linearizePdf(Path sourcePdf, Path targetLinearizedPdf, Duration timeout) {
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
                return;
            } catch (DocumentValidationException ex) {
                if ("process-timeout".equals(ex.getReasonCode())) {
                    throw ex;
                }
                copyFallback(sourcePdf, targetLinearizedPdf);
                return;
            }
        }
        copyFallback(sourcePdf, targetLinearizedPdf);
    }

    private static void copyFallback(Path sourcePdf, Path targetLinearizedPdf) {
        try {
            if (!Files.exists(targetLinearizedPdf) || Files.size(targetLinearizedPdf) == 0) {
                Files.copy(sourcePdf, targetLinearizedPdf, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile copiare il PDF elaborato", ex);
        }
    }

    private static String extractSearchableText(PDDocument doc) throws IOException {
        int pageCount = doc.getNumberOfPages();
        if (pageCount <= 0) {
            return "";
        }
        PDFTextStripper stripper = new PDFTextStripper();
        stripper.setStartPage(1);
        stripper.setEndPage(Math.min(pageCount, MAX_TEXT_PAGES));
        String rawText = stripper.getText(doc);
        if (rawText == null) {
            return "";
        }
        return rawText.length() > MAX_EXTRACTED_TEXT_CHARS
                ? rawText.substring(0, MAX_EXTRACTED_TEXT_CHARS)
                : rawText;
    }

    /**
     * Conta le pagine che sembrano scansionate: meno di 20 caratteri alfanumerici selezionabili
     * e almeno un oggetto immagine incorporato (evita falsi positivi sulle pagine bianche di separazione).
     */
    static int countScannedPages(PDDocument doc) throws IOException {
        int totalPages = Math.min(doc.getNumberOfPages(), MAX_SCAN_INSPECT_PAGES);
        if (totalPages <= 0) {
            return 0;
        }
        PDFTextStripper stripper = new PDFTextStripper();
        int scanned = 0;
        for (int pageIndex = 0; pageIndex < totalPages; pageIndex++) {
            stripper.setStartPage(pageIndex + 1);
            stripper.setEndPage(pageIndex + 1);
            String pageText = stripper.getText(doc);
            if (countAlphanumericChars(pageText) >= MIN_ALPHANUMERIC_CHARS_PER_TEXT_PAGE) {
                continue;
            }
            PDPage page = doc.getPage(pageIndex);
            if (pageHasImageXObject(page.getResources(), 0)) {
                scanned++;
            }
        }
        return scanned;
    }

    private static int countAlphanumericChars(String text) {
        if (text == null || text.isEmpty()) {
            return 0;
        }
        int count = 0;
        for (int i = 0; i < text.length(); i++) {
            if (Character.isLetterOrDigit(text.charAt(i))) {
                count++;
                if (count >= MIN_ALPHANUMERIC_CHARS_PER_TEXT_PAGE) {
                    return count;
                }
            }
        }
        return count;
    }

    private static boolean pageHasImageXObject(PDResources resources, int depth) {
        if (resources == null || depth > MAX_XOBJECT_RECURSION_DEPTH) {
            return false;
        }
        Iterable<COSName> xObjectNames = resources.getXObjectNames();
        if (xObjectNames == null) {
            return false;
        }
        for (COSName name : xObjectNames) {
            try {
                PDXObject xObject = resources.getXObject(name);
                if (xObject instanceof PDImageXObject) {
                    return true;
                }
                if (xObject instanceof PDFormXObject form
                        && pageHasImageXObject(form.getResources(), depth + 1)) {
                    return true;
                }
            } catch (Exception ignored) {
                // Ignora XObject malformati singoli e continua l'ispezione
            }
        }
        return false;
    }

    private static String cleanMeta(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    public record PdfTextScanSummary(
            int pageCount,
            String extractedText,
            int scannedPagesCount
    ) {
    }

    public record PdfExtractionResult(
            String title,
            String author,
            int pageCount,
            String extractedText,
            int scannedPagesCount,
            BufferedImage coverImage
    ) {
    }
}
