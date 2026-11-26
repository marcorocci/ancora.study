package study.ancora.library.pipeline;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.UUID;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.LibraryProperties;
import study.ancora.library.SupportedFormat;
import study.ancora.storage.StorageProperties;

/**
 * Esegue i passi della pipeline sul singolo documento:
 * scarica original_key da S3 -> valida con Tika e controlli anti-DRM/anti-bomba ->
 * linearizza PDF o converte in EPUB -> rileva lingua per tsv -> genera copertina WebP <= 400 px ->
 * carica render_key e cover_key su S3 e imposta stato 'ready' (F-11, F-12, NF-08, NF-23, NF-34).
 */
@Service
public class DocumentPipelineService {

    private static final Logger log = LoggerFactory.getLogger(DocumentPipelineService.class);

    private final DocumentRepository documentRepository;
    private final FormatAndDrmDetector formatDetector;
    private final PdfProcessor pdfProcessor;
    private final EbookAndDocumentConverter ebookConverter;
    private final LanguageAndSearchConfigResolver languageResolver;
    private final CoverWebpGenerator coverGenerator;
    private final DocumentChunkService documentChunkService;
    private final OcrPipelineService ocrPipelineService;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final LibraryProperties libraryProperties;

    public DocumentPipelineService(
            DocumentRepository documentRepository,
            FormatAndDrmDetector formatDetector,
            PdfProcessor pdfProcessor,
            EbookAndDocumentConverter ebookConverter,
            LanguageAndSearchConfigResolver languageResolver,
            CoverWebpGenerator coverGenerator,
            DocumentChunkService documentChunkService,
            OcrPipelineService ocrPipelineService,
            S3Client s3Client,
            StorageProperties storageProperties,
            LibraryProperties libraryProperties
    ) {
        this.documentRepository = documentRepository;
        this.formatDetector = formatDetector;
        this.pdfProcessor = pdfProcessor;
        this.ebookConverter = ebookConverter;
        this.languageResolver = languageResolver;
        this.coverGenerator = coverGenerator;
        this.documentChunkService = documentChunkService;
        this.ocrPipelineService = ocrPipelineService;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.libraryProperties = libraryProperties;
    }

