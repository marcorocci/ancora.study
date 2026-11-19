package study.ancora.media;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;
import javax.imageio.ImageIO;
import org.springframework.stereotype.Component;
import study.ancora.library.LibraryProperties;
import study.ancora.library.pipeline.DocumentValidationException;
import study.ancora.library.pipeline.ExternalCommandRunner;

/**
 * Validazione ffprobe e codifica ffmpeg per audio Opus ~48 kbps (F-77, NF-27),
 * video leggero H.264 480p con faststart (F-80, NF-27) e suddivisione in pezzi per gpt-transcribe (F-74).
 *
 * Applica rigorosamente il tetto di concorrenza {@code maxParallelFfmpeg} (predefinito: 2)
 * e l'esecuzione a bassa priorità (nice) per proteggere la VPS (NF-45).
 */
@Component
public class FfmpegMediaProcessor {

    private final ExternalCommandRunner commandRunner;
    private final LibraryProperties libraryProperties;
    private final MediaProperties mediaProperties;
    private final ObjectMapper objectMapper;
    private final Semaphore ffmpegSemaphore;
    private final AtomicInteger activeJobs = new AtomicInteger(0);
    private final AtomicInteger peakConcurrentJobs = new AtomicInteger(0);

    public FfmpegMediaProcessor(
            ExternalCommandRunner commandRunner,
            LibraryProperties libraryProperties,
            MediaProperties mediaProperties,
            ObjectMapper objectMapper
    ) {
        this.commandRunner = commandRunner;
        this.libraryProperties = libraryProperties;
        this.mediaProperties = mediaProperties;
        this.objectMapper = objectMapper;
        this.ffmpegSemaphore = new Semaphore(Math.max(1, mediaProperties.maxParallelFfmpeg()), true);
    }

    public record MediaProbeInfo(
            long durationMs,
            boolean hasAudio,
            boolean hasVideo,
            Integer width,
            Integer height
    ) {
    }

    public record AudioChunkFile(
            int index,
            long offsetMs,
            long durationMs,
            Path file
    ) {
    }

    public int maxParallelJobs() {
        return Math.max(1, mediaProperties.maxParallelFfmpeg());
    }

    public int peakConcurrentJobsObserved() {
        return peakConcurrentJobs.get();
    }

    public void resetPeakConcurrentJobs() {
        peakConcurrentJobs.set(0);
    }

    public <T> T runWithConcurrencyPermit(PermitTask<T> task) {
        boolean acquired = false;
        try {
            ffmpegSemaphore.acquire();
            acquired = true;
            int current = activeJobs.incrementAndGet();
            peakConcurrentJobs.accumulateAndGet(current, Math::max);
            return task.execute();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Attesa slot ffmpeg interrotta", ex);
        } finally {
            if (acquired) {
                activeJobs.decrementAndGet();
                ffmpegSemaphore.release();
            }
        }
    }

    @FunctionalInterface
    public interface PermitTask<T> {
        T execute();
    }

    public MediaProbeInfo probeAndValidate(Path sourceFile, SupportedMediaFormat declaredFormat) {
        try {
            if (!Files.exists(sourceFile) || Files.size(sourceFile) <= 0) {
                throw new DocumentValidationException("malformed-media", "Il file multimediale caricato è vuoto.");
            }
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-media", "Impossibile leggere il file multimediale.");
        }

        if (!commandRunner.isBinaryAvailable("ffprobe")) {
            throw new IllegalStateException("ffprobe non disponibile nel sistema worker");
        }

        String jsonOutput;
        try {
            jsonOutput = commandRunner.runAndCaptureOutput(
                    List.of(
                            "ffprobe",
                            "-v", "error",
                            "-show_entries", "format=duration,format_name:stream=codec_type,codec_name,width,height",
                            "-of", "json",
                            sourceFile.toAbsolutePath().toString()
                    ),
                    sourceFile.getParent(),
                    Duration.ofSeconds(45)
            );
        } catch (DocumentValidationException ex) {
            throw new DocumentValidationException(
                    "malformed-media",
                    "Il file non è un audio o video valido oppure è danneggiato."
            );
        }

        try {
            JsonNode root = objectMapper.readTree(jsonOutput);
            JsonNode streams = root.path("streams");
            boolean hasAudio = false;
            boolean hasVideo = false;
            Integer width = null;
            Integer height = null;

            if (streams.isArray()) {
                for (JsonNode stream : streams) {
                    String codecType = stream.path("codec_type").asText("");
                    if ("audio".equalsIgnoreCase(codecType)) {
                        hasAudio = true;
                    } else if ("video".equalsIgnoreCase(codecType)) {
                        String codecName = stream.path("codec_name").asText("");
                        // Ignora cover art statiche incorporate negli MP3/M4A come mjpeg/png
                        if (!"mjpeg".equalsIgnoreCase(codecName) && !"png".equalsIgnoreCase(codecName)) {
                            hasVideo = true;
                            if (stream.hasNonNull("width")) {
                                width = stream.get("width").asInt();
                            }
                            if (stream.hasNonNull("height")) {
                                height = stream.get("height").asInt();
                            }
                        }
                    }
                }
            }

            if (!hasAudio && !hasVideo) {
                throw new DocumentValidationException(
                        "malformed-media",
                        "Il file caricato non contiene tracce audio né video leggibili."
                );
            }

            String durText = root.path("format").path("duration").asText("");
            double durationSec = durText.isBlank() ? 0.0 : Double.parseDouble(durText);
            if (durationSec <= 0.0) {
                throw new DocumentValidationException(
                        "malformed-media",
                        "Impossibile determinare la durata del file multimediale."
                );
            }
            if (durationSec > libraryProperties.maxMediaDurationSeconds()) {
                long maxHours = Math.max(1, libraryProperties.maxMediaDurationSeconds() / 3600);
                throw new DocumentValidationException(
                        "media-too-long",
                        "Il file supera la durata massima consentita di " + maxHours + " ore per video e audio."
                );
            }

            long durationMs = Math.max(1L, Math.round(durationSec * 1000.0));
            return new MediaProbeInfo(durationMs, hasAudio, hasVideo || declaredFormat.hasVideo() && hasVideo, width, height);
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new DocumentValidationException(
                    "malformed-media",
                    "Metadati multimediali illeggibili o corrotti."
            );
        }
    }

