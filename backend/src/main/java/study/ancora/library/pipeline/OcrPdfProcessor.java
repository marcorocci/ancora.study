package study.ancora.library.pipeline;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import study.ancora.library.LibraryProperties;

/**
 * Esecutore OCR basato su ocrmypdf + Tesseract con whitelist lingue esplicita (NF-08, ADR 0017),
 * mappatura case-sensitive verso i modelli installati (inclusi {@code hrv+srp_latn}, {@code Latin},
 * {@code Cyrillic}), avanzamento pagina-per-pagina da {@code --verbose 1}, annullamento reattivo,
 * tetto di concorrenza rigoroso {@code maxParallelOcr} (predefinito: 1),
 * esecuzione a bassa priorità (nice -n 15) e {@code OMP_THREAD_LIMIT=1}
 * per proteggere CPU e RAM della VPS (ADR 0004, NF-45).
 */
@Component
public class OcrPdfProcessor {

    private static final Logger log = LoggerFactory.getLogger(OcrPdfProcessor.class);

    public static final String DEFAULT_OCR_LANGUAGE = "ita+eng";

    /**
     * Mappa immutabile codice API canonico (lowercase, sicuro per i18n/JSON) -> argomento esatto {@code -l}
     * di Tesseract su Linux (case-sensitive: {@code Latin.traineddata} e {@code Cyrillic.traineddata}).
     */
    private static final Map<String, String> ALLOWED_LANGUAGE_TO_TESSERACT;

    static {
        Map<String, String> map = new LinkedHashMap<>();
        map.put("ita+eng", "ita+eng");
        map.put("ita", "ita");
        map.put("eng", "eng");
        map.put("fra+eng", "fra+eng");
        map.put("deu+eng", "deu+eng");
        map.put("spa+eng", "spa+eng");
        map.put("hrv+srp_latn", "hrv+srp_latn");
        map.put("script-latn", "Latin");
        map.put("script-cyrl", "Cyrillic");
        ALLOWED_LANGUAGE_TO_TESSERACT = Collections.unmodifiableMap(map);
    }

    public static final Set<String> ALLOWED_LANGUAGES = ALLOWED_LANGUAGE_TO_TESSERACT.keySet();

