package study.ancora.media;

import java.net.URI;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import study.ancora.common.error.ApiProblemException;

/**
 * Parser puri per sottotitoli (.srt, .vtt), trascrizioni YouTube incollate con minutaggi (F-71, F-73),
 * capitoli da descrizione YouTube (F-79), URL YouTube (F-70) e riallineamento dei pezzi audio (F-74).
 */
public final class TranscriptParser {

    private static final Pattern CUE_ARROW_PATTERN = Pattern.compile(
            "^\\s*((?:\\d{1,2}:)?\\d{1,2}:\\d{2}[,.]\\d{1,3})\\s*-->\\s*((?:\\d{1,2}:)?\\d{1,2}:\\d{2}[,.]\\d{1,3})(?:\\s+.*)?$"
    );
    private static final Pattern TIMESTAMP_ONLY_LINE = Pattern.compile(
            "^\\s*\\[?((?:\\d{1,2}:)?\\d{1,2}:\\d{2})(?:[,.]\\d{1,3})?\\]?\\s*$"
    );
    private static final Pattern INLINE_TIMESTAMP_LINE = Pattern.compile(
            "^\\s*\\[?((?:\\d{1,2}:)?\\d{1,2}:\\d{2})(?:[,.]\\d{1,3})?\\]?\\s*(?:[-–—·:|]\\s*)?(.+?)\\s*$"
    );
    private static final Pattern TAG_CLEANER = Pattern.compile("<[^>]+>|\\{\\\\[^}]+\\}");
    private static final Pattern YT_ID_VALID = Pattern.compile("^[A-Za-z0-9_-]{11}$");
    private static final Pattern YT_PLAYLIST_ID_VALID = Pattern.compile("^[A-Za-z0-9_-]{2,128}$");

    private TranscriptParser() {
    }

    public record ParsedSegment(long startMs, long endMs, String text) {
    }

    public record ParsedChapter(long startMs, String title) {
    }

    public record ChunkSegment(long chunkOffsetMs, long localStartMs, long localEndMs, String text) {
    }

    public record YouTubeLinkInfo(
            Optional<String> videoId,
            Optional<String> playlistId,
            boolean specialUnsupportedPlaylist
    ) {
    }

    public static List<ParsedSegment> parse(String formatHint, String rawContent, Long mediaDurationMs) {
        if (rawContent == null || rawContent.isBlank()) {
            throw invalidTranscript("Il testo della trascrizione o dei sottotitoli è vuoto.");
        }
        String normalized = stripBom(rawContent).replace("\r\n", "\n").replace('\r', '\n');
        String fmt = detectFormat(formatHint, normalized);

        List<ParsedSegment> segments = switch (fmt) {
            case "vtt" -> parseCueBased(normalized, true);
            case "srt" -> parseCueBased(normalized, false);
            default -> parsePastedWithTimestamps(normalized, mediaDurationMs);
        };

        if (segments.isEmpty()) {
            throw invalidTranscript("Nessun segmento valido con minutaggi trovato nel testo fornito.");
        }
        return segments;
    }

    public static String detectFormat(String formatHint, String content) {
        if (formatHint != null && !formatHint.isBlank() && !"auto".equalsIgnoreCase(formatHint)) {
            String lower = formatHint.trim().toLowerCase(Locale.ROOT);
            if (lower.endsWith("vtt")) {
                return "vtt";
            }
            if (lower.endsWith("srt")) {
                return "srt";
            }
            if ("pasted".equals(lower) || "txt".equals(lower)) {
                return "pasted";
            }
        }
        String trimmed = content.stripLeading();
        if (trimmed.startsWith("WEBVTT")) {
            return "vtt";
        }
        if (content.contains("-->")) {
            return "srt";
        }
        return "pasted";
    }

