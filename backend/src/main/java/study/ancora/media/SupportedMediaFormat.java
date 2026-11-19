package study.ancora.media;

import java.util.Locale;
import java.util.Optional;

/**
 * I 7 formati video e audio accettati per il caricamento diretto o da link (F-72).
 */
public enum SupportedMediaFormat {
    MP4("mp4", true, "video/mp4"),
    WEBM("webm", true, "video/webm"),
    MOV("mov", true, "video/quicktime"),
    MP3("mp3", false, "audio/mpeg"),
    M4A("m4a", false, "audio/mp4"),
    WAV("wav", false, "audio/wav"),
    OGG("ogg", false, "audio/ogg");

    private final String code;
    private final boolean hasVideo;
    private final String contentType;

    SupportedMediaFormat(String code, boolean hasVideo, String contentType) {
        this.code = code;
        this.hasVideo = hasVideo;
        this.contentType = contentType;
    }

    public String code() {
        return code;
    }

    public boolean hasVideo() {
        return hasVideo;
    }

    public String contentType() {
        return contentType;
    }

    public static Optional<SupportedMediaFormat> fromExtension(String filenameOrPath) {
        if (filenameOrPath == null) {
            return Optional.empty();
        }
        String clean = filenameOrPath;
        int q = clean.indexOf('?');
        if (q >= 0) {
            clean = clean.substring(0, q);
        }
        int hash = clean.indexOf('#');
        if (hash >= 0) {
            clean = clean.substring(0, hash);
        }
        int dot = clean.lastIndexOf('.');
        if (dot < 0 || dot == clean.length() - 1) {
            return Optional.empty();
        }
        String ext = clean.substring(dot + 1).trim().toLowerCase(Locale.ROOT);
        if ("opus".equals(ext) || "oga".equals(ext)) {
            return Optional.of(OGG);
        }
        for (SupportedMediaFormat value : values()) {
            if (value.code.equals(ext)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }
}
