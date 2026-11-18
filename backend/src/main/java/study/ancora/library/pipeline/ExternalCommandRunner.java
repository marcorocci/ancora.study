package study.ancora.library.pipeline;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Esecutore di processi esterni (qpdf, pandoc) con timeout rigoroso (NF-08).
 */
@Component
public class ExternalCommandRunner {

    private static final Logger log = LoggerFactory.getLogger(ExternalCommandRunner.class);

    public boolean isBinaryAvailable(String binaryName) {
        try {
            Process process = new ProcessBuilder(binaryName, "--version")
                    .redirectErrorStream(true)
                    .start();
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
        Process process = null;
        try {
            ProcessBuilder pb = new ProcessBuilder(command);
            if (workingDir != null) {
                pb.directory(workingDir.toFile());
            }
            pb.redirectErrorStream(true);
            process = pb.start();

            boolean finished = process.waitFor(timeout.toMillis(), TimeUnit.MILLISECONDS);
            if (!finished) {
                process.destroyForcibly();
                throw new DocumentValidationException(
                        "process-timeout",
                        "L'elaborazione del file ha superato il tempo massimo di "
                                + timeout.toMinutes() + " minuti."
                );
            }

            int exitCode = process.exitValue();
            if (exitCode != 0) {
                byte[] out = process.getInputStream().readNBytes(512);
                log.warn("External tool {} exited with code {}", command.getFirst(), exitCode);
                throw new DocumentValidationException(
                        "conversion-failed",
                        "Impossibile convertire o normalizzare il file ("
                                + new String(out, StandardCharsets.UTF_8).replaceAll("\\s+", " ").trim() + ")."
                );
            }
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
        }
    }
}