    public static List<ParsedSegment> parseCueBased(String content, boolean webVtt) {
        String[] blocks = content.split("\n\\s*\n+");
        List<ParsedSegment> result = new ArrayList<>();

        for (String block : blocks) {
            String trimmed = block.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            if (webVtt && (trimmed.startsWith("WEBVTT")
                    || trimmed.startsWith("NOTE")
                    || trimmed.startsWith("STYLE")
                    || trimmed.startsWith("REGION"))) {
                continue;
            }

            String[] lines = trimmed.split("\n");
            int arrowLineIdx = -1;
            Matcher arrowMatcher = null;
            for (int i = 0; i < lines.length; i++) {
                Matcher m = CUE_ARROW_PATTERN.matcher(lines[i]);
                if (m.matches()) {
                    arrowLineIdx = i;
                    arrowMatcher = m;
                    break;
                }
            }
            if (arrowLineIdx < 0 || arrowMatcher == null) {
                continue;
            }

            long startMs = parseTimestampMs(arrowMatcher.group(1));
            long endMs = Math.max(startMs + 500L, parseTimestampMs(arrowMatcher.group(2)));

            StringBuilder textBuf = new StringBuilder();
            for (int i = arrowLineIdx + 1; i < lines.length; i++) {
                String cleanLine = cleanCueText(lines[i]);
                if (!cleanLine.isEmpty()) {
                    if (!textBuf.isEmpty()) {
                        textBuf.append(' ');
                    }
                    textBuf.append(cleanLine);
                }
            }

            if (!textBuf.isEmpty()) {
                result.add(new ParsedSegment(startMs, endMs, textBuf.toString()));
            }
        }
        return result;
    }

    public static List<ParsedSegment> parsePastedWithTimestamps(String content, Long mediaDurationMs) {
        String[] lines = content.split("\n");
        List<RawStartText> raw = new ArrayList<>();

        Long pendingStartMs = null;
        StringBuilder pendingText = new StringBuilder();

        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }

            Matcher tsOnly = TIMESTAMP_ONLY_LINE.matcher(line);
            if (tsOnly.matches()) {
                if (pendingStartMs != null && !pendingText.isEmpty()) {
                    raw.add(new RawStartText(pendingStartMs, pendingText.toString()));
                    pendingText.setLength(0);
                }
                pendingStartMs = parseTimestampMs(tsOnly.group(1));
                continue;
            }

            Matcher inline = INLINE_TIMESTAMP_LINE.matcher(line);
            if (inline.matches()) {
                if (pendingStartMs != null && !pendingText.isEmpty()) {
                    raw.add(new RawStartText(pendingStartMs, pendingText.toString()));
                    pendingText.setLength(0);
                }
                long ts = parseTimestampMs(inline.group(1));
                String txt = cleanCueText(inline.group(2));
                if (!txt.isEmpty()) {
                    raw.add(new RawStartText(ts, txt));
                }
                pendingStartMs = null;
                continue;
            }

