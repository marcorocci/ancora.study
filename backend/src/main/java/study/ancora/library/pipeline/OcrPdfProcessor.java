package study.ancora.library.pipeline;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.stereotype.Component;
import study.ancora.library.LibraryProperties;

/**
 * Esecutore OCR basato su ocrmypdf + Tesseract con whitelist lingue (NF-08),
 * tetto di concorrenza rigoroso {@code maxParallelOcr} (predefinito: 1),
 * esecuzione a bassa priorità (nice -n 15) e {@code OMP_THREAD_LIMIT=1}
 * per proteggere CPU e RAM della VPS (ADR 0004, NF-45).
 */
@Component
public class OcrPdfProcessor {

    public static final String DEFAULT_OCR_LANGUAGE = "ita+eng";
    public static final Set<String> ALLOWED_LANGUAGES = Set.of(
            "ita+eng",
            "ita",
            "eng",
            "fra+eng",
            "deu+eng",
            "spa+eng"
    );

    private final ExternalCommandRunner commandRunner;
    private final PdfProcessor pdfProcessor;
    private final LibraryProperties libraryProperties;
    private final Semaphore ocrSemaphore;
    private final AtomicInteger activeJobs = new AtomicInteger(0);
    private final AtomicInteger peakConcurrentJobs = new AtomicInteger(0);

    public OcrPdfProcessor(
            ExternalCommandRunner commandRunner,
            PdfProcessor pdfProcessor,
            LibraryProperties libraryProperties
    ) {
        this.commandRunner = commandRunner;
        this.pdfProcessor = pdfProcessor;
        this.libraryProperties = libraryProperties;
        this.ocrSemaphore = new Semaphore(Math.max(1, libraryProperties.maxParallelOcr()), true);
    }

    public boolean isAvailable() {
        return commandRunner.isBinaryAvailable("ocrmypdf");
    }

    public int maxParallelJobs() {
        return Math.max(1, libraryProperties.maxParallelOcr());
    }

    public int peakConcurrentJobsObserved() {
        return peakConcurrentJobs.get();
    }

    public void resetPeakConcurrentJobs() {
        peakConcurrentJobs.set(0);
    }

    public static String normalizeAndValidateLanguage(String rawLanguage) {
        if (rawLanguage == null || rawLanguage.isBlank()) {
            return DEFAULT_OCR_LANGUAGE;
        }
        String normalized = rawLanguage.trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_LANGUAGES.contains(normalized)) {
            throw new IllegalArgumentException(
                    "Lingua OCR non supportata. Valori consentiti: " + String.join(", ", ALLOWED_LANGUAGES)
            );
        }
        return normalized;
    }

    public static String resolveDefaultLanguageForDocument(String documentLanguage) {
        if (documentLanguage == null || documentLanguage.isBlank()) {
            return DEFAULT_OCR_LANGUAGE;
        }
        String lower = documentLanguage.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("en")) {
            return "ita+eng";
        }
        if (lower.startsWith("fr")) {
            return "fra+eng";
        }
        if (lower.startsWith("de")) {
            return "deu+eng";
        }
        if (lower.startsWith("es")) {
            return "spa+eng";
        }
        return DEFAULT_OCR_LANGUAGE;
    }

    public <T> T runWithConcurrencyPermit(PermitTask<T> task) {
        boolean acquired = false;
        try {
            ocrSemaphore.acquire();
            acquired = true;
            int current = activeJobs.incrementAndGet();
            peakConcurrentJobs.accumulateAndGet(current, Math::max);
            return task.execute();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Attesa slot OCR interrotta", ex);
        } finally {
            if (acquired) {
                activeJobs.decrementAndGet();
                ocrSemaphore.release();
            }
        }
    }

    @FunctionalInterface
    public interface PermitTask<T> {
        T execute();
    }

    public void runOcrAndLinearize(
            Path sourcePdf,
            Path targetLinearizedPdf,
            String rawLanguage,
            boolean forceOcr
    ) {
        String safeLang = normalizeAndValidateLanguage(rawLanguage);
        if (!isAvailable()) {
            throw new DocumentValidationException(
                    "ocr-unavailable",
                    "Il motore OCR (ocrmypdf/Tesseract) non è disponibile sul worker in questo ambiente."
            );
        }

        runWithConcurrencyPermit(() -> {
            Path workDir = sourcePdf.getParent();
            Path rawOcrPdf = workDir.resolve("ocr-output-raw.pdf");
            int jobsPerProcess = Math.max(1, libraryProperties.ocrJobsPerProcess());

            List<String> baseCmd = new ArrayList<>();
            baseCmd.add("ocrmypdf");
            baseCmd.add("--output-type");
            baseCmd.add("pdf");
            baseCmd.add("--optimize");
            baseCmd.add("0");
            baseCmd.add("--fast-web-view");
            baseCmd.add("0");
            baseCmd.add("--jobs");
            baseCmd.add(String.valueOf(jobsPerProcess));
            baseCmd.add("-l");
            baseCmd.add(safeLang);
            baseCmd.add(forceOcr ? "--force-ocr" : "--skip-text");
            baseCmd.add(sourcePdf.toAbsolutePath().toString());
            baseCmd.add(rawOcrPdf.toAbsolutePath().toString());

            List<String> cmd = withLowPriority(baseCmd, 15);
            Map<String, String> env = Map.of("OMP_THREAD_LIMIT", "1");

            commandRunner.runWithTimeout(cmd, workDir, libraryProperties.ocrTimeout(), env);

            try {
                if (!Files.exists(rawOcrPdf) || Files.size(rawOcrPdf) == 0) {
                    Files.copy(sourcePdf, rawOcrPdf, StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (IOException ex) {
                throw new IllegalStateException("Impossibile leggere il PDF generato dall'OCR", ex);
            }

            pdfProcessor.linearizePdf(rawOcrPdf, targetLinearizedPdf, libraryProperties.processTimeout());
            return null;
        });
    }

    private List<String> withLowPriority(List<String> baseCommand, int niceIncrement) {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        if (!os.contains("win") && commandRunner.isBinaryAvailable("nice")) {
            List<String> wrapped = new ArrayList<>(baseCommand.size() + 3);
            wrapped.add("nice");
            wrapped.add("-n");
            wrapped.add(String.valueOf(niceIncrement));
            wrapped.addAll(baseCommand);
            return wrapped;
        }
        return baseCommand;
    }
}
