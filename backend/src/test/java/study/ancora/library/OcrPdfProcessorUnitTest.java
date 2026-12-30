package study.ancora.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import software.amazon.awssdk.services.s3.S3Client;
import study.ancora.library.pipeline.DocumentChunkService;
import study.ancora.library.pipeline.DocumentValidationException;
import study.ancora.library.pipeline.ExternalCommandRunner;
import study.ancora.library.pipeline.LanguageAndSearchConfigResolver;
import study.ancora.library.pipeline.OcrPdfProcessor;
import study.ancora.library.pipeline.OcrPipelineService;
import study.ancora.library.pipeline.PdfProcessor;
import study.ancora.storage.StorageProperties;

/**
 * Test unitari su rilevamento pagine scansionate, whitelist lingue OCR,
 * tetto di concorrenza NF-45 ed esecuzione reale ocrmypdf (quando installato in ambiente/CI).
 */
class OcrPdfProcessorUnitTest {

    @Test
    void F_120_pdfProcessorDetectsScannedPagesWithoutFalsePositivesOnBlankPages(@TempDir Path tempDir)
            throws Exception {
        PdfProcessor processor = new PdfProcessor(new ExternalCommandRunner());

        Path nativePdf = tempDir.resolve("nativo.pdf");
        Files.write(nativePdf, TestDocumentFixtures.createValidPdf(
                "Manuale Nativi",
                "Autore Test",
                "Capitolo primo con sufficiente testo selezionabile per evitare falsi positivi.",
                "Capitolo secondo con altro testo nativo pulito e leggibile."
        ));
        PdfProcessor.PdfExtractionResult nativeRes = processor.processPdf(
                nativePdf, tempDir.resolve("nativo-lin.pdf"), Duration.ofSeconds(30)
        );
        assertThat(nativeRes.pageCount()).isEqualTo(2);
        assertThat(nativeRes.scannedPagesCount()).isZero();

        Path scannedPdf = tempDir.resolve("scansione.pdf");
        Files.write(scannedPdf, TestDocumentFixtures.createScannedPdfWithoutTextLayer());
        PdfProcessor.PdfExtractionResult scannedRes = processor.processPdf(
                scannedPdf, tempDir.resolve("scansione-lin.pdf"), Duration.ofSeconds(30)
        );
        assertThat(scannedRes.pageCount()).isEqualTo(1);
        assertThat(scannedRes.scannedPagesCount()).isEqualTo(1);

        Path mixedPdf = tempDir.resolve("misto.pdf");
        Files.write(mixedPdf, TestDocumentFixtures.createMixedTextBlankAndScannedPdf(
                "Introduzione al corso di algoritmi con testo nativo completo e selezionabile."
        ));
        PdfProcessor.PdfTextScanSummary mixedSummary = processor.inspectPdfText(mixedPdf);
        assertThat(mixedSummary.pageCount()).isEqualTo(3);
        assertThat(mixedSummary.scannedPagesCount()).isEqualTo(1);
    }

