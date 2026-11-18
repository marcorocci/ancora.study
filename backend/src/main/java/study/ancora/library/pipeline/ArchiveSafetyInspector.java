package study.ancora.library.pipeline;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.springframework.stereotype.Component;

/**
 * Protezione contro archivi "bomba" (zip bomb), troppi file e path traversal (NF-08).
 */
@Component
public class ArchiveSafetyInspector {

    private static final int MAX_ENTRIES = 5_000;
    private static final long MAX_UNCOMPRESSED_BYTES = 500L * 1024 * 1024;
    private static final long RATIO_FLOOR_UNCOMPRESSED_BYTES = 2L * 1024 * 1024;
    private static final long MAX_COMPRESSION_RATIO = 100L;

    public Set<String> inspectAndListEntries(Path archivePath) {
        long compressedFileSize;
        try {
            compressedFileSize = Files.size(archivePath);
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile leggere il file caricato.");
        }

        Set<String> entryNames = new HashSet<>();
        long totalUncompressed = 0L;
        int entryCount = 0;
        byte[] buffer = new byte[8192];

        try (InputStream fis = new BufferedInputStream(Files.newInputStream(archivePath));
             ZipInputStream zis = new ZipInputStream(fis)) {

            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entryCount++;
                if (entryCount > MAX_ENTRIES) {
                    throw new DocumentValidationException(
                            "archive-bomb",
                            "Archivio rifiutato: contiene troppi file interni (oltre " + MAX_ENTRIES + ")."
                    );
                }

                String name = entry.getName();
                if (name.contains("..") || name.startsWith("/") || name.startsWith("\\")) {
                    throw new DocumentValidationException(
                            "malformed-file",
                            "Archivio rifiutato: percorsi interni non validi."
                    );
                }
                entryNames.add(name);

                int read;
                while ((read = zis.read(buffer)) != -1) {
                    totalUncompressed += read;
                    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
                        throw new DocumentValidationException(
                                "archive-bomb",
                                "Archivio rifiutato: dimensione decompressa oltre il limite consentito."
                        );
                    }
                    if (totalUncompressed > Math.max(compressedFileSize * MAX_COMPRESSION_RATIO, RATIO_FLOOR_UNCOMPRESSED_BYTES)) {
                        throw new DocumentValidationException(
                                "archive-bomb",
                                "Archivio rifiutato: rapporto di compressione anomalo (protezione zip bomb)."
                        );
                    }
                }
                zis.closeEntry();
            }
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new DocumentValidationException(
                    "malformed-file",
                    "Il file compresso è danneggiato o malformato."
            );
        }

        if (entryCount == 0) {
            throw new DocumentValidationException(
                    "malformed-file",
                    "Il file archivio è vuoto o non valido."
            );
        }

        return entryNames;
    }
}
