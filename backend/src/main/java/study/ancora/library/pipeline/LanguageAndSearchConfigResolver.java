package study.ancora.library.pipeline;

import java.util.Locale;
import org.apache.tika.langdetect.optimaize.OptimaizeLangDetector;
import org.apache.tika.language.detect.LanguageDetector;
import org.apache.tika.language.detect.LanguageResult;
import org.springframework.stereotype.Component;

/**
 * Rileva la lingua del testo (Apache Tika Optimaize) e associa la configurazione
 * full-text di PostgreSQL (italian, english, simple) secondo NF-34.
 */
@Component
public class LanguageAndSearchConfigResolver {

    private final LanguageDetector detector;

    public LanguageAndSearchConfigResolver() {
        this.detector = new OptimaizeLangDetector().loadModels();
    }

    public String detectLanguage(String extractedText, String declaredLanguage) {
        if (extractedText != null && extractedText.trim().length() >= 30) {
            String sample = extractedText.length() > 20_000
                    ? extractedText.substring(0, 20_000)
                    : extractedText;
            LanguageResult result = detector.detect(sample);
            if (result != null && result.getLanguage() != null && !result.getLanguage().isBlank()
                    && (result.isReasonablyCertain() || declaredLanguage == null || declaredLanguage.isBlank())) {
                return normalizeLangCode(result.getLanguage());
            }
        }
        if (declaredLanguage != null && !declaredLanguage.isBlank()) {
            return normalizeLangCode(declaredLanguage);
        }
        return "it";
    }

    public static String normalizeLangCode(String raw) {
        if (raw == null || raw.isBlank()) {
            return "it";
        }
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        int sep = clean.indexOf('-');
        if (sep < 0) {
            sep = clean.indexOf('_');
        }
        String code = sep > 0 ? clean.substring(0, sep) : clean;
        if ("ita".equals(code)) {
            return "it";
        }
        if ("eng".equals(code)) {
            return "en";
        }
        return code.length() > 8 ? code.substring(0, 8) : code;
    }

    public static String toPostgresSearchConfig(String languageCode) {
        if (languageCode == null || languageCode.isBlank()) {
            return "simple";
        }
        String code = normalizeLangCode(languageCode);
        return switch (code) {
            case "it" -> "italian";
            case "en" -> "english";
            default -> "simple";
        };
    }
}
