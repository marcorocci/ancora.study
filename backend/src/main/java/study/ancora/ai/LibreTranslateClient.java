package study.ancora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import study.ancora.common.error.ApiProblemException;

/**
 * Client verso LibreTranslate self-hosted per tradurre la selezione anche senza chiave AI (F-36, NF-45).
 */
@Component
public class LibreTranslateClient {

    private final AiProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public LibreTranslateClient(AiProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(1200))
                .build();
    }

    public TranslationOutcome translate(String text, String sourceLang, String targetLang) {
        String base = OpenAiCompatibleSupport.trimTrailingSlash(properties.libretranslateBaseUrl());
        Duration timeout = properties.translateTimeout() != null
                ? properties.translateTimeout()
                : Duration.ofMillis(1500);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("q", text);
        payload.put("source", (sourceLang == null || sourceLang.isBlank()) ? "auto" : sourceLang);
        payload.put("target", targetLang);
        payload.put("format", "text");
        payload.put("alternatives", 2);

        try {
            String json = objectMapper.writeValueAsString(payload);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(base + "/translate"))
                    .timeout(timeout)
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8))
                    .build();

            HttpResponse<String> response = httpClient.send(
                    request,
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
            );
            if (response.statusCode() == 400 && isUnsupportedLanguageResponse(response.body())) {
                throw unsupportedLanguageProblem();
            }
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw unavailableProblem();
            }

            JsonNode root = objectMapper.readTree(response.body());
            String translated = root.path("translatedText").asText("").trim();
            if (translated.isEmpty()) {
                throw unavailableProblem();
            }

            String definition = null;
            JsonNode alternatives = root.get("alternatives");
            if (alternatives != null && alternatives.isArray() && !alternatives.isEmpty()) {
                StringBuilder altBuilder = new StringBuilder();
                for (JsonNode alt : alternatives) {
                    String candidate = alt.asText("").trim();
                    if (!candidate.isEmpty() && !candidate.equalsIgnoreCase(translated)) {
                        if (!altBuilder.isEmpty()) {
                            altBuilder.append(" · ");
                        }
                        altBuilder.append(candidate);
                    }
                }
                if (!altBuilder.isEmpty()) {
                    definition = altBuilder.toString();
                }
            }

            return new TranslationOutcome(translated, definition);
        } catch (ApiProblemException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw unavailableProblem();
        } catch (Exception ex) {
            throw unavailableProblem();
        }
    }

    private boolean isUnsupportedLanguageResponse(String body) {
        if (body == null || body.isBlank()) {
            return false;
        }
        try {
            JsonNode root = objectMapper.readTree(body);
            String err = root.path("error").asText("").toLowerCase(Locale.ROOT);
            return err.contains("not supported")
                    || err.contains("unsupported")
                    || err.contains("invalid target language")
                    || err.contains("invalid source language");
        } catch (Exception ignored) {
            return false;
        }
    }

    private static ApiProblemException unsupportedLanguageProblem() {
        return new ApiProblemException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "translation-language-unsupported",
                "Lingua non supportata da LibreTranslate",
                "La traduzione integrata copre solo le lingue configurate sul server (IT, EN, FR, DE, ES). Per altre lingue attiva il Piano Pro o collega una chiave AI nel Profilo."
        );
    }

    private static ApiProblemException unavailableProblem() {
        return new ApiProblemException(
                HttpStatus.BAD_GATEWAY,
                "translation-service-unavailable",
                "Traduzione non disponibile",
                "Il servizio di traduzione non è raggiungibile in questo momento. Riprova tra poco o collega una chiave AI."
        );
    }

    public record TranslationOutcome(String translation, String definition) {
    }
}
