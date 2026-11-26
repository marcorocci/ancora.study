package study.ancora.library.pipeline;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Esecutore di processi esterni (qpdf, pandoc, ffmpeg, ffprobe, ocrmypdf) con timeout rigoroso
 * e variabili d'ambiente opzionali (es. OMP_THREAD_LIMIT=1 per Tesseract) (NF-08, NF-45).
 */
@Component
public class ExternalCommandRunner {

    private static final Logger log = LoggerFactory.getLogger(ExternalCommandRunner.class);

    public boolean isBinaryAvailable(String binaryName) {
        String lower = binaryName.toLowerCase(Locale.ROOT);
        String versionFlag = (lower.startsWith("ffmpeg") || lower.startsWith("ffprobe"))
                ? "-version"
                : "--version";
        try {
            Process process = new ProcessBuilder(binaryName, versionFlag)
                    .redirectErrorStream(true)
                    .start();
            process.getInputStream().readAllBytes();
            boolean finished = process.waitFor(5, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                return false;
            }
            return process.exitValue() == 0;
        } catch (Exception ex) {
            return false;
        }
    }

    public void runWithTimeout(List<String> command, Path workingDir, Duration timeout) {
        runAndCaptureOutput(command, workingDir, timeout, Map.of());
    }

    public void runWithTimeout(
            List<String> command,
            Path workingDir,
            Duration timeout,
            Map<String, String> extraEnv
    ) {
        runAndCaptureOutput(command, workingDir, timeout, extraEnv);
    }

    public String runAndCaptureOutput(List<String> command, Path workingDir, Duration timeout) {
        return runAndCaptureOutput(command, workingDir, timeout, Map.of());
    }

    public String runAndCaptureOutput(
            List<String> command,
            Path workingDir,
            Duration timeout,
            Map<String, String> extraEnv
    ) {
        Process process = null;
        try {
            ProcessBuilder pb = new ProcessBuilder(command);
            if (workingDir != null) {
                pb.directory(workingDir.toFile());
            }
            if (extraEnv != null && !extraEnv.isEmpty()) {
                pb.environment().putAll(extraEnv);
            }
            pb.redirectErrorStream(true);
            process = pb.start();

            Process started = process;
            CompletableFuture<byte[]> stdoutFuture = CompletableFuture.supplyAsync(() -> {
                try {
                    return started.getInputStream().readAllBytes();
                } catch (IOException ex) {
                    return new byte[0];
                }
            });

            boolean finished = process.waitFor(timeout.toMillis(), TimeUnit.MILLISECONDS);
            if (!finished) {
                process.destroyForcibly();
                throw new DocumentValidationException(
                        "process-timeout",
                        "L'elaborazione del file ha superato il tempo massimo di "
                                + Math.max(1L, timeout.toMinutes()) + " minuti."
                );
            }

            byte[] outBytes = stdoutFuture.get(5, TimeUnit.SECONDS);
            String output = new String(outBytes, StandardCharsets.UTF_8);

            int exitCode = process.exitValue();
            if (exitCode != 0) {
                String snippet = output.length() > 512 ? output.substring(output.length() - 512) : output;
                log.warn("External tool {} exited with code {}", command.getFirst(), exitCode);
                throw new DocumentValidationException(
                        "conversion-failed",
                        "Impossibile convertire o normalizzare il file ("
                                + snippet.replaceAll("\\s+", " ").trim() + ")."
                );
            }
            return output;
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            if (process != null) {
                process.destroyForcibly();
            }
            throw new IllegalStateException("Processo esterno interrotto", ex);
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile avviare il processo esterno " + command.getFirst(), ex);
        } catch (Exception ex) {
            throw new IllegalStateException("Errore durante la lettura dell'output del processo esterno", ex);
        }
    }
}
