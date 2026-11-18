package study.ancora.library.pipeline;

import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.tika.Tika;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.parser.Parser;
import org.springframework.stereotype.Component;
import study.ancora.library.SupportedFormat;

/**
 * Rileva il formato reale dal contenuto tramite Apache Tika e ispezione strutturale,
 * rifiutando file con DRM, estensioni false o strutture danneggiate (F-11, NF-08).
 */
@Component
public class FormatAndDrmDetector {

    private final Tika tika = new Tika();
    private final ArchiveSafetyInspector archiveInspector;

    public FormatAndDrmDetector(ArchiveSafetyInspector archiveInspector) {
        this.archiveInspector = archiveInspector;
    }

    public SupportedFormat detectAndValidate(Path filePath, String originalFilename) {
        long size;
        byte[] header;
        try {
            size = Files.size(filePath);
            if (size <= 0) {
                throw new DocumentValidationException("malformed-file", "Il file caricato è vuoto.");
            }
            try (InputStream is = Files.newInputStream(filePath)) {
                header = is.readNBytes((int) Math.min(8192, size));
            }
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile leggere il file caricato.");
        }

        // 1. PDF (%PDF-)
        if (startsWithAscii(header, "%PDF-")) {
            validatePdf(filePath);
            return SupportedFormat.PDF;
        }

        // 2. PalmDOC / Mobipocket / AZW3 (magic a offset 60: BOOKMOBI o TEXtREAd)
        if (header.length >= 86 && isPalmMobi(header)) {
            return detectAndValidateMobiOrAzw3(filePath, header, originalFilename);
        }

        // 3. Contenitori basati su ZIP (EPUB, DOCX, ODT, CBZ)
        if (header.length >= 4 && header[0] == 'P' && header[1] == 'K' && header[2] == 3 && header[3] == 4) {
            Set<String> entries = archiveInspector.inspectAndListEntries(filePath);
            return detectZipBasedFormat(filePath, entries);
        }

        // 4. Rifiuto immediato di binari eseguibili o immagini singole con estensione falsa
        if (isKnownBinaryNonDocument(header)) {
            throw new DocumentValidationException(
                    "unsupported-format",
                    "Il contenuto del file non corrisponde a un formato supportato (possibile estensione errata)."
            );
        }

        String detectedMime;
        try {
            detectedMime = tika.detect(filePath);
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "Impossibile analizzare il tipo di file.");
        }

        // 5. RTF ({\rtf)
        if (startsWithAscii(header, "{\\rtf") || "application/rtf".equalsIgnoreCase(detectedMime)) {
            return SupportedFormat.RTF;
        }

        // Controllo assenza byte NUL nei formati testuali/XML
        for (byte b : header) {
            if (b == 0) {
                throw new DocumentValidationException(
                        "unsupported-format",
                        "Formato binario non supportato per la lettura."
                );
            }
        }

        String headSample = new String(header, StandardCharsets.UTF_8).trim();
        String headLower = headSample.toLowerCase(Locale.ROOT);

        // 6. FictionBook FB2
        if (headLower.contains("<fictionbook")) {
            validateXmlWellFormed(filePath);
            return SupportedFormat.FB2;
        }

        // 7. HTML / XHTML
        if (headLower.startsWith("<!doctype html")
                || headLower.startsWith("<html")
                || headLower.contains("<body")
                || "text/html".equalsIgnoreCase(detectedMime)
                || "application/xhtml+xml".equalsIgnoreCase(detectedMime)) {
            return SupportedFormat.HTML;
        }

        // 8. Markdown vs Testo semplice
        SupportedFormat extHint = SupportedFormat.fromExtension(originalFilename).orElse(null);
        if (extHint == SupportedFormat.PDF
                || extHint == SupportedFormat.EPUB
                || extHint == SupportedFormat.MOBI
                || extHint == SupportedFormat.AZW3
                || extHint == SupportedFormat.DOCX
                || extHint == SupportedFormat.ODT
                || extHint == SupportedFormat.CBZ) {
            throw new DocumentValidationException(
                    "malformed-file",
                    "Il file ha estensione ." + extHint.code() + " ma il contenuto interno non è valido."
            );
        }