    @Test
    void F_120_shouldTriggerPostUploadOcrIgnoresCoversAndIsolatedFiguresInTextbooks() {
        // Nessuna pagina scansionata -> mai OCR
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(1, 0)).isFalse();
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(250, 0)).isFalse();

        // PDF brevi (<= 5 pagine): basta 1 pagina scansionata
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(1, 1)).isTrue();
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(3, 1)).isTrue();
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(5, 1)).isTrue();

        // Libri / dispense digitali nativi (> 5 pagine) con copertina, quarta o figure isolate -> NO OCR
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(6, 1)).isFalse();
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(10, 2)).isFalse();
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(200, 2)).isFalse();
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(300, 17)).isFalse(); // 5.6% < 15%

        // PDF con una quota reale di pagine scansionate (>= 3 e >= 15%) -> SI OCR
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(20, 3)).isTrue(); // 15%
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(200, 30)).isTrue(); // 15%
        assertThat(OcrPipelineService.shouldTriggerPostUploadOcr(300, 290)).isTrue();

        // Verifica end-to-end su configurePostUploadOcr: libro nativo di 240 pagine con 2 copertine -> ocrStatus=none, zero job
        DocumentRepository repo = mock(DocumentRepository.class);
        OcrPdfProcessor ocrProc = mock(OcrPdfProcessor.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(ocrProc.isAvailable()).thenReturn(true);

        UUID docId = UUID.randomUUID();
        DocumentEntity textbook = new DocumentEntity();
        textbook.setId(docId);
        textbook.setUserId(UUID.randomUUID());
        textbook.setRenderKind("pdf");
        textbook.setPageCount(240);
        when(repo.findById(docId)).thenReturn(Optional.of(textbook));

        LibraryProperties libProps = new LibraryProperties(
                209_715_200L, 2_147_483_648L, 7200, 5_242_880,
                Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofMinutes(5), 2000L
        );
        OcrPipelineService service = new OcrPipelineService(
                repo,
                ocrProc,
                mock(PdfProcessor.class),
                mock(LanguageAndSearchConfigResolver.class),
                mock(DocumentChunkService.class),
                mock(S3Client.class),
                mock(StorageProperties.class),
                libProps,
                jdbc,
                Clock.systemUTC()
        );

        service.configurePostUploadOcr(docId, 2, "it");

        assertThat(textbook.getOcrStatus()).isEqualTo("none");
        assertThat(textbook.getOcrPagesMissingText()).isEqualTo(2);
        verify(repo).save(textbook);
        verify(jdbc, never()).update(any(String.class), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void NF_08_ocrLanguageWhitelistValidatesAllowedPacksAndBlocksInjection() {
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage(null)).isEqualTo("ita+eng");
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage("  ITA+ENG ")).isEqualTo("ita+eng");
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage("fra+eng")).isEqualTo("fra+eng");
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage("deu+eng")).isEqualTo("deu+eng");
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage("spa+eng")).isEqualTo("spa+eng");
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage("hrv+srp_latn")).isEqualTo("hrv+srp_latn");
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage("script-latn")).isEqualTo("script-latn");
        assertThat(OcrPdfProcessor.normalizeAndValidateLanguage("script-cyrl")).isEqualTo("script-cyrl");

        assertThat(OcrPdfProcessor.toTesseractLanguageArg("hrv+srp_latn")).isEqualTo("hrv+srp_latn");
        assertThat(OcrPdfProcessor.toTesseractLanguageArg("script-latn")).isEqualTo("Latin");
        assertThat(OcrPdfProcessor.toTesseractLanguageArg("script-cyrl")).isEqualTo("Cyrillic");

        assertThat(OcrPdfProcessor.parseCompletedPageFromLine("    4 Grafting")).hasValue(4);
        assertThat(OcrPdfProcessor.parseCompletedPageFromLine("   12 skipping all processing on this page")).hasValue(12);
        assertThat(OcrPdfProcessor.parseCompletedPageFromLine("    1 Start processing 1 pages concurrently")).isEmpty();

        assertThat(OcrPdfProcessor.resolveDefaultLanguageForDocument("it")).isEqualTo("ita+eng");
        assertThat(OcrPdfProcessor.resolveDefaultLanguageForDocument("fr-FR")).isEqualTo("fra+eng");
        assertThat(OcrPdfProcessor.resolveDefaultLanguageForDocument("de")).isEqualTo("deu+eng");
        assertThat(OcrPdfProcessor.resolveDefaultLanguageForDocument("es")).isEqualTo("spa+eng");
        assertThat(OcrPdfProcessor.resolveDefaultLanguageForDocument(null)).isEqualTo("ita+eng");

        assertThatThrownBy(() -> OcrPdfProcessor.normalizeAndValidateLanguage("ita;rm -rf /"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> OcrPdfProcessor.normalizeAndValidateLanguage("../eng"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> OcrPdfProcessor.normalizeAndValidateLanguage("jpn"))
                .isInstanceOf(IllegalArgumentException.class);

        // ADR 0017: default OCR_AUTO_ENQUEUE=false in entrambi i costruttori di LibraryProperties
        LibraryProperties defaultProps = new LibraryProperties(
                209_715_200L, 2_147_483_648L, 7200, 5_242_880,
                Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofMinutes(5), 2000L
        );
        assertThat(defaultProps.isOcrAutoEnqueueEnabled()).isFalse();
        LibraryProperties nullAutoProps = new LibraryProperties(
                209_715_200L, 2_147_483_648L, 7200, 5_242_880,
                Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofMinutes(5), 2000L,
                null, 80, 600, 1, 1, 3, Duration.ofMinutes(20)
        );
        assertThat(nullAutoProps.isOcrAutoEnqueueEnabled()).isFalse();
    }

    @Test
    void NF_45_ocrConcurrencyLimiterCapsParallelPermitsStrictlyAtOne() throws Exception {
        LibraryProperties libProps = new LibraryProperties(
                209_715_200L, 2_147_483_648L, 7200, 5_242_880,
                Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofMinutes(5), 2000L,
                true, 80, 600, 1, 1, 3, Duration.ofMinutes(20)
        );
        ExternalCommandRunner runner = new ExternalCommandRunner();
        OcrPdfProcessor processor = new OcrPdfProcessor(runner, new PdfProcessor(runner), libProps);
        processor.resetPeakConcurrentJobs();

        int totalTasks = 5;
        CountDownLatch readyLatch = new CountDownLatch(totalTasks);
        CountDownLatch startLatch = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(totalTasks);
        try {
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < totalTasks; i++) {
                final int idx = i;
                futures.add(pool.submit(() -> {
                    readyLatch.countDown();
                    startLatch.await(5, TimeUnit.SECONDS);
                    return processor.runWithConcurrencyPermit(() -> {
                        try {
                            Thread.sleep(50L);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                        return idx;
                    });
                }));
            }
            assertThat(readyLatch.await(5, TimeUnit.SECONDS)).isTrue();
            startLatch.countDown();
            for (Future<Integer> f : futures) {
                f.get(10, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }

        assertThat(processor.maxParallelJobs()).isEqualTo(1);
        assertThat(processor.peakConcurrentJobsObserved()).isEqualTo(1);
    }

    @Test
    void F_121_ocrPdfProcessorBuildsSafeCommandAndHandlesMissingBinary(@TempDir Path tempDir) throws Exception {
        LibraryProperties libProps = new LibraryProperties(
                209_715_200L, 2_147_483_648L, 7200, 5_242_880,
                Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofMinutes(5), 2000L
        );

        ExternalCommandRunner missingRunner = mock(ExternalCommandRunner.class);
        when(missingRunner.isBinaryAvailable("ocrmypdf")).thenReturn(false);
        OcrPdfProcessor missingProc = new OcrPdfProcessor(missingRunner, new PdfProcessor(missingRunner), libProps);

        Path src = tempDir.resolve("src.pdf");
        Path out = tempDir.resolve("out.pdf");
        Files.write(src, TestDocumentFixtures.createScannedPdfWithoutTextLayer());

        assertThatThrownBy(() -> missingProc.runOcrAndLinearize(src, out, "ita+eng", false))
                .isInstanceOf(DocumentValidationException.class)
                .hasMessageContaining("OCR");

        ExternalCommandRunner okRunner = mock(ExternalCommandRunner.class);
        when(okRunner.isBinaryAvailable("ocrmypdf")).thenReturn(true);
        when(okRunner.isBinaryAvailable("nice")).thenReturn(false);
        when(okRunner.isBinaryAvailable("qpdf")).thenReturn(false);

        List<String> capturedCmd = new ArrayList<>();
        List<Integer> reportedPages = new ArrayList<>();
        doAnswer(inv -> {
            List<String> cmd = inv.getArgument(0);
            java.util.function.Consumer<String> lineConsumer = inv.getArgument(4);
            capturedCmd.addAll(cmd);
            if (lineConsumer != null) {
                lineConsumer.accept("    1 Grafting");
                lineConsumer.accept("    1 Grafting"); // duplicato ignorato
                lineConsumer.accept("    2 skipping all processing on this page");
            }
            Path rawTarget = Path.of(cmd.getLast());
            Files.write(rawTarget, TestDocumentFixtures.createValidPdf(
                    "OCR Test", null, "Testo riconosciuto correttamente tramite OCR.", null));
            return "";
        }).when(okRunner).runStreamingWithCancel(anyList(), any(), any(), anyMap(), any(), any());

        OcrPdfProcessor okProc = new OcrPdfProcessor(okRunner, new PdfProcessor(okRunner), libProps);
        okProc.runOcrAndLinearize(src, out, "script-latn", true, reportedPages::add, () -> false);

        assertThat(capturedCmd).contains("ocrmypdf", "--verbose", "1", "--output-type", "pdf", "--optimize", "0",
                "--fast-web-view", "0", "--jobs", "1", "-l", "Latin", "--redo-ocr");
        assertThat(capturedCmd).doesNotContain("--force-ocr");
        assertThat(reportedPages).containsExactly(1, 2);
        assertThat(Files.exists(out)).isTrue();
        assertThat(Files.size(out)).isGreaterThan(0L);

        // Fallback automatico --redo-ocr -> --force-ocr quando ocrmypdf rifiuta prima di pag. 1 (es. AcroForm)
        ExternalCommandRunner fallbackRunner = mock(ExternalCommandRunner.class);
        when(fallbackRunner.isBinaryAvailable("ocrmypdf")).thenReturn(true);
        when(fallbackRunner.isBinaryAvailable("nice")).thenReturn(false);
        when(fallbackRunner.isBinaryAvailable("qpdf")).thenReturn(false);

        List<List<String>> invocations = new ArrayList<>();
        doAnswer(inv -> {
            List<String> cmd = List.copyOf(inv.getArgument(0));
            invocations.add(cmd);
            if (cmd.contains("--redo-ocr")) {
                throw new DocumentValidationException(
                        "external-command-failed",
                        "This PDF has a user fillable form. --redo-ocr is not currently possible."
                );
            }
            Path rawTarget = Path.of(cmd.getLast());
            Files.write(rawTarget, TestDocumentFixtures.createValidPdf(
                    "Fallback Force", null, "Testo da fallback force-ocr.", null));
            return "";
        }).when(fallbackRunner).runStreamingWithCancel(anyList(), any(), any(), anyMap(), any(), any());

        Path fallbackOut = tempDir.resolve("fallback-out.pdf");
        OcrPdfProcessor fallbackProc = new OcrPdfProcessor(fallbackRunner, new PdfProcessor(fallbackRunner), libProps);
        fallbackProc.runOcrAndLinearize(src, fallbackOut, "ita+eng", true, null, () -> false);

        assertThat(invocations).hasSize(2);
        assertThat(invocations.get(0)).contains("--redo-ocr");
        assertThat(invocations.get(1)).contains("--force-ocr");
        assertThat(Files.exists(fallbackOut)).isTrue();

        // Su process-timeout NON deve mai riprovare con --force-ocr
        ExternalCommandRunner timeoutRunner = mock(ExternalCommandRunner.class);
        when(timeoutRunner.isBinaryAvailable("ocrmypdf")).thenReturn(true);
        when(timeoutRunner.isBinaryAvailable("nice")).thenReturn(false);
        when(timeoutRunner.isBinaryAvailable("qpdf")).thenReturn(false);
        List<List<String>> timeoutCalls = new ArrayList<>();
        doAnswer(inv -> {
            timeoutCalls.add(List.copyOf(inv.getArgument(0)));
            throw new DocumentValidationException("process-timeout", "Timeout OCR");
        }).when(timeoutRunner).runStreamingWithCancel(anyList(), any(), any(), anyMap(), any(), any());

        OcrPdfProcessor timeoutProc = new OcrPdfProcessor(timeoutRunner, new PdfProcessor(timeoutRunner), libProps);
        assertThatThrownBy(() -> timeoutProc.runOcrAndLinearize(src, tempDir.resolve("to.pdf"), "ita+eng", true))
                .isInstanceOf(DocumentValidationException.class)
                .hasMessageContaining("Timeout");
        assertThat(timeoutCalls).hasSize(1);
    }

    @Test
    void F_120_F_121_realOcrMyPdfExtractsSearchableTextWhenInstalled(@TempDir Path tempDir) throws Exception {
        LibraryProperties libProps = new LibraryProperties(
                209_715_200L, 2_147_483_648L, 7200, 5_242_880,
                Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofMinutes(5), 2000L
        );
        ExternalCommandRunner runner = new ExternalCommandRunner();
        PdfProcessor pdfProcessor = new PdfProcessor(runner);
        OcrPdfProcessor ocrProcessor = new OcrPdfProcessor(runner, pdfProcessor, libProps);
        Assumptions.assumeTrue(ocrProcessor.isAvailable(), "ocrmypdf non installato su questa macchina locale");

        Path scanned = tempDir.resolve("dijkstra-scan.pdf");
        Path ocrOut = tempDir.resolve("dijkstra-ocr.pdf");
        Files.write(scanned, TestDocumentFixtures.createScannedPdfWithRenderedText("ALGORITMO DI DIJKSTRA"));

        assertThat(pdfProcessor.inspectPdfText(scanned).scannedPagesCount()).isEqualTo(1);

        ocrProcessor.runOcrAndLinearize(scanned, ocrOut, "ita+eng", false);

        PdfProcessor.PdfTextScanSummary after = pdfProcessor.inspectPdfText(ocrOut);
        assertThat(after.pageCount()).isEqualTo(1);
        assertThat(after.extractedText().toUpperCase()).contains("DIJKSTRA");
    }
}
