package study.ancora.common.logging;

import io.sentry.SentryEvent;
import io.sentry.SentryOptions;
import io.sentry.protocol.Message;
import io.sentry.protocol.Request;
import java.util.HashMap;
import java.util.Map;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Configura il filtro privacy prima dell'invio degli errori a GlitchTip (NF-43, NF-12, NF-04).
 */
@Configuration
public class SentryPrivacyConfig {

    @Bean
    public SentryOptions.BeforeSendCallback sentryBeforeSendCallback() {
        return (event, hint) -> scrubEvent(event);
    }

    static SentryEvent scrubEvent(SentryEvent event) {
        if (event == null) {
            return null;
        }

        Message message = event.getMessage();
        if (message != null) {
            message.setFormatted(LogSanitizer.sanitizeText(message.getFormatted()));
            message.setMessage(LogSanitizer.sanitizeText(message.getMessage()));
        }

        Request request = event.getRequest();
        if (request != null) {
            request.setData(null);
            request.setCookies(null);
            request.setQueryString(null);
            if (request.getHeaders() != null) {
                Map<String, String> cleanHeaders = new HashMap<>();
                request.getHeaders().forEach((k, v) -> {
                    if (!LogSanitizer.isSensitiveFieldName(k)) {
                        cleanHeaders.put(k, LogSanitizer.sanitizeText(v));
                    }
                });
                request.setHeaders(cleanHeaders);
            }
        }

        return event;
    }
}
