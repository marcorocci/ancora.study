package study.ancora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.springframework.http.HttpStatus;
import study.ancora.common.error.ApiProblemException;

/**
 * Client HTTP streaming condiviso per API compatibili con OpenAI Chat Completions (OpenRouter e OpenAI).
 * Chiude immediatamente lo stream HTTP a monte quando {@code isCancelled} diventa vero (F-44).
 */
final class OpenAiCompatibleSupport {

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;
    private final Duration requestTimeout;

    OpenAiCompatibleSupport(ObjectMapper objectMapper, Duration requestTimeout) {
        this.objectMapper = objectMapper;
        this.requestTimeout = requestTimeout != null ? requestTimeout : Duration.ofSeconds(60);
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    JsonNode sendJsonGet(String url, String apiKey, Map<String, String> extraHeaders, String providerName) {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(url))
                .timeout(Duration.ofSeconds(12))
                .header("Authorization", "Bearer " + apiKey)
                .header("Accept", "application/json")
                .GET();
        extraHeaders.forEach(builder::header);

        try {
            HttpResponse<String> response = httpClient.send(
                    builder.build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
            );
            int status = response.statusCode();
            if (status == 401 || status == 403) {
                throw invalidKeyProblem(providerName);
            }
            if (status < 200 || status >= 300) {
                throw upstreamProblem(providerName, status);
            }
            String body = response.body();
            return (body == null || body.isBlank()) ? objectMapper.createObjectNode() : objectMapper.readTree(body);
        } catch (ApiProblemException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw upstreamUnavailable(providerName);
        } catch (Exception ex) {
            throw upstreamUnavailable(providerName);
        }
    }

    AiProvider.AiStreamResult streamChatCompletions(
            String baseUrl,
            String apiKey,
            Map<String, String> extraHeaders,
            String providerName,
            AiProvider.AiPromptSpec prompt,
            Consumer<String> onDelta,
            BooleanSupplier isCancelled
    ) {
        Map<String, Object> bodyMap = new LinkedHashMap<>();
        bodyMap.put("model", prompt.model());
        bodyMap.put("stream", true);
        bodyMap.put("temperature", prompt.temperature());
        bodyMap.put("max_tokens", prompt.maxOutputTokens());
        bodyMap.put("stream_options", Map.of("include_usage", true));

        List<Map<String, Object>> messages = new ArrayList<>(2);
        if (prompt.systemPrompt() != null && !prompt.systemPrompt().isBlank()) {
            messages.add(Map.of("role", "system", "content", prompt.systemPrompt()));
        }
        boolean hasImage = prompt.imageDataUrl() != null && !prompt.imageDataUrl().isBlank();
        if (hasImage) {
            List<Map<String, Object>> multimodalParts = List.of(
                    Map.of("type", "text", "text", prompt.userPrompt()),
                    Map.of("type", "image_url", "image_url", Map.of("url", prompt.imageDataUrl(), "detail", "high"))
            );
            messages.add(Map.of("role", "user", "content", multimodalParts));
        } else {
            messages.add(Map.of("role", "user", "content", prompt.userPrompt()));
        }
        bodyMap.put("messages", messages);

        String requestJson;
        try {
            requestJson = objectMapper.writeValueAsString(bodyMap);
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile serializzare la richiesta AI", ex);
        }

        HttpRequest.Builder reqBuilder = HttpRequest.newBuilder()
                .uri(URI.create(trimTrailingSlash(baseUrl) + "/chat/completions"))
                .timeout(requestTimeout)
                .header("Authorization", "Bearer " + apiKey)
                .header("Content-Type", "application/json")
                .header("Accept", "text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString(requestJson, StandardCharsets.UTF_8));
        extraHeaders.forEach(reqBuilder::header);

        HttpResponse<InputStream> response;
        try {
            response = httpClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofInputStream());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw upstreamUnavailable(providerName);
        } catch (IOException ex) {
            throw upstreamUnavailable(providerName);
        }

        int status = response.statusCode();
        if (status == 401 || status == 403) {
            closeQuietly(response.body());
            throw invalidKeyProblem(providerName);
        }
        if (hasImage && (status == 400 || status == 422)) {
            closeQuietly(response.body());
            throw visionUnsupportedProblem(providerName);
        }
        if (status < 200 || status >= 300) {
            closeQuietly(response.body());
            throw upstreamProblem(providerName, status);
        }

        int reportedInputTokens = 0;
        int reportedOutputTokens = 0;
        int streamedChars = 0;
        boolean stopped = false;

        try (InputStream bodyStream = response.body();
             BufferedReader reader = new BufferedReader(new InputStreamReader(bodyStream, StandardCharsets.UTF_8))) {

            String line;
            while ((line = reader.readLine()) != null) {
                if (isCancelled.getAsBoolean()) {
                    stopped = true;
                    break;
                }
                if (!line.startsWith("data:")) {
                    continue;
                }
                String payload = line.substring(5).trim();
                if (payload.isEmpty()) {
                    continue;
                }
                if ("[DONE]".equals(payload)) {
                    break;
                }
                JsonNode eventNode = objectMapper.readTree(payload);
                JsonNode errNode = eventNode.get("error");
                if (errNode != null && !errNode.isNull()) {
                    throw new ApiProblemException(
                            HttpStatus.BAD_GATEWAY,
                            "ai-provider-error",
                            "Errore dal provider AI",
                            "Il modello selezionato su " + providerName
                                    + " ha interrotto la risposta con un errore. Riprova o cambia modello in ⚙️."
                    );
                }
                JsonNode usage = eventNode.get("usage");
                if (usage != null && usage.isObject()) {
                    reportedInputTokens = Math.max(reportedInputTokens, usage.path("prompt_tokens").asInt(0));
                    reportedOutputTokens = Math.max(reportedOutputTokens, usage.path("completion_tokens").asInt(0));
                }
                JsonNode choices = eventNode.get("choices");
                if (choices != null && choices.isArray() && !choices.isEmpty()) {
                    String delta = choices.get(0).path("delta").path("content").asText("");
                    if (!delta.isEmpty()) {
                        streamedChars += delta.length();
                        try {
                            onDelta.accept(delta);
                        } catch (AiStreamCancelledException cancelledEx) {
                            stopped = true;
                            break;
                        }
                    }
                }
            }
        } catch (AiStreamCancelledException cancelledEx) {
            stopped = true;
        } catch (ApiProblemException apiEx) {
            throw apiEx;
        } catch (IOException ex) {
            if (isCancelled.getAsBoolean()) {
                stopped = true;
            } else {
                throw upstreamUnavailable(providerName);
            }
        }

        int estInput = estimateTokens(
                (prompt.systemPrompt() == null ? 0 : prompt.systemPrompt().length()) + prompt.userPrompt().length()
        ) + (hasImage ? AiActionStreamService.estimateImageTokensForModel(prompt.model()) : 0);
        int estOutput = streamedChars > 0 ? estimateTokens(streamedChars) : 0;

        int finalInput = reportedInputTokens > 0 ? reportedInputTokens : estInput;
        int finalOutput = reportedOutputTokens > 0 ? reportedOutputTokens : estOutput;
        return new AiProvider.AiStreamResult(finalInput, finalOutput, stopped);
    }

