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
    private static final Pattern SBV_TIME_PATTERN = Pattern.compile(
            "^\\s*((?:\\d{1,2}:)?\\d{1,2}:\\d{2}[,.]\\d{1,3})\\s*,\\s*((?:\\d{1,2}:)?\\d{1,2}:\\d{2}[,.]\\d{1,3})\\s*$"
    );
    private static final Pattern TIMESTAMP_ONLY_LINE = Pattern.compile(
            "^\\s*\\[?((?:\\d{1,2}:)?\\d{1,2}:\\d{2})(?:[,.]\\d{1,3})?\\]?\\s*$"
    );
    private static final Pattern INLINE_TIMESTAMP_LINE = Pattern.compile(
            "^\\s*\\[?((?:\\d{1,2}:)?\\d{1,2}:\\d{2})(?:[,.]\\d{1,3})?\\]?\\s*(?:[-–—·:|]\\s*)?(.+?)\\s*$"
    );
    private static final Pattern INLINE_KARAOKE_TAGS = Pattern.compile(
            "</?c(?:\\.[^>]+)?>|<(?:\\d{1,2}:)?\\d{1,2}:\\d{2}[,.]\\d{1,3}>",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern TAG_CLEANER = Pattern.compile("<[^>]+>|\\{\\\\[^}]+\\}");
    private static final long SHORT_OVERLAP_MAX_GAP_MS = 300L;
    private static final long LONG_OVERLAP_MAX_GAP_MS = 1_500L;
    private static final long TRANSIENT_CUE_MAX_MS = 250L;
    private static final long MERGE_MAX_GAP_MS = 1_200L;
    private static final long MERGE_MAX_DURATION_MS = 10_000L;
    private static final int MERGE_MAX_CHARS = 160;
    private static final int LONG_OVERLAP_MIN_WORDS = 3;
    private static final int LONG_OVERLAP_MIN_CHARS = 15;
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
        String strippedLower = normalized.stripLeading().toLowerCase(Locale.ROOT);
        if (strippedLower.startsWith("<?xml")
                || strippedLower.startsWith("<tt")
                || strippedLower.startsWith("<transcript")
                || strippedLower.startsWith("<!doctype html")
                || strippedLower.startsWith("<html")) {
            throw invalidTranscript("Formato XML/HTML non supportato per i sottotitoli.");
        }
        String fmt = detectFormat(formatHint, normalized);

        List<ParsedSegment> segments = switch (fmt) {
            case "vtt" -> parseCueBased(normalized, true);
            case "srt" -> parseCueBased(normalized, false);
            case "sbv" -> parseSbv(normalized);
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
            if (lower.endsWith("sbv")) {
                return "sbv";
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
        if (looksLikeSbv(content)) {
            return "sbv";
        }
        return "pasted";
    }

    private static boolean looksLikeSbv(String content) {
        String[] lines = content.replace("\r\n", "\n").replace('\r', '\n').split("\n");
        int checked = 0;
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            if (SBV_TIME_PATTERN.matcher(trimmed).matches()) {
                return true;
            }
            if (++checked >= 20) {
                break;
            }
        }
        return false;
    }

    public static List<ParsedSegment> parseSbv(String content) {
        String[] lines = content.split("\n", -1);
        List<Integer> timeIndices = new ArrayList<>();
        for (int i = 0; i < lines.length; i++) {
            if (SBV_TIME_PATTERN.matcher(lines[i]).matches()) {
                timeIndices.add(i);
            }
        }
        List<ParsedSegment> rawSegments = new ArrayList<>(timeIndices.size());
        for (int k = 0; k < timeIndices.size(); k++) {
            int timeIdx = timeIndices.get(k);
            Matcher matcher = SBV_TIME_PATTERN.matcher(lines[timeIdx]);
            if (!matcher.matches()) {
                continue;
            }
            long startMs = parseTimestampMs(matcher.group(1));
            long endMs = Math.max(startMs, parseTimestampMs(matcher.group(2)));
            int bodyEnd = (k + 1 < timeIndices.size()) ? timeIndices.get(k + 1) : lines.length;

            StringBuilder textBuf = new StringBuilder();
            for (int i = timeIdx + 1; i < bodyEnd; i++) {
                String cleanLine = cleanCueText(lines[i]);
                if (!cleanLine.isEmpty()) {
                    if (!textBuf.isEmpty()) {
                        textBuf.append(' ');
                    }
                    textBuf.append(cleanLine);
                }
            }
            if (!textBuf.isEmpty()) {
                rawSegments.add(new ParsedSegment(startMs, endMs, textBuf.toString()));
            }
        }
        return normalizeCueSegments(rawSegments);
    }

    public static List<ParsedSegment> parseCueBased(String content, boolean webVtt) {
        String[] lines = content.split("\n", -1);
        List<Integer> arrowIndices = new ArrayList<>();
        boolean inSkippedHeaderBlock = false;
        boolean prevLineEmpty = true;

        for (int i = 0; i < lines.length; i++) {
            String trimmed = lines[i].trim();
            if (inSkippedHeaderBlock) {
                if (trimmed.isEmpty()) {
                    inSkippedHeaderBlock = false;
                    prevLineEmpty = true;
                }
                continue;
            }
            if (webVtt && prevLineEmpty && isWebVttMetadataHeader(trimmed)) {
                inSkippedHeaderBlock = true;
                prevLineEmpty = false;
                continue;
            }
            if (CUE_ARROW_PATTERN.matcher(lines[i]).matches()) {
                arrowIndices.add(i);
            }
            prevLineEmpty = trimmed.isEmpty();
        }

        List<ParsedSegment> rawSegments = new ArrayList<>(arrowIndices.size());
        for (int k = 0; k < arrowIndices.size(); k++) {
            int arrowIdx = arrowIndices.get(k);
            Matcher arrowMatcher = CUE_ARROW_PATTERN.matcher(lines[arrowIdx]);
            if (!arrowMatcher.matches()) {
                continue;
            }

            long startMs = parseTimestampMs(arrowMatcher.group(1));
            long endMs = Math.max(startMs, parseTimestampMs(arrowMatcher.group(2)));

            int bodyEnd = (k + 1 < arrowIndices.size()) ? arrowIndices.get(k + 1) : lines.length;
            if (k + 1 < arrowIndices.size()
                    && bodyEnd - 1 > arrowIdx
                    && !lines[bodyEnd - 1].trim().isEmpty()
                    && bodyEnd - 2 > arrowIdx
                    && lines[bodyEnd - 2].isEmpty()) {
                // Esclude eventuale cue identifier (es. numero progressivo SRT o ID WebVTT) preceduto da riga vuota
                bodyEnd = bodyEnd - 1;
            }

            StringBuilder textBuf = new StringBuilder();
            boolean sawBlankLineInBody = false;
            for (int i = arrowIdx + 1; i < bodyEnd; i++) {
                String rawLine = lines[i];
                if (rawLine.isEmpty()) {
                    sawBlankLineInBody = true;
                    continue;
                }
                String trimmedLine = rawLine.trim();
                if (webVtt && sawBlankLineInBody && isWebVttMetadataHeader(trimmedLine)) {
                    break;
                }
                String cleanLine = cleanCueText(rawLine);
                if (!cleanLine.isEmpty()) {
                    if (!textBuf.isEmpty()) {
                        textBuf.append(' ');
                    }
                    textBuf.append(cleanLine);
                    sawBlankLineInBody = false;
                }
            }

            if (!textBuf.isEmpty()) {
                rawSegments.add(new ParsedSegment(startMs, endMs, textBuf.toString()));
            }
        }

        return normalizeCueSegments(rawSegments);
    }

    /**
     * Normalizza i segmenti provenienti da file .vtt/.srt (o già salvati in DB):
     * 1) deduplica i cue roll-up (karaoke a 2/3 righe e micro-cue di transizione YouTube ASR);
     * 2) accorpa i micro-frammenti non punteggiati in blocchi leggibili (<= 10 s, <= 160 car.).
     * È pura e strettamente idempotente: {@code normalizeCueSegments(normalizeCueSegments(x)).equals(normalizeCueSegments(x))}.
     */
    public static List<ParsedSegment> normalizeCueSegments(List<ParsedSegment> segments) {
        if (segments == null || segments.isEmpty()) {
            return List.of();
        }
        List<ParsedSegment> cleaned = new ArrayList<>(segments.size());
        for (ParsedSegment seg : segments) {
            if (seg == null || seg.text() == null) {
                continue;
            }
            String text = collapseWhitespace(seg.text());
            if (!text.isEmpty()) {
                long start = Math.max(0L, seg.startMs());
                long end = Math.max(start, seg.endMs());
                cleaned.add(new ParsedSegment(start, end, text));
            }
        }
        if (cleaned.isEmpty()) {
            return List.of();
        }

        List<ParsedSegment> current = cleaned;
        for (int iter = 0; iter < 3; iter++) {
            List<ParsedSegment> next = normalizeCueSegmentsOnce(current);
            if (next.equals(current)) {
                return next;
            }
            current = next;
        }
        return current;
    }

    private static List<ParsedSegment> normalizeCueSegmentsOnce(List<ParsedSegment> input) {
        List<ParsedSegment> dedup = new ArrayList<>(input.size());
        String prevOriginalText = "";

        for (ParsedSegment cur : input) {
            String curFullText = cur.text();
            if (dedup.isEmpty()) {
                dedup.add(cur);
                prevOriginalText = curFullText;
                continue;
            }

            ParsedSegment prev = dedup.getLast();
            long gapFromPrevEnd = cur.startMs() - prev.endMs();

            // Caso 1: duplicato esatto consecutivo
            if (curFullText.equalsIgnoreCase(prev.text())
                    && isOverlapGapAllowed(countWords(curFullText), curFullText.length(), gapFromPrevEnd, true)) {
                dedup.set(dedup.size() - 1, new ParsedSegment(
                        prev.startMs(),
                        Math.max(prev.endMs(), cur.endMs()),
                        prev.text()
                ));
                prevOriginalText = curFullText;
                continue;
            }

            // Caso 2: micro-cue freeze che ripete solo la coda di prev (es. "B" subito dopo "A B")
            OverlapMatch tailMatchPrev = findWordBoundaryOverlap(prev.text(), curFullText);
            OverlapMatch tailMatchOrig = prevOriginalText.equals(prev.text())
                    ? OverlapMatch.NONE
                    : findWordBoundaryOverlap(prevOriginalText, curFullText);
            OverlapMatch bestOverlap = tailMatchOrig.wordCount() > tailMatchPrev.wordCount()
                    ? tailMatchOrig
                    : tailMatchPrev;

            if (bestOverlap.wordCount() > 0 && bestOverlap.remainingCurText().isEmpty()
                    && isOverlapGapAllowed(bestOverlap.wordCount(), bestOverlap.charLen(), gapFromPrevEnd, bestOverlap.equalsFullPrev())) {
                dedup.set(dedup.size() - 1, new ParsedSegment(
                        prev.startMs(),
                        Math.max(prev.endMs(), cur.endMs()),
                        prev.text()
                ));
                continue;
            }

            // Caso 3: prev è un micro-cue transitorio o simultaneo che fa da prefisso esatto a cur ("A" -> "A B")
            if (tailMatchPrev.equalsFullPrev()
                    && !tailMatchPrev.remainingCurText().isEmpty()
                    && (prev.endMs() - prev.startMs() <= TRANSIENT_CUE_MAX_MS
                            || cur.startMs() - prev.startMs() <= TRANSIENT_CUE_MAX_MS)) {
                dedup.set(dedup.size() - 1, new ParsedSegment(
                        prev.startMs(),
                        Math.max(prev.endMs(), cur.endMs()),
                        curFullText
                ));
                prevOriginalText = curFullText;
                continue;
            }

            // Caso 4: sovrapposizione suffisso-prefisso roll-up ("A B" -> "B C" oppure 3 righe "A B" -> "A B C")
            if (bestOverlap.wordCount() > 0
                    && isOverlapGapAllowed(bestOverlap.wordCount(), bestOverlap.charLen(), gapFromPrevEnd, bestOverlap.equalsFullPrev())) {
                String remainder = bestOverlap.remainingCurText();
                if (remainder.isEmpty()) {
                    dedup.set(dedup.size() - 1, new ParsedSegment(
                            prev.startMs(),
                            Math.max(prev.endMs(), cur.endMs()),
                            prev.text()
                    ));
                    prevOriginalText = curFullText;
                    continue;
                }
                dedup.add(new ParsedSegment(cur.startMs(), cur.endMs(), remainder));
                prevOriginalText = curFullText;
                continue;
            }

            dedup.add(cur);
            prevOriginalText = curFullText;
        }

        // Clamp durata minima a fine Passo 1 (prima del Passo 2 così i gap visti dal Passo 2 sono stabili)
        List<ParsedSegment> clamped = new ArrayList<>(dedup.size());
        for (ParsedSegment seg : dedup) {
            clamped.add(new ParsedSegment(seg.startMs(), Math.max(seg.startMs() + 500L, seg.endMs()), seg.text()));
        }

        // Passo 2: accorpa micro-frammenti privi di punteggiatura terminale in periodi leggibili
        List<ParsedSegment> merged = new ArrayList<>(clamped.size());
        for (ParsedSegment next : clamped) {
            if (merged.isEmpty()) {
                merged.add(next);
                continue;
            }
            ParsedSegment acc = merged.getLast();
            long gapMs = next.startMs() - acc.endMs();
            long combinedEndMs = Math.max(acc.endMs(), next.endMs());
            long combinedDurationMs = combinedEndMs - acc.startMs();
            int combinedChars = acc.text().length() + 1 + next.text().length();

            if (!endsWithSentencePunctuation(acc.text())
                    && gapMs <= MERGE_MAX_GAP_MS
                    && combinedDurationMs <= MERGE_MAX_DURATION_MS
                    && combinedChars <= MERGE_MAX_CHARS) {
                merged.set(merged.size() - 1, new ParsedSegment(
                        acc.startMs(),
                        combinedEndMs,
                        acc.text() + " " + next.text()
                ));
            } else {
                merged.add(next);
            }
        }
        return merged;
    }

    private static boolean isWebVttMetadataHeader(String trimmed) {
        return trimmed.equals("WEBVTT") || trimmed.startsWith("WEBVTT ") || trimmed.startsWith("WEBVTT\t")
                || trimmed.equals("NOTE") || trimmed.startsWith("NOTE ") || trimmed.startsWith("NOTE\t")
                || trimmed.equals("STYLE") || trimmed.startsWith("STYLE ") || trimmed.startsWith("STYLE\t")
                || trimmed.equals("REGION") || trimmed.startsWith("REGION ") || trimmed.startsWith("REGION\t");
    }

    private static boolean isOverlapGapAllowed(int wordCount, int charLen, long gapMs, boolean equalsFullPrev) {
        if (wordCount >= LONG_OVERLAP_MIN_WORDS || charLen >= LONG_OVERLAP_MIN_CHARS) {
            return gapMs <= LONG_OVERLAP_MAX_GAP_MS;
        }
        return equalsFullPrev && gapMs <= SHORT_OVERLAP_MAX_GAP_MS;
    }

    private static boolean endsWithSentencePunctuation(String text) {
        int i = text.length() - 1;
        while (i >= 0) {
            char c = text.charAt(i);
            if (c == '"' || c == '\'' || c == '»' || c == '”' || c == '’' || c == ')' || c == ']') {
                i--;
                continue;
            }
            return c == '.' || c == '!' || c == '?' || c == '…';
        }
        return false;
    }

    private static int countWords(String text) {
        return wordSpans(text).size();
    }

    private static OverlapMatch findWordBoundaryOverlap(String prev, String cur) {
        if (prev == null || prev.isEmpty() || cur == null || cur.isEmpty()) {
            return OverlapMatch.NONE;
        }
        List<WordSpan> prevWords = wordSpans(prev);
        List<WordSpan> curWords = wordSpans(cur);
        int maxK = Math.min(prevWords.size(), curWords.size());
        for (int k = maxK; k >= 1; k--) {
            boolean allMatch = true;
            int prevOffset = prevWords.size() - k;
            for (int j = 0; j < k; j++) {
                if (!prevWords.get(prevOffset + j).lower().equals(curWords.get(j).lower())) {
                    allMatch = false;
                    break;
                }
            }
            if (allMatch) {
                int overlapEndInCur = curWords.get(k - 1).end();
                String remainder = cur.substring(overlapEndInCur).trim();
                return new OverlapMatch(k, overlapEndInCur, k == prevWords.size(), remainder);
            }
        }
        return OverlapMatch.NONE;
    }

    private static List<WordSpan> wordSpans(String text) {
        List<WordSpan> spans = new ArrayList<>();
        int len = text.length();
        int i = 0;
        while (i < len) {
            while (i < len && Character.isWhitespace(text.charAt(i))) {
                i++;
            }
            if (i >= len) {
                break;
            }
            int start = i;
            while (i < len && !Character.isWhitespace(text.charAt(i))) {
                i++;
            }
            spans.add(new WordSpan(start, i, text.substring(start, i).toLowerCase(Locale.ROOT)));
        }
        return spans;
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
        String withoutKaraoke = INLINE_KARAOKE_TAGS.matcher(line).replaceAll("");
        String withoutTags = TAG_CLEANER.matcher(withoutKaraoke).replaceAll(" ");
        String decoded = decodeHtmlEntities(withoutTags);
        return collapseWhitespace(decoded);
    }

    private static String decodeHtmlEntities(String text) {
        if (text.indexOf('&') < 0) {
            return text;
        }
        // Decodifica &amp; per ultimo per evitare doppio unescape (es. &amp;lt; -> &lt;)
        return text
                .replace("&nbsp;", " ")
                .replace("&#160;", " ")
                .replace("&quot;", "\"")
                .replace("&#34;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&lt;", "<")
                .replace("&#60;", "<")
                .replace("&gt;", ">")
                .replace("&#62;", ">")
                .replace("&amp;", "&")
                .replace("&#38;", "&");
    }

    private static String collapseWhitespace(String text) {
        return text.replaceAll("\\s+", " ").trim();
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

    private record WordSpan(int start, int end, String lower) {
    }

    private record OverlapMatch(int wordCount, int charLen, boolean equalsFullPrev, String remainingCurText) {
        private static final OverlapMatch NONE = new OverlapMatch(0, 0, false, "");
    }
}
