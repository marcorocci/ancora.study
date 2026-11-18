package study.ancora.library;

import java.util.Locale;
import java.util.Optional;

/**
 * I 12 formati documento accettati nell'MVP (F-11).
 */
public enum SupportedFormat {
    PDF("pdf", "pdf", false, "document", "application/pdf"),
    EPUB("epub", "ebook", false, "book", "application/epub+zip"),
    MOBI("mobi", "ebook", false, "book", "application/x-mobipocket-ebook"),
    AZW3("azw3", "ebook", false, "book", "application/vnd.amazon.ebook"),
    FB2("fb2", "ebook", false, "book", "application/x-fictionbook+xml"),
    CBZ("cbz", "ebook", false, "book", "application/vnd.comicbook+zip"),
    DOCX("docx", "ebook", true, "document", "application/epub+zip"),
    ODT("odt", "ebook", true, "document", "application/epub+zip"),
    RTF("rtf", "ebook", true, "document", "application/epub+zip"),
    TXT("txt", "ebook", true, "document", "application/epub+zip"),
    MD("md", "ebook", true, "document", "application/epub+zip"),
    HTML("html", "ebook", true, "document", "application/epub+zip");

    private final String code;
    private final String renderKind;
    private final boolean convertsToEpub;
    private final String category;
    private final String renderContentType;

    SupportedFormat(
            String code,
            String renderKind,
            boolean convertsToEpub,
            String category,
            String renderContentType
    ) {
        this.code = code;
        this.renderKind = renderKind;
        this.convertsToEpub = convertsToEpub;
        this.category = category;
        this.renderContentType = renderContentType;
    }

    public String code() {
        return code;
    }

    public String renderKind() {
        return renderKind;
    }

    public boolean convertsToEpub() {
        return convertsToEpub;
    }

    public String category() {
        return category;
    }

    public String renderContentType() {
        return renderContentType;
    }

    public static Optional<SupportedFormat> fromExtension(String filename) {
        if (filename == null) {
            return Optional.empty();
        }
        int dot = filename.lastIndexOf('.');
        if (dot < 0 || dot == filename.length() - 1) {
            return Optional.empty();
        }
        String ext = filename.substring(dot + 1).trim().toLowerCase(Locale.ROOT);
        if ("htm".equals(ext) || "xhtml".equals(ext)) {
            return Optional.of(HTML);
        }
        if ("markdown".equals(ext)) {
            return Optional.of(MD);
        }
        for (SupportedFormat value : values()) {
            if (value.code.equals(ext)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }
}