    static int estimateTokens(int charCount) {
        if (charCount <= 0) {
            return 0;
        }
        return Math.max(1, (charCount + 3) / 4);
    }

    static BigDecimal parsePerTokenPriceToMillion(JsonNode node, BigDecimal fallback) {
        if (node == null || node.isNull()) {
            return fallback;
        }
        try {
            BigDecimal perToken = new BigDecimal(node.asText().trim());
            if (perToken.signum() < 0) {
                return fallback;
            }
            return perToken.multiply(BigDecimal.valueOf(1_000_000L)).setScale(4, RoundingMode.HALF_UP);
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }

    static String trimTrailingSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }

    static ApiProblemException invalidKeyProblem(String providerName) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-ai-key",
                "Chiave API non valida",
                "La chiave fornita per " + providerName + " è stata rifiutata dal provider. Controlla di averla incollata per intero."
        );
    }

    static ApiProblemException visionUnsupportedProblem(String providerName) {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "model-vision-unsupported",
                "Modello senza supporto immagini",
                "Il modello selezionato su " + providerName
                        + " non supporta l'analisi di immagini o formule ritagliate. Apri ⚙️ Impostazioni AI e scegli un modello Vision (es. Gemini Flash/Pro, GPT-4o o Claude Sonnet)."
        );
    }

    static ApiProblemException upstreamProblem(String providerName, int status) {
        HttpStatus mapped = status == 429 ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.BAD_GATEWAY;
        String detail = status == 429
                ? "Il provider " + providerName + " ha segnalato un limite di frequenza o credito esaurito sulla tua chiave."
                : "Il provider " + providerName + " ha restituito un errore temporaneo (HTTP " + status + ").";
        return new ApiProblemException(mapped, "ai-provider-error", "Errore dal provider AI", detail);
    }

    static ApiProblemException upstreamUnavailable(String providerName) {
        return new ApiProblemException(
                HttpStatus.BAD_GATEWAY,
                "ai-provider-unreachable",
                "Provider AI non raggiungibile",
                "Impossibile contattare " + providerName + " in questo momento. Riprova tra poco."
        );
    }

    private static void closeQuietly(InputStream in) {
        if (in != null) {
            try {
                in.close();
            } catch (IOException ignored) {
            }
        }
    }
}