    /**
     * Righe emesse da {@code ocrmypdf 15.2 --verbose 1} al termine dell'elaborazione di ciascuna pagina.
     * Esempi reali verificati su Ubuntu 24.04 Noble:
     * {@code     1 Grafting}, {@code     2 skipping all processing on this page}.
     */
    private static final Pattern OCRMYPDF_PAGE_DONE_PATTERN =
            Pattern.compile("^\\s*(\\d+)\\s+(?:Grafting|skipping all processing on this page)\\b",
                    Pattern.CASE_INSENSITIVE);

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
        if (!ALLOWED_LANGUAGE_TO_TESSERACT.containsKey(normalized)) {
            throw new IllegalArgumentException(
                    "Lingua OCR non supportata. Valori consentiti: " + String.join(", ", ALLOWED_LANGUAGES)
            );
        }
        return normalized;
    }

    public static String toTesseractLanguageArg(String rawLanguage) {
        String canonical = normalizeAndValidateLanguage(rawLanguage);
        return ALLOWED_LANGUAGE_TO_TESSERACT.get(canonical);
    }

    public static OptionalInt parseCompletedPageFromLine(String line) {
        if (line == null || line.isBlank()) {
            return OptionalInt.empty();
        }
        Matcher m = OCRMYPDF_PAGE_DONE_PATTERN.matcher(line);
        if (!m.find()) {
            return OptionalInt.empty();
        }
        try {
            int page = Integer.parseInt(m.group(1));
            return page >= 1 ? OptionalInt.of(page) : OptionalInt.empty();
        } catch (NumberFormatException ex) {
            return OptionalInt.empty();
        }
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
        if (lower.startsWith("hr") || lower.startsWith("bs") || lower.startsWith("sr") || lower.startsWith("cnr")) {
            return "hrv+srp_latn";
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
        runOcrAndLinearize(sourcePdf, targetLinearizedPdf, rawLanguage, forceOcr, null, null);
    }

    public void runOcrAndLinearize(
            Path sourcePdf,
            Path targetLinearizedPdf,
            String rawLanguage,
            boolean forceOcr,
            IntConsumer onCompletedPagesCount,
            BooleanSupplier isCancelRequested
    ) {
        String canonicalLang = normalizeAndValidateLanguage(rawLanguage);
        String tesseractLang = ALLOWED_LANGUAGE_TO_TESSERACT.get(canonicalLang);
        if (!isAvailable()) {
            throw new DocumentValidationException(
                    "ocr-unavailable",
                    "Il motore OCR (ocrmypdf/Tesseract) non è disponibile sul worker in questo ambiente."
            );
        }

        runWithConcurrencyPermit(() -> {
            if (isCancelRequested != null && isCancelRequested.getAsBoolean()) {
                throw new OcrCancelledException("Elaborazione OCR annullata dall'utente.");
            }
            Path workDir = sourcePdf.getParent();
            Path rawOcrPdf = workDir.resolve("ocr-output-raw.pdf");
            // Modelli script universali (Latin 89.4 MB) usano sempre 1 job interno per proteggere mem_limit 2g (NF-45)
            int jobsPerProcess = canonicalLang.startsWith("script-")
                    ? 1
                    : Math.max(1, libraryProperties.ocrJobsPerProcess());

            Map<String, String> env = Map.of("OMP_THREAD_LIMIT", "1");
            String initialModeFlag = forceOcr ? "--redo-ocr" : "--skip-text";
            Set<Integer> completedPages = new HashSet<>();

            try {
                executeOcrPass(
                        sourcePdf, rawOcrPdf, workDir, tesseractLang, jobsPerProcess, initialModeFlag,
                        env, completedPages, onCompletedPagesCount, isCancelRequested
                );
            } catch (DocumentValidationException ex) {
                boolean cancelled = isCancelRequested != null && isCancelRequested.getAsBoolean();
                boolean canFallbackToForce = forceOcr
                        && !cancelled
                        && !"process-timeout".equals(ex.getReasonCode())
                        && completedPages.isEmpty();
                if (!canFallbackToForce) {
                    throw ex;
                }
                log.warn("OCR --redo-ocr rejected before page processing (reason={}), falling back to --force-ocr",
                        ex.getReasonCode());
                try {
                    Files.deleteIfExists(rawOcrPdf);
                } catch (IOException ignored) {
                    // Continua con il fallback pulito
                }
                completedPages.clear();
                executeOcrPass(
                        sourcePdf, rawOcrPdf, workDir, tesseractLang, jobsPerProcess, "--force-ocr",
                        env, completedPages, onCompletedPagesCount, isCancelRequested
                );
            }

            if (isCancelRequested != null && isCancelRequested.getAsBoolean()) {
                throw new OcrCancelledException("Elaborazione OCR annullata dall'utente.");
            }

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

    private void executeOcrPass(
            Path sourcePdf,
            Path rawOcrPdf,
            Path workDir,
            String tesseractLang,
            int jobsPerProcess,
            String modeFlag,
            Map<String, String> env,
            Set<Integer> completedPages,
            IntConsumer onCompletedPagesCount,
            BooleanSupplier isCancelRequested
    ) {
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
        baseCmd.add("--verbose");
        baseCmd.add("1");
        baseCmd.add("-l");
        baseCmd.add(tesseractLang);
        baseCmd.add(modeFlag);
        baseCmd.add(sourcePdf.toAbsolutePath().toString());
        baseCmd.add(rawOcrPdf.toAbsolutePath().toString());

        List<String> cmd = withLowPriority(baseCmd, 15);
        commandRunner.runStreamingWithCancel(
                cmd,
                workDir,
                libraryProperties.ocrTimeout(),
                env,
                line -> {
                    if (onCompletedPagesCount == null) {
                        return;
                    }
                    OptionalInt donePage = parseCompletedPageFromLine(line);
                    if (donePage.isPresent() && completedPages.add(donePage.getAsInt())) {
                        onCompletedPagesCount.accept(completedPages.size());
                    }
                },
                isCancelRequested
        );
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
