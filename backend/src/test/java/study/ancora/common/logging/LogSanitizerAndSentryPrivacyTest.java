package study.ancora.common.logging;

import static org.assertj.core.api.Assertions.assertThat;

import io.sentry.Hint;
import io.sentry.SentryEvent;
import io.sentry.SentryOptions;
import io.sentry.protocol.Message;
import io.sentry.protocol.Request;
import java.util.Map;
import org.junit.jupiter.api.Test;

class LogSanitizerAndSentryPrivacyTest {

    @Test
    void NF_04_NF_12_NF_14_sanitizesApiKeysBearerTokensAndGoogleTokens() {
        String raw = "Failed call with Authorization Bearer eyJhbGciOiJIUzI1NiJ9.secret "
                + "and key sk-proj-1234567890abcdef and google ya29.a0AfH6SMBx999";

        String sanitized = LogSanitizer.sanitizeText(raw);

        assertThat(sanitized)
                .doesNotContain("eyJhbGciOiJIUzI1NiJ9")
                .doesNotContain("sk-proj-1234567890abcdef")
                .doesNotContain("ya29.a0AfH6SMBx999")
                .contains("[REDACTED]");
        assertThat(LogSanitizer.sanitizeText(null)).isNull();
        assertThat(LogSanitizer.sanitizeText("")).isEmpty();
    }

    @Test
    void NF_12_identifiesSensitiveFieldNamesCaseInsensitively() {
        assertThat(LogSanitizer.isSensitiveFieldName("Authorization")).isTrue();
        assertThat(LogSanitizer.isSensitiveFieldName("quote")).isTrue();
        assertThat(LogSanitizer.isSensitiveFieldName("selection")).isTrue();
        assertThat(LogSanitizer.isSensitiveFieldName("transcript")).isTrue();
        assertThat(LogSanitizer.isSensitiveFieldName("playlistUrl")).isTrue();
        assertThat(LogSanitizer.isSensitiveFieldName("auto_tag_name")).isTrue();
        assertThat(LogSanitizer.isSensitiveFieldName("User-Agent")).isFalse();
        assertThat(LogSanitizer.isSensitiveFieldName(null)).isFalse();
    }

    @Test
    void NF_12_F_180_redactsGoogleApiKeysAndSensitiveQueryParams() {
        String raw = "GET https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=PL123"
                + "&key=AIzaSyDummyGoogleApiKey1234567890abcd&access_token=secretTok999 "
                + "fallback api_key=RawKey42 standalone AIzaSyAnotherKey9876543210xyzAB "
                + "refresh_token=1//0gGoogleRefreshSecretTokenXYZ client_secret=GOCSPX-Secret999 "
                + "bare 1//09StandaloneRefreshToken123456";

        String sanitized = LogSanitizer.sanitizeText(raw);

        assertThat(sanitized)
                .doesNotContain("AIzaSyDummyGoogleApiKey1234567890abcd")
                .doesNotContain("AIzaSyAnotherKey9876543210xyzAB")
                .doesNotContain("secretTok999")
                .doesNotContain("RawKey42")
                .doesNotContain("1//0gGoogleRefreshSecretTokenXYZ")
                .doesNotContain("1//09StandaloneRefreshToken123456")
                .doesNotContain("GOCSPX-Secret999")
                .contains("[REDACTED]");
    }

    @Test
    void NF_12_NF_43_sentryBeforeSendScrubsBodyCookiesAndSensitiveHeaders() {
        SentryPrivacyConfig config = new SentryPrivacyConfig();
        SentryOptions.BeforeSendCallback callback = config.sentryBeforeSendCallback();

        SentryEvent event = new SentryEvent();
        Message message = new Message();
        message.setMessage("Error with key sk-ant-api03-1234567890123456");
        message.setFormatted("Error with key sk-ant-api03-1234567890123456");
        event.setMessage(message);

        Request request = new Request();
        request.setData("{\"selection\":\"Quel ramo del lago di Como\",\"prompt\":\"Spiega\"}");
        request.setCookies("SESSION=secret-session-cookie");
        request.setQueryString("q=segreto");
        request.setHeaders(Map.of(
                "Authorization", "Bearer top-secret-token",
                "Cookie", "SESSION=abc",
                "User-Agent", "Mozilla/5.0",
                "X-Custom", "Bearer leaked-token-12345"
        ));
        event.setRequest(request);

        SentryEvent scrubbed = callback.execute(event, new Hint());

        assertThat(scrubbed).isNotNull();
        assertThat(scrubbed.getMessage().getFormatted()).doesNotContain("sk-ant-api03");
        assertThat(scrubbed.getRequest().getData()).isNull();
        assertThat(scrubbed.getRequest().getCookies()).isNull();
        assertThat(scrubbed.getRequest().getQueryString()).isNull();
        assertThat(scrubbed.getRequest().getHeaders())
                .doesNotContainKeys("Authorization", "Cookie")
                .containsEntry("User-Agent", "Mozilla/5.0")
                .containsEntry("X-Custom", "[REDACTED]");
        assertThat(SentryPrivacyConfig.scrubEvent(null)).isNull();
    }
}
