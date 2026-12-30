package study.ancora.library.pipeline;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Esecutore di processi esterni (qpdf, pandoc, ffmpeg, ffprobe, ocrmypdf) con timeout rigoroso,
 * streaming riga per riga, annullamento reattivo con terminazione dell'intero albero processi
 * e variabili d'ambiente opzionali (es. OMP_THREAD_LIMIT=1 per Tesseract) (NF-08, NF-45, ADR 0017).
 */
@Component
public class ExternalCommandRunner {

    private static final Logger log = LoggerFactory.getLogger(ExternalCommandRunner.class);
    private static final int TAIL_BUFFER_MAX_CHARS = 2_048;
    private static final long CANCEL_POLL_MILLIS = 500L;
    private static final long GRACEFUL_STOP_WAIT_MILLIS = 300L;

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
                terminateProcessTree(process);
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
            ProcessBuilder pb = buildProcessBuilder(command, workingDir, extraEnv);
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
                terminateProcessTree(process);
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
                terminateProcessTree(process);
            }
            throw new IllegalStateException("Processo esterno interrotto", ex);
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile avviare il processo esterno " + command.getFirst(), ex);
        } catch (Exception ex) {
            throw new IllegalStateException("Errore durante la lettura dell'output del processo esterno", ex);
        }
    }

    /**
     * Esegue un processo lungo (es. {@code ocrmypdf --verbose 1}) leggendo stdout/stderr su un thread
     * dedicato mentre il thread chiamante controlla timeout e {@code isCancelRequested} ogni 500 ms.
     * In caso di annullamento o timeout termina sia i figli ({@code tesseract}, {@code gs}) sia il padre
     * raccogliendo i discendenti PRIMA di uccidere il processo radice.
     */
    public void runStreamingWithCancel(
            List<String> command,
            Path workingDir,
            Duration timeout,
            Map<String, String> extraEnv,
            Consumer<String> onLine,
            BooleanSupplier isCancelRequested
    ) {
        if (isCancelRequested != null && isCancelRequested.getAsBoolean()) {
            throw new OcrCancelledException("Elaborazione OCR annullata dall'utente.");
        }

        Process process = null;
        try {
            ProcessBuilder pb = buildProcessBuilder(command, workingDir, extraEnv);
            process = pb.start();

            Process started = process;
            StringBuilder tailBuf = new StringBuilder(512);
            CompletableFuture<Void> readerFuture = CompletableFuture.runAsync(() -> {
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(started.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        synchronized (tailBuf) {
                            if (!tailBuf.isEmpty()) {
                                tailBuf.append('\n');
                            }
                            tailBuf.append(line);
                            if (tailBuf.length() > TAIL_BUFFER_MAX_CHARS) {
                                tailBuf.delete(0, tailBuf.length() - TAIL_BUFFER_MAX_CHARS);
                            }
                        }
                        if (onLine != null) {
                            try {
                                onLine.accept(line);
                            } catch (Exception ignored) {
                                // Un errore temporaneo del callback di avanzamento non deve bloccare il reader
                            }
                        }
                    }
                } catch (IOException ignored) {
                    // Stream chiuso in seguito a terminazione del processo
                }
            });

            long deadlineNanos = System.nanoTime() + timeout.toNanos();
            boolean finished = false;
            while (!finished) {
                if (isCancelRequested != null && isCancelRequested.getAsBoolean()) {
                    terminateProcessTree(process);
                    awaitReaderQuietly(readerFuture);
                    throw new OcrCancelledException("Elaborazione OCR annullata dall'utente.");
                }
                long remainingMs = TimeUnit.NANOSECONDS.toMillis(deadlineNanos - System.nanoTime());
                if (remainingMs <= 0L) {
                    terminateProcessTree(process);
                    awaitReaderQuietly(readerFuture);
                    throw new DocumentValidationException(
                            "process-timeout",
                            "L'elaborazione del file ha superato il tempo massimo di "
                                    + Math.max(1L, timeout.toMinutes()) + " minuti."
                    );
                }
                finished = process.waitFor(Math.min(CANCEL_POLL_MILLIS, remainingMs), TimeUnit.MILLISECONDS);
            }

            awaitReaderQuietly(readerFuture);

            if (isCancelRequested != null && isCancelRequested.getAsBoolean()) {
                throw new OcrCancelledException("Elaborazione OCR annullata dall'utente.");
            }

            int exitCode = process.exitValue();
            if (exitCode != 0) {
                String tail;
                synchronized (tailBuf) {
                    tail = tailBuf.toString();
                }
                String snippet = tail.length() > 512 ? tail.substring(tail.length() - 512) : tail;
                log.warn("External tool {} exited with code {}", command.getFirst(), exitCode);
                throw new DocumentValidationException(
                        "conversion-failed",
                        "Impossibile convertire o normalizzare il file ("
                                + snippet.replaceAll("\\s+", " ").trim() + ")."
                );
            }
        } catch (OcrCancelledException | DocumentValidationException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            if (process != null) {
                terminateProcessTree(process);
            }
            throw new IllegalStateException("Processo esterno interrotto", ex);
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile avviare il processo esterno " + command.getFirst(), ex);
        } catch (Exception ex) {
            if (process != null && process.isAlive()) {
                terminateProcessTree(process);
            }
            throw new IllegalStateException("Errore durante l'esecuzione del processo esterno", ex);
        }
    }

    static void terminateProcessTree(Process process) {
        if (process == null) {
            return;
        }
        List<ProcessHandle> descendants = List.of();
        try {
            // Raccoglie l'albero discendenti PRIMA di terminare il padre per evitare reparenting a PID 1 su Linux
            descendants = process.toHandle().descendants().toList();
        } catch (Exception ignored) {
        }
        for (ProcessHandle child : descendants) {
            try {
                child.destroy();
            } catch (Exception ignored) {
            }
        }
        try {
            process.destroy();
        } catch (Exception ignored) {
        }
        try {
            process.waitFor(GRACEFUL_STOP_WAIT_MILLIS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
        for (ProcessHandle child : descendants) {
            try {
                if (child.isAlive()) {
                    child.destroyForcibly();
                }
            } catch (Exception ignored) {
            }
        }
        try {
            if (process.isAlive()) {
                process.destroyForcibly();
            }
        } catch (Exception ignored) {
        }
    }

    private static ProcessBuilder buildProcessBuilder(
            List<String> command,
            Path workingDir,
            Map<String, String> extraEnv
    ) {
        ProcessBuilder pb = new ProcessBuilder(command);
        if (workingDir != null) {
            pb.directory(workingDir.toFile());
        }
        if (extraEnv != null && !extraEnv.isEmpty()) {
            pb.environment().putAll(extraEnv);
        }
        pb.redirectErrorStream(true);
        return pb;
    }

    private static void awaitReaderQuietly(CompletableFuture<Void> readerFuture) {
        try {
            readerFuture.get(2, TimeUnit.SECONDS);
        } catch (Exception ignored) {
            readerFuture.cancel(true);
        }
    }
}