        if (extHint == SupportedFormat.MD || "text/markdown".equalsIgnoreCase(detectedMime)) {
            return SupportedFormat.MD;
        }
        if (extHint == SupportedFormat.TXT || detectedMime.startsWith("text/")) {
            return SupportedFormat.TXT;
        }

        throw new DocumentValidationException(
                "unsupported-format",
                "Formato file non supportato. Formati accettati: PDF, EPUB, MOBI, AZW3, FB2, CBZ, DOCX, ODT, RTF, TXT, MD, HTML."
        );
    }

    private static void validatePdf(Path filePath) {
        try (PDDocument doc = Loader.loadPDF(filePath.toFile())) {
            if (doc.isEncrypted() && !doc.getCurrentAccessPermission().canExtractContent()) {
                throw new DocumentValidationException(
                        "drm-protected",
                        "Il file PDF è protetto da DRM o restrizioni di copia."
                );
            }
            if (doc.getNumberOfPages() <= 0) {
                throw new DocumentValidationException(
                        "malformed-file",
                        "Il file PDF non contiene pagine leggibili."
                );
            }
        } catch (InvalidPasswordException ex) {
            throw new DocumentValidationException(
                    "drm-protected",
                    "Il file PDF è protetto da password o DRM e non può essere elaborato."
            );
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new DocumentValidationException(
                    "malformed-file",
                    "Il file PDF è danneggiato o malformato."
            );
        }
    }

    private static SupportedFormat detectAndValidateMobiOrAzw3(
            Path filePath,
            byte[] header,
            String originalFilename
    ) {
        try {
            byte[] allHead = Files.size(filePath) <= 65536
                    ? Files.readAllBytes(filePath)
                    : header;
            ByteBuffer buf = ByteBuffer.wrap(allHead).order(ByteOrder.BIG_ENDIAN);
            int numRecords = Short.toUnsignedInt(buf.getShort(76));
            if (numRecords < 1 || allHead.length < 86) {
                throw new DocumentValidationException("malformed-file", "Intestazione MOBI/AZW3 non valida.");
            }
            int record0Offset = buf.getInt(78);
            if (record0Offset < 0 || record0Offset + 16 > allHead.length) {
                // Legge direttamente dal file se l'offset supera i primi 8 KB
                try (InputStream is = Files.newInputStream(filePath)) {
                    is.skipNBytes(record0Offset);
                    byte[] rec0 = is.readNBytes(32);
                    if (rec0.length < 16) {
                        throw new DocumentValidationException("malformed-file", "Record PalmDOC incompleto.");
                    }
                    checkPalmEncryption(ByteBuffer.wrap(rec0).order(ByteOrder.BIG_ENDIAN), 0);
                }
            } else {
                checkPalmEncryption(buf, record0Offset);
            }
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw new DocumentValidationException("malformed-file", "File MOBI/AZW3 danneggiato.");
        }

        SupportedFormat extHint = SupportedFormat.fromExtension(originalFilename).orElse(null);
        return extHint == SupportedFormat.AZW3 ? SupportedFormat.AZW3 : SupportedFormat.MOBI;
    }

    private static void checkPalmEncryption(ByteBuffer buf, int record0Offset) {
        int encryptionType = Short.toUnsignedInt(buf.getShort(record0Offset + 12));
        if (encryptionType != 0) {
            throw new DocumentValidationException(
                    "drm-protected",
                    "Questo ebook MOBI/AZW3 è protetto da DRM e non può essere caricato."
            );
        }
    }

    private static SupportedFormat detectZipBasedFormat(Path filePath, Set<String> entries) {
        if (entries.contains("META-INF/container.xml")) {
            validateEpubContainerAndDrm(filePath, entries);
            return SupportedFormat.EPUB;
        }
        if (entries.contains("word/document.xml")) {
            return SupportedFormat.DOCX;
        }
        if (entries.contains("content.xml") && (entries.contains("META-INF/manifest.xml") || entries.contains("mimetype"))) {
            return SupportedFormat.ODT;
        }

        boolean hasComicImages = entries.stream().anyMatch(name -> {
            String lower = name.toLowerCase(Locale.ROOT);
            return lower.endsWith(".jpg")
                    || lower.endsWith(".jpeg")
                    || lower.endsWith(".png")
                    || lower.endsWith(".webp")
                    || lower.endsWith(".gif");
        });
        if (hasComicImages) {
            return SupportedFormat.CBZ;
        }

        throw new DocumentValidationException(
                "unsupported-format",
                "Archivio ZIP non riconosciuto come EPUB, DOCX, ODT o CBZ."
        );
    }

    private static void validateEpubContainerAndDrm(Path filePath, Set<String> entries) {
        if (entries.contains("META-INF/rights.xml") || entries.contains("META-INF/license.lcpl")) {
            throw new DocumentValidationException(
                    "drm-protected",
                    "Questo file EPUB contiene protezioni DRM e non può essere aperto."
            );
        }

        try (ZipFile zip = new ZipFile(filePath.toFile())) {
            ZipEntry encEntry = zip.getEntry("META-INF/encryption.xml");
            if (encEntry != null) {
                try (InputStream is = zip.getInputStream(encEntry)) {
                    Document encDoc = Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                    for (Element el : encDoc.getAllElements()) {
                        String tag = el.tagName().toLowerCase(Locale.ROOT);
                        if (tag.equals("encryptionmethod") || tag.endsWith(":encryptionmethod")) {
                            String algo = el.attr("Algorithm");
                            boolean isFontObfuscation = algo.contains("idpf.org/2008/embedding")
                                    || algo.contains("adobe.com/pdf/enc#RC");
                            if (!isFontObfuscation) {
                                throw new DocumentValidationException(
                                        "drm-protected",
                                        "Questo file EPUB è cifrato con DRM e non può essere elaborato."
                                );
                            }
                        }
                    }
                }
            }

            ZipEntry containerEntry = zip.getEntry("META-INF/container.xml");
            try (InputStream is = zip.getInputStream(containerEntry)) {
                Document containerDoc = Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
                Element rootfile = containerDoc.selectFirst("rootfile");
                if (rootfile == null || rootfile.attr("full-path").isBlank()
                        || zip.getEntry(rootfile.attr("full-path")) == null) {
                    throw new DocumentValidationException(
                            "malformed-file",
                            "File EPUB malformato: manifesto OPF mancante."
                    );
                }
            }
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new DocumentValidationException("malformed-file", "File EPUB danneggiato o illeggibile.");
        }
    }

    private static void validateXmlWellFormed(Path filePath) {
        try (InputStream is = Files.newInputStream(filePath)) {
            Document doc = Jsoup.parse(is, StandardCharsets.UTF_8.name(), "", Parser.xmlParser());
            if (doc.selectFirst("FictionBook") == null) {
                throw new DocumentValidationException("malformed-file", "Struttura FB2 non valida.");
            }
        } catch (DocumentValidationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new DocumentValidationException("malformed-file", "File FB2 malformato.");
        }
    }

    private static boolean isPalmMobi(byte[] header) {
        String magic = new String(header, 60, 8, StandardCharsets.US_ASCII);
        return "BOOKMOBI".equals(magic) || "TEXtREAd".equals(magic);
    }

    private static boolean startsWithAscii(byte[] bytes, String prefix) {
        byte[] p = prefix.getBytes(StandardCharsets.US_ASCII);
        if (bytes.length < p.length) {
            return false;
        }
        for (int i = 0; i < p.length; i++) {
            if (bytes[i] != p[i]) {
                return false;
            }
        }
        return true;
    }

    private static boolean isKnownBinaryNonDocument(byte[] h) {
        if (h.length < 4) {
            return false;
        }
        // Windows PE (MZ), ELF (\x7FELF), PNG, JPEG, GIF, WebP/RIFF, OGG, MP3/ID3
        return (h[0] == 'M' && h[1] == 'Z')
                || (h[0] == 0x7F && h[1] == 'E' && h[2] == 'L' && h[3] == 'F')
                || (h[0] == (byte) 0x89 && h[1] == 'P' && h[2] == 'N' && h[3] == 'G')
                || (h[0] == (byte) 0xFF && h[1] == (byte) 0xD8 && h[2] == (byte) 0xFF)
                || startsWithAscii(h, "GIF8")
                || startsWithAscii(h, "RIFF")
                || startsWithAscii(h, "OggS")
                || startsWithAscii(h, "ID3");
    }
}
