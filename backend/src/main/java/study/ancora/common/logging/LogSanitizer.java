package study.ancora.common.logging;

import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Utility di offuscamento per garantire che chiavi API, token OAuth e testi
 * degli utenti non finiscano mai nei log o nei report di errore (NF-04, NF-12, NF-14).
 */
public final class LogSanitizer {

    private static final String REDACTED = "[REDACTED]";

    private static final Pattern BEARER_OR_KEY_PATTERN = Pattern.compile(
            "(?i)(bearer\\s+[A-Za-z0-9._\\-~+/]+=*|sk-or-v1-[A-Za-z0-9_\\-]{8,}|sk-ant-[A-Za-z0-9_\\-]{8,}|sk-[A-Za-z0-9_\\-]{8,}|ya29\\.[A-Za-z0-9._\\-]+"
                    + "|1//[A-Za-z0-9._\\-]{10,}|AIza[A-Za-z0-9_\\-]{20,}|pdl_[A-Za-z0-9_\\-]{8,}|gh[ous]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|ts=\\d+;h1=[0-9a-f]{16,}(?:;h1=[0-9a-f]{16,})*)");

    private static final Pattern QUERY_SECRET_PARAM_PATTERN = Pattern.compile(
            "(?i)((?:[?&]|\\b)(?:api_key|access_token|refresh_token|client_secret|code_verifier)=|[?&]key=)[^&\\s\"']+");

    private static final Set<String> SENSITIVE_FIELD_NAMES = Set.of(
            "authorization",
            "x-api-key",
            "cookie",
            "set-cookie",
            "password",
            "apikey",
            "api_key",
            "key",
            "token",
            "refresh_token",
            "code_verifier",
            "codeverifier",
            "paddle-signature",
            "webhook_secret",
            "webhooksecret",
            "client_token",
            "quote",
            "note",
            "prefix",
            "exact",
            "suffix",
            "selection",
            "context",
            "chaptertext",
            "chapter_text",
            "question",
            "text",
            "body",
            "query",
            "prompt",
            "transcript",
            "studentexplanation",
            "student_explanation",
            "focusprompt",
            "focus_prompt",
            "explanation",
            "playlisturl",
            "playlist_url",
            "autotagname",
            "auto_tag_name"
    );

    private LogSanitizer() {
    }

    public static String sanitizeText(String input) {
        if (input == null || input.isEmpty()) {
            return input;
        }
        String redactedKeys = BEARER_OR_KEY_PATTERN.matcher(input).replaceAll(REDACTED);
        return QUERY_SECRET_PARAM_PATTERN.matcher(redactedKeys).replaceAll("$1" + REDACTED);
    }

    public static boolean isSensitiveFieldName(String fieldName) {
        if (fieldName == null) {
            return false;
        }
        String normalized = fieldName.trim().toLowerCase(Locale.ROOT);
        return SENSITIVE_FIELD_NAMES.contains(normalized);
    }
}
