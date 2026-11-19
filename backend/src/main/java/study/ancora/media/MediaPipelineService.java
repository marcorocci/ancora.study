package study.ancora.media;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.UUID;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.pipeline.CoverWebpGenerator;
import study.ancora.library.pipeline.DocumentValidationException;
import study.ancora.storage.StorageProperties;

/**
 * Pipeline di elaborazione dei file video e audio caricati o importati da link diretto:
 * 1) {@code PROCESS_MEDIA}: validazione ffprobe (max 2h), estrazione immediata Opus ~48 kbps (F-77, NF-27),
 *    copertina WebP, stato {@code ready} e accodamento eventuale ricodifica leggera 480p.
 * 2) {@code TRANSCODE_VIDEO_LOW}: versione MP4 H.264 480p +faststart a bassa priorità (F-80, NF-27, NF-45).
 */
@Service
public class MediaPipelineService {

    public static final String JOB_TYPE_PROCESS_MEDIA = "PROCESS_MEDIA";
    public static final String JOB_TYPE_TRANSCODE_VIDEO_LOW = "TRANSCODE_VIDEO_LOW";
    private static final Logger log = LoggerFactory.getLogger(MediaPipelineService.class);

    private final DocumentRepository documentRepository;
    private final FfmpegMediaProcessor ffmpegProcessor;
    private final CoverWebpGenerator coverGenerator;
    private final S3Client s3Client;
    private final StorageProperties storageProperties;
    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    public MediaPipelineService(
            DocumentRepository documentRepository,
            FfmpegMediaProcessor ffmpegProcessor,
            CoverWebpGenerator coverGenerator,
            S3Client s3Client,
            StorageProperties storageProperties,
            JdbcTemplate jdbcTemplate,
            Clock clock
    ) {
        this.documentRepository = documentRepository;
        this.ffmpegProcessor = ffmpegProcessor;
        this.coverGenerator = coverGenerator;
        this.s3Client = s3Client;
        this.storageProperties = storageProperties;
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    public void processMedia(UUID documentId) {
        DocumentEntity doc = documentRepository.findById(documentId).orElse(null);
        if (doc == null) {
            return;
        }
        markProcessing(doc.getId());

        Path workDir = null;
        try {
            workDir = Files.createTempDirectory("ancora-media-" + documentId);
            SupportedMediaFormat declared = SupportedMediaFormat.fromExtension("x." + doc.getOriginalFormat())
                    .orElse(SupportedMediaFormat.MP4);
            Path sourceFile = workDir.resolve("source." + declared.code());

            s3Client.getObject(
                    GetObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(doc.getOriginalKey())
                            .build(),
                    ResponseTransformer.toFile(sourceFile)
            );

            FfmpegMediaProcessor.MediaProbeInfo probe = ffmpegProcessor.probeAndValidate(sourceFile, declared);

            String audioKey = null;
            if (probe.hasAudio()) {
                Path opusFile = workDir.resolve("audio.opus");
                ffmpegProcessor.extractOpusAudio(sourceFile, opusFile);
                audioKey = "users/" + doc.getUserId() + "/documents/" + doc.getId() + "/audio.opus";
                s3Client.putObject(
                        PutObjectRequest.builder()
                                .bucket(storageProperties.bucket())
                                .key(audioKey)
                                .contentType("audio/ogg")
                                .build(),
                        RequestBody.fromFile(opusFile)
                );
            }

            BufferedImage frame = probe.hasVideo()
                    ? ffmpegProcessor.extractVideoFrameOrNull(sourceFile, probe.durationMs())
                    : null;
            byte[] coverWebp = coverGenerator.toWebpCover(frame, doc.getTitle(), doc.getAuthor(), declared.code());
            String coverKey = "users/" + doc.getUserId() + "/documents/" + doc.getId() + "/cover.webp";
            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(coverKey)
                            .contentType("image/webp")
                            .build(),
                    RequestBody.fromBytes(coverWebp)
            );

            saveMediaReady(doc.getId(), probe.durationMs(), audioKey, coverKey, probe.hasVideo());
            log.info("Processed media ready documentId={} durationMs={} hasVideo={}",
                    documentId, probe.durationMs(), probe.hasVideo());
        } catch (DocumentValidationException ex) {
            markFailed(doc.getId(), ex.getMessage());
            throw ex;
        } catch (IOException ex) {
            throw new IllegalStateException("Errore I/O temporaneo nell'elaborazione media", ex);
        } finally {
            deleteQuietly(workDir);
        }
    }

