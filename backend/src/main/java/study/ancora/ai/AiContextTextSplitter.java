package study.ancora.ai;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Riduzione del contesto inviato ai modelli (max ~2.000 parole attorno alla selezione, F-42, NF-11),
 * suddivisione dei capitoli lunghi (F-43) e risoluzione della lingua di risposta (F-49).
 */
public final class AiContextTextSplitter {

    private AiContextTextSplitter() {
    }

    static String boundedSelectionContext(String selection, String surrounding, int maxWords) {
        String sel = selection == null ? "" : selection.trim();
        if (surrounding == null || surrounding.isBlank()) {
            return limitWords(sel, maxWords);
        }
        String ctx = surrounding.trim();
        if (wordCount(ctx) <= maxWords) {
            return ctx.contains(sel) ? ctx : limitWords(sel + "\n\n" + ctx, maxWords);
        }

        int pos = ctx.indexOf(sel);
        if (pos < 0) {
            int budgetAfterSel = Math.max(0, maxWords - wordCount(sel));
            return budgetAfterSel == 0 ? limitWords(sel, maxWords) : sel + "\n\n" + limitWords(ctx, budgetAfterSel);
        }

        int charRadius = Math.max(240, ((maxWords * 6) - sel.length()) / 2);
        int from = Math.max(0, pos - charRadius);
        int to = Math.min(ctx.length(), pos + sel.length() + charRadius);
        String slice = ctx.substring(from, to).trim();
        String limited = limitWords(slice, maxWords);
        return limited.contains(sel) ? limited : limitWords(sel, maxWords);
    }

    static List<String> chunkChapterByWords(String chapterText, int maxWordsPerChunk) {
        if (chapterText == null || chapterText.isBlank()) {
            return List.of("");
        }
        String[] blocks = chapterText.trim().split("\\R{2,}");
        List<String> out = new ArrayList<>();
        StringBuilder acc = new StringBuilder();
        int accWords = 0;

        for (String rawBlock : blocks) {
            String block = rawBlock.trim();
            if (block.isEmpty()) {
                continue;
            }
            int bWords = wordCount(block);
            if (bWords > maxWordsPerChunk) {
                if (accWords > 0) {
                    out.add(acc.toString());
                    acc.setLength(0);
                    accWords = 0;
                }
                String[] tokens = block.split("\\s+");
                StringBuilder part = new StringBuilder();
                int count = 0;
                for (String token : tokens) {
                    if (count >= maxWordsPerChunk) {
                        out.add(part.toString());
                        part.setLength(0);
                        count = 0;
                    }
                    if (!part.isEmpty()) {
                        part.append(' ');
                    }
                    part.append(token);
                    count++;
                }
                if (!part.isEmpty()) {
                    acc.append(part);
                    accWords = count;
                }
            } else if (accWords > 0 && accWords + bWords > maxWordsPerChunk) {
                out.add(acc.toString());
                acc.setLength(0);
                acc.append(block);
                accWords = bWords;
            } else {
                if (!acc.isEmpty()) {
                    acc.append("\n\n");
                }
                acc.append(block);
                accWords += bWords;
            }
        }
        if (!acc.isEmpty()) {
            out.add(acc.toString());
        }
        return out.isEmpty() ? List.of(chapterText.trim()) : out;
    }

    public static int wordCount(String text) {
        if (text == null || text.isBlank()) {
            return 0;
        }
        return text.trim().split("\\s+").length;
    }

    public static String limitWords(String text, int maxWords) {
        if (text == null || text.isBlank() || maxWords <= 0) {
            return "";
        }
        String[] tokens = text.trim().split("\\s+");
        if (tokens.length <= maxWords) {
            return text.trim();
        }
        return String.join(" ", java.util.Arrays.copyOf(tokens, maxWords));
    }

    static String resolveReplyLanguage(String override, String savedPref, String uiLocale, String docLang) {
        String mode = firstPresent(override, savedPref, "ui").toLowerCase(Locale.ROOT);
        return switch (mode) {
            case "ui" -> normalizeLang(firstPresent(uiLocale, "it"));
            case "content" -> normalizeLang(firstPresent(docLang, uiLocale, "it"));
            default -> normalizeLang(mode);
        };
    }

    static String normalizeLang(String code) {
        if (code == null || code.isBlank()) {
            return "it";
        }
        String low = code.trim().toLowerCase(Locale.ROOT);
        if ("auto".equals(low)) {
            return "auto";
        }
        int idx = low.indexOf('-');
        if (idx < 0) {
            idx = low.indexOf('_');
        }
        return idx > 0 ? low.substring(0, idx) : low;
    }

    static String langLabel(String code) {
        return switch (normalizeLang(code)) {
            case "it" -> "italiano";
            case "en" -> "inglese";
            case "fr" -> "francese";
            case "de" -> "tedesco";
            case "es" -> "spagnolo";
            default -> code;
        };
    }

    static String engineLabel(String engine) {
        return switch (engine) {
            case "pro" -> "AI Pro";
            case "openrouter" -> "OpenRouter";
            case "openai" -> "OpenAI";
            case "anthropic" -> "Anthropic";
            case "libretranslate" -> "LibreTranslate";
            default -> engine;
        };
    }

    static String firstPresent(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v.trim();
            }
        }
        return "";
    }
}