    public void processDocument(UUID documentId) {
        DocumentEntity doc = documentRepository.findById(documentId).orElse(null);
        if (doc == null) {
            return;
        }

        markProcessing(doc);

        Path workDir = null;
        try {
            workDir = Files.createTempDirectory("ancora-doc-" + documentId);
            String originalFilename = extractFilename(doc.getOriginalKey());
            Path sourceFile = workDir.resolve("original-" + originalFilename);

            s3Client.getObject(
                    GetObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(doc.getOriginalKey())
                            .build(),
                    ResponseTransformer.toFile(sourceFile)
            );

            SupportedFormat detected = formatDetector.detectAndValidate(sourceFile, originalFilename);

            String title;
            String author;
            String declaredLang = null;
            Integer pageCount = null;
            int scannedPagesCount = 0;
            String extractedText;
            BufferedImage coverSource;
            String renderExtension;
            Path renderFile;

            if (detected == SupportedFormat.PDF) {
                renderExtension = "pdf";
                renderFile = workDir.resolve("render.pdf");
                PdfProcessor.PdfExtractionResult pdfRes = pdfProcessor.processPdf(
                        sourceFile,
                        renderFile,
                        libraryProperties.processTimeout()
                );
                title = pdfRes.title() != null ? pdfRes.title() : doc.getTitle();
                author = pdfRes.author();
                pageCount = pdfRes.pageCount();
                scannedPagesCount = pdfRes.scannedPagesCount();
                extractedText = pdfRes.extractedText();
                coverSource = pdfRes.coverImage();

                uploadRenderFile(doc, detected, renderExtension, renderFile);
            } else {
                renderExtension = detected.convertsToEpub() ? "epub" : detected.code();
                renderFile = workDir.resolve("render." + renderExtension);
                EbookAndDocumentConverter.EbookProcessingResult ebookRes = ebookConverter.processNonPdf(
                        detected,
                        sourceFile,
                        renderFile,
                        doc.getTitle(),
                        libraryProperties.processTimeout()
                );
                title = ebookRes.title() != null ? ebookRes.title() : doc.getTitle();
                author = ebookRes.author();
                declaredLang = ebookRes.declaredLanguage();
                pageCount = ebookRes.pageCount();
                extractedText = ebookRes.extractedText();
                coverSource = ebookRes.coverImage();

                uploadRenderFile(doc, detected, renderExtension, renderFile);
            }

            String detectedLanguage = languageResolver.detectLanguage(extractedText, declaredLang);
            String searchConfig = LanguageAndSearchConfigResolver.toPostgresSearchConfig(detectedLanguage);

            byte[] coverWebp = coverGenerator.toWebpCover(coverSource, title, author, detected.code());
            String coverKey = "users/" + doc.getUserId() + "/documents/" + doc.getId() + "/cover.webp";
            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(coverKey)
                            .contentType("image/webp")
                            .build(),
                    RequestBody.fromBytes(coverWebp)
            );

            saveReadyResult(
                    doc.getId(),
                    detected,
                    renderExtension,
                    coverKey,
                    title,
                    author,
                    detectedLanguage,
                    searchConfig,
                    pageCount,
                    extractedText
            );
            documentChunkService.indexRenderedFile(
                    doc.getUserId(),
                    doc.getId(),
                    detected.renderKind(),
                    renderExtension,
                    renderFile,
                    extractedText,
                    searchConfig
            );
            if (detected == SupportedFormat.PDF) {
                ocrPipelineService.configurePostUploadOcr(doc.getId(), scannedPagesCount, detectedLanguage);
            }
            log.info("Processed document ready documentId={} format={} language={} scannedPages={}",
                    documentId, detected.code(), detectedLanguage, scannedPagesCount);
        } catch (DocumentValidationException ex) {
            markFailed(doc.getId(), ex.getMessage());
            throw ex;
        } catch (IOException ex) {
            throw new IllegalStateException("Errore I/O temporaneo durante l'elaborazione del documento", ex);
        } finally {
            deleteDirectoryQuietly(workDir);
        }
    }

    private void uploadRenderFile(
            DocumentEntity doc,
            SupportedFormat detected,
            String renderExtension,
            Path renderFile
    ) {
        String renderKey = "users/" + doc.getUserId() + "/documents/" + doc.getId() + "/render." + renderExtension;
        s3Client.putObject(
                PutObjectRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(renderKey)
                        .contentType(detected.renderContentType())
                        .build(),
                RequestBody.fromFile(renderFile)
        );
    }

    @Transactional
    protected void markProcessing(DocumentEntity doc) {
        doc.setStatus("processing");
        doc.setError(null);
        documentRepository.save(doc);
    }

    @Transactional
    protected void saveReadyResult(
            UUID documentId,
            SupportedFormat format,
            String renderExtension,
            String coverKey,
            String title,
            String author,
            String language,
            String searchConfig,
            Integer pageCount,
            String extractedText
    ) {
        DocumentEntity fresh = documentRepository.findById(documentId).orElse(null);
        if (fresh == null) {
            return;
        }
        fresh.setOriginalFormat(format.code());
        fresh.setRenderKind(format.renderKind());
        fresh.setRenderKey("users/" + fresh.getUserId() + "/documents/" + fresh.getId() + "/render." + renderExtension);
        fresh.setCoverKey(coverKey);
        fresh.setTitle(truncate(title, 500));
        fresh.setAuthor(author != null ? truncate(author, 300) : null);
        fresh.setLanguage(language);
        fresh.setSearchConfig(searchConfig);
        fresh.setPageCount(pageCount);
        fresh.setExtractedText(extractedText);
        fresh.setStatus("ready");
        fresh.setError(null);
        documentRepository.save(fresh);
    }

    @Transactional
    public void markFailed(UUID documentId, String readableError) {
        DocumentEntity fresh = documentRepository.findById(documentId).orElse(null);
        if (fresh == null) {
            return;
        }
        fresh.setStatus("failed");
        fresh.setError(readableError);
        documentRepository.save(fresh);
    }

    private static String extractFilename(String s3Key) {
        int slash = s3Key.lastIndexOf('/');
        return slash >= 0 ? s3Key.substring(slash + 1) : s3Key;
    }

    private static String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }

    private static void deleteDirectoryQuietly(Path dir) {
        if (dir == null || !Files.exists(dir)) {
            return;
        }
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }
}