    public void transcodeVideoLow(UUID documentId) {
        DocumentEntity doc = documentRepository.findById(documentId).orElse(null);
        if (doc == null || doc.getOriginalKey() == null || doc.getOriginalKey().isBlank()) {
            return;
        }

        Path workDir = null;
        try {
            workDir = Files.createTempDirectory("ancora-low480-" + documentId);
            Path sourceFile = workDir.resolve("source." + doc.getOriginalFormat());
            Path lowMp4 = workDir.resolve("video-480p.mp4");

            s3Client.getObject(
                    GetObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(doc.getOriginalKey())
                            .build(),
                    ResponseTransformer.toFile(sourceFile)
            );

            ffmpegProcessor.transcodeVideo480pFaststart(sourceFile, lowMp4);

            String lowKey = "users/" + doc.getUserId() + "/documents/" + doc.getId() + "/video-480p.mp4";
            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(lowKey)
                            .contentType("video/mp4")
                            .build(),
                    RequestBody.fromFile(lowMp4)
            );

            saveLowVideoKey(doc.getId(), lowKey);
            log.info("Generated 480p faststart video documentId={}", documentId);
        } catch (IOException ex) {
            throw new IllegalStateException("Errore I/O durante ricodifica 480p", ex);
        } finally {
            deleteQuietly(workDir);
        }
    }

    @Transactional
    protected void markProcessing(UUID documentId) {
        documentRepository.findById(documentId).ifPresent(d -> {
            d.setStatus("processing");
            d.setError(null);
            documentRepository.save(d);
        });
    }

    @Transactional
    protected void saveMediaReady(
            UUID documentId,
            long durationMs,
            String audioKey,
            String coverKey,
            boolean enqueueLowVideo
    ) {
        DocumentEntity fresh = documentRepository.findById(documentId).orElse(null);
        if (fresh == null) {
            return;
        }
        Instant now = Instant.now(clock);
        fresh.setDurationMs(durationMs);
        fresh.setAudioKey(audioKey);
        fresh.setCoverKey(coverKey);
        fresh.setRenderKey(fresh.getOriginalKey());
        fresh.setStatus("ready");
        fresh.setError(null);
        fresh.setUpdatedAt(now);
        documentRepository.save(fresh);

        if (enqueueLowVideo) {
            Timestamp ts = Timestamp.from(now);
            jdbcTemplate.update(
                    """
                    INSERT INTO jobs (id, user_id, type, document_id, status, attempts, max_attempts, run_after, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'queued', 0, 2, ?, ?, ?)
                    """,
                    UUID.randomUUID(),
                    fresh.getUserId(),
                    JOB_TYPE_TRANSCODE_VIDEO_LOW,
                    fresh.getId(),
                    ts,
                    ts,
                    ts
            );
        }
    }

    @Transactional
    protected void saveLowVideoKey(UUID documentId, String lowKey) {
        documentRepository.findById(documentId).ifPresent(d -> {
            d.setVideoLowKey(lowKey);
            d.setUpdatedAt(Instant.now(clock));
            documentRepository.save(d);
        });
    }

    @Transactional
    public void markFailed(UUID documentId, String readableError) {
        documentRepository.findById(documentId).ifPresent(d -> {
            d.setStatus("failed");
            d.setError(readableError);
            d.setUpdatedAt(Instant.now(clock));
            documentRepository.save(d);
        });
    }

    private static void deleteQuietly(Path dir) {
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