            if (pendingStartMs != null) {
                String clean = cleanCueText(line);
                if (!clean.isEmpty()) {
                    if (!pendingText.isEmpty()) {
                        pendingText.append(' ');
                    }
                    pendingText.append(clean);
                }
            }
        }

        if (pendingStartMs != null && !pendingText.isEmpty()) {
            raw.add(new RawStartText(pendingStartMs, pendingText.toString()));
        }

        List<ParsedSegment> segments = new ArrayList<>(raw.size());
        for (int i = 0; i < raw.size(); i++) {
            RawStartText cur = raw.get(i);
            long endMs;
            if (i + 1 < raw.size() && raw.get(i + 1).startMs() > cur.startMs()) {
                endMs = raw.get(i + 1).startMs();
            } else {
                int words = Math.max(1, cur.text().split("\\s+").length);
                long estimated = cur.startMs() + Math.max(4_000L, words * 420L);
                endMs = (mediaDurationMs != null && mediaDurationMs > cur.startMs())
                        ? Math.min(mediaDurationMs, estimated)
                        : estimated;
            }
            segments.add(new ParsedSegment(cur.startMs(), Math.max(cur.startMs() + 500L, endMs), cur.text()));
        }
        return segments;
    }

    public static List<ParsedSegment> realignChunks(List<ChunkSegment> chunkSegments, Long totalDurationMs) {
        List<ParsedSegment> realigned = new ArrayList<>(chunkSegments.size());
        for (ChunkSegment cs : chunkSegments) {
            String clean = cleanCueText(cs.text());
            if (clean.isEmpty()) {
                continue;
            }
            long start = Math.max(0L, cs.chunkOffsetMs() + Math.max(0L, cs.localStartMs()));
            long rawEnd = cs.chunkOffsetMs() + Math.max(cs.localStartMs() + 500L, cs.localEndMs());
            long end = (totalDurationMs != null && totalDurationMs > start)
                    ? Math.min(totalDurationMs, rawEnd)
                    : rawEnd;
            realigned.add(new ParsedSegment(start, Math.max(start + 500L, end), clean));
        }
        return realigned;
    }

    public static List<ParsedChapter> parseDescriptionChapters(String description) {
        if (description == null || description.isBlank()) {
            return List.of();
        }
        List<ParsedChapter> chapters = new ArrayList<>();
        for (String rawLine : description.replace("\r\n", "\n").split("\n")) {
            Matcher m = INLINE_TIMESTAMP_LINE.matcher(rawLine.trim());
            if (m.matches()) {
                long startMs = parseTimestampMs(m.group(1));
                String title = cleanCueText(m.group(2));
                if (!title.isEmpty() && title.length() <= 200) {
                    if (chapters.isEmpty() || startMs > chapters.getLast().startMs()) {
                        chapters.add(new ParsedChapter(startMs, title));
                    }
                }
            }
        }
        // Richiede almeno 2 capitoli (tipicamente a partire da 00:00) come convenzione YouTube
        if (chapters.size() < 2) {
            return List.of();
        }
        return chapters;
    }

    public static boolean isValidYouTubeVideoId(String candidate) {
        return candidate != null && YT_ID_VALID.matcher(candidate.trim()).matches();
    }

    public static Optional<String> extractYouTubeVideoId(String rawUrl) {
        return extractYouTubeLinkInfo(rawUrl).videoId();
    }

    public static YouTubeLinkInfo extractYouTubeLinkInfo(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return new YouTubeLinkInfo(Optional.empty(), Optional.empty(), false);
        }
        String trimmed = rawUrl.trim();
        if (YT_ID_VALID.matcher(trimmed).matches()) {
            return new YouTubeLinkInfo(Optional.of(trimmed), Optional.empty(), false);
        }
        try {
            URI uri = URI.create(trimmed);
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            String path = uri.getPath() != null ? uri.getPath() : "";
            boolean isShortHost = host.equals("youtu.be") || host.endsWith(".youtu.be");
            boolean isMainHost = host.equals("youtube.com") || host.endsWith(".youtube.com")
                    || host.equals("youtube-nocookie.com") || host.endsWith(".youtube-nocookie.com");
            if (!isShortHost && !isMainHost) {
                return new YouTubeLinkInfo(Optional.empty(), Optional.empty(), false);
            }

            String videoId = null;
            String rawListId = null;
            String query = uri.getRawQuery();
            if (query != null) {
                for (String pair : query.split("&")) {
                    int eq = pair.indexOf('=');
                    if (eq <= 0) {
                        continue;
                    }
                    String key = pair.substring(0, eq);
                    String val = pair.substring(eq + 1);
                    if ("v".equals(key) && videoId == null && YT_ID_VALID.matcher(val).matches()) {
                        videoId = val;
                    } else if ("list".equals(key) && rawListId == null && YT_PLAYLIST_ID_VALID.matcher(val).matches()) {
                        rawListId = val;
                    }
                }
            }

            if (isShortHost && videoId == null) {
                String candidate = path.startsWith("/") ? path.substring(1) : path;
                int slash = candidate.indexOf('/');
                if (slash >= 0) {
                    candidate = candidate.substring(0, slash);
                }
                if (YT_ID_VALID.matcher(candidate).matches()) {
                    videoId = candidate;
                }
            } else if (isMainHost && videoId == null) {
                for (String prefix : List.of("/embed/", "/shorts/", "/live/", "/v/")) {
                    if (path.startsWith(prefix)) {
                        String rest = path.substring(prefix.length());
                        int slash = rest.indexOf('/');
                        String candidate = slash >= 0 ? rest.substring(0, slash) : rest;
                        if (!"videoseries".equalsIgnoreCase(candidate) && YT_ID_VALID.matcher(candidate).matches()) {
                            videoId = candidate;
                            break;
                        }
                    }
                }
            }

            boolean specialUnsupported = false;
            Optional<String> playlistOpt = Optional.empty();
            if (rawListId != null) {
                if (isUnsupportedSpecialYouTubePlaylist(rawListId)) {
                    specialUnsupported = true;
                } else {
                    playlistOpt = Optional.of(rawListId);
                }
            }

            return new YouTubeLinkInfo(Optional.ofNullable(videoId), playlistOpt, specialUnsupported);
        } catch (Exception ignored) {
            return new YouTubeLinkInfo(Optional.empty(), Optional.empty(), false);
        }
    }

    public static boolean isUnsupportedSpecialYouTubePlaylist(String listId) {
        if (listId == null || listId.isBlank()) {
            return false;
        }
        String upper = listId.trim().toUpperCase(Locale.ROOT);
        return upper.equals("WL")
                || upper.equals("LL")
                || upper.equals("LM")
                || upper.equals("HL")
                || upper.startsWith("RD")
                || upper.startsWith("FL")
                || upper.startsWith("UL");
    }

    public static Long parseIso8601DurationMs(String isoDuration) {
        if (isoDuration == null || isoDuration.isBlank()) {
            return null;
        }
        try {
            long ms = Duration.parse(isoDuration.trim()).toMillis();
            return ms > 0L ? ms : null;
        } catch (Exception ex) {
            return null;
        }
    }

    public static long parseTimestampMs(String raw) {
        String normalized = raw.trim().replace(',', '.');
        long millisPart = 0L;
        int dot = normalized.indexOf('.');
        if (dot >= 0) {
            String frac = normalized.substring(dot + 1);
            normalized = normalized.substring(0, dot);
            if (frac.length() == 1) {
                millisPart = Long.parseLong(frac) * 100L;
            } else if (frac.length() == 2) {
                millisPart = Long.parseLong(frac) * 10L;
            } else if (frac.length() >= 3) {
                millisPart = Long.parseLong(frac.substring(0, 3));
            }
        }

        String[] parts = normalized.split(":");
        long seconds;
        if (parts.length == 3) {
            seconds = Long.parseLong(parts[0]) * 3600L
                    + Long.parseLong(parts[1]) * 60L
                    + Long.parseLong(parts[2]);
        } else if (parts.length == 2) {
            seconds = Long.parseLong(parts[0]) * 60L + Long.parseLong(parts[1]);
        } else {
            throw invalidTranscript("Minutaggio non valido: " + raw);
        }
        return seconds * 1000L + millisPart;
    }

    private static String cleanCueText(String line) {
        return TAG_CLEANER.matcher(line).replaceAll(" ").replaceAll("\\s+", " ").trim();
    }

    private static String stripBom(String text) {
        return text.startsWith("\uFEFF") ? text.substring(1) : text;
    }

    private static ApiProblemException invalidTranscript(String detail) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-transcript",
                "Trascrizione non valida",
                detail
        );
    }

    private record RawStartText(long startMs, String text) {
    }
}