    public void extractOpusAudio(Path sourceFile, Path outputOpusFile) {
        runWithConcurrencyPermit(() -> {
            List<String> cmd = withLowPriority(List.of(
                    "ffmpeg",
                    "-y",
                    "-v", "error",
                    "-i", sourceFile.toAbsolutePath().toString(),
                    "-vn",
                    "-ac", "1",
                    "-ar", "24000",
                    "-c:a", "libopus",
                    "-b:a", "48k",
                    outputOpusFile.toAbsolutePath().toString()
            ), 10);
            commandRunner.runWithTimeout(cmd, sourceFile.getParent(), libraryProperties.processTimeout());
            return null;
        });
    }

    public BufferedImage extractVideoFrameOrNull(Path sourceFile, long durationMs) {
        return runWithConcurrencyPermit(() -> {
            try {
                Path framePng = sourceFile.getParent().resolve("cover-frame.png");
                double seekSec = Math.min(2.0, Math.max(0.0, (durationMs / 1000.0) * 0.15));
                List<String> cmd = withLowPriority(List.of(
                        "ffmpeg",
                        "-y",
                        "-v", "error",
                        "-ss", String.format(Locale.ROOT, "%.2f", seekSec),
                        "-i", sourceFile.toAbsolutePath().toString(),
                        "-frames:v", "1",
                        framePng.toAbsolutePath().toString()
                ), 10);
                commandRunner.runWithTimeout(cmd, sourceFile.getParent(), Duration.ofSeconds(30));
                if (Files.exists(framePng) && Files.size(framePng) > 0) {
                    return ImageIO.read(framePng.toFile());
                }
            } catch (Exception ignored) {
                // Fallback su copertina tipografica se il frame non è estraibile
            }
            return null;
        });
    }

    public void transcodeVideo480pFaststart(Path sourceFile, Path outputMp4File) {
        runWithConcurrencyPermit(() -> {
            List<String> cmd = withLowPriority(List.of(
                    "ffmpeg",
                    "-y",
                    "-v", "error",
                    "-i", sourceFile.toAbsolutePath().toString(),
                    "-vf", "scale=-2:'min(480,ih)'",
                    "-c:v", "libx264",
                    "-preset", "veryfast",
                    "-crf", "28",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-b:a", "96k",
                    "-movflags", "+faststart",
                    outputMp4File.toAbsolutePath().toString()
            ), 15);
            commandRunner.runWithTimeout(cmd, sourceFile.getParent(), libraryProperties.processTimeout());
            return null;
        });
    }

    public List<AudioChunkFile> splitAudioIntoChunks(
            Path audioFile,
            long totalDurationMs,
            int chunkSeconds
    ) {
        long safeChunkMs = Math.max(5_000L, chunkSeconds * 1000L);
        if (totalDurationMs <= safeChunkMs) {
            return List.of(new AudioChunkFile(0, 0L, totalDurationMs, audioFile));
        }

        return runWithConcurrencyPermit(() -> {
            List<AudioChunkFile> chunks = new ArrayList<>();
            long offsetMs = 0L;
            int idx = 0;
            while (offsetMs < totalDurationMs) {
                long sliceMs = Math.min(safeChunkMs, totalDurationMs - offsetMs);
                Path chunkPath = audioFile.getParent().resolve(String.format(Locale.ROOT, "chunk-%03d.ogg", idx));
                List<String> cmd = withLowPriority(List.of(
                        "ffmpeg",
                        "-y",
                        "-v", "error",
                        "-ss", String.format(Locale.ROOT, "%.3f", offsetMs / 1000.0),
                        "-t", String.format(Locale.ROOT, "%.3f", sliceMs / 1000.0),
                        "-i", audioFile.toAbsolutePath().toString(),
                        "-c:a", "libopus",
                        "-ac", "1",
                        "-b:a", "48k",
                        chunkPath.toAbsolutePath().toString()
                ), 10);
                commandRunner.runWithTimeout(cmd, audioFile.getParent(), libraryProperties.processTimeout());
                chunks.add(new AudioChunkFile(idx, offsetMs, sliceMs, chunkPath));
                offsetMs += sliceMs;
                idx++;
            }
            return chunks;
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
