package study.ancora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.math.BigDecimal;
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
import org.springframework.stereotype.Component;
import study.ancora.common.error.ApiProblemException;

@Component
public class AnthropicAiProvider implements AiProvider {

    private static final String ANTHROPIC_VERSION = "2023-06-01";

    private static final List<AiDtos.AiModelOption> CURATED_MODELS = List.of(
            new AiDtos.AiModelOption(
                    "claude-3-5-haiku-latest",
                    "Claude 3.5 Haiku",
                    "anthropic",
                    new BigDecimal("0.80"),
                    new BigDecimal("4.00")
            ),
            new AiDtos.AiModelOption(
                    "claude-3-7-sonnet-latest",
                    "Claude 3.7 Sonnet",
                    "anthropic",
                    new BigDecimal("3.00"),
                    new BigDecimal("15.00")
            )
    );

    private final AiProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public AnthropicAiProvider(AiProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    @Override
    public String providerId() {
        return "anthropic";
    }

    @Override
    public String displayName() {
        return "Anthropic";
    }

    @Override
    public String defaultModel() {
        return properties.anthropicSmallModel();
    }

    @Override
    public String smallTranslationModel() {
        return properties.anthropicSmallModel();
    }

    @Override
    public void verifyKey(String apiKey) {
        fetchModelsJson(apiKey);
    }

    @Override
    public List<AiDtos.AiModelOption> listModels(String apiKey) {
        JsonNode root = fetchModelsJson(apiKey);
        JsonNode data = root.get("data");
        if (data == null || !data.isArray() || data.isEmpty()) {
            return CURATED_MODELS;
        }
        List<AiDtos.AiModelOption> models = new ArrayList<>();
        for (JsonNode item : data) {
            String id = item.path("id").asText("").trim();
            if (id.isEmpty()) {
                continue;
            }
            String label = item.path("display_name").asText(id).trim();
            BigDecimal inPrice = id.contains("haiku") ? new BigDecimal("0.80") : new BigDecimal("3.00");
            BigDecimal outPrice = id.contains("haiku") ? new BigDecimal("4.00") : new BigDecimal("15.00");
            models.add(new AiDtos.AiModelOption(id, label, providerId(), inPrice, outPrice));
        }
        return models.isEmpty() ? CURATED_MODELS : models;
    }

    @Override
    public AiStreamResult streamCompletion(
            String apiKey,
            AiPromptSpec prompt,
            Consumer<String> onDelta,
            BooleanSupplier isCancelled
    ) {
        String base = OpenAiCompatibleSupport.trimTrailingSlash(properties.anthropicBaseUrl());
        Map<String, Object> bodyMap = new LinkedHashMap<>();
        bodyMap.put("model", prompt.model());
        bodyMap.put("max_tokens", prompt.maxOutputTokens());
        bodyMap.put("temperature", prompt.temperature());
        bodyMap.put("stream", true);
        if (prompt.systemPrompt() != null && !prompt.systemPrompt().isBlank()) {
            bodyMap.put("system", prompt.systemPrompt());
        }
        boolean hasImage = prompt.imageDataUrl() != null && !prompt.imageDataUrl().isBlank();
        if (hasImage) {
            int commaIdx = prompt.imageDataUrl().indexOf(',');
            int semiIdx = prompt.imageDataUrl().indexOf(';');
            String mediaType = (prompt.imageDataUrl().startsWith("data:") && semiIdx > 5)
                    ? prompt.imageDataUrl().substring(5, semiIdx)
                    : "image/png";
            if ("image/jpg".equalsIgnoreCase(mediaType)) {
                mediaType = "image/jpeg";
            }
            String base64Payload = commaIdx >= 0
                    ? prompt.imageDataUrl().substring(commaIdx + 1).replaceAll("\\s+", "")
                    : prompt.imageDataUrl();
            List<Map<String, Object>> parts = List.of(
                    Map.of(
                            "type", "image",
                            "source", Map.of(
                                    "type", "base64",
                                    "media_type", mediaType,
                                    "data", base64Payload
                            )
                    ),
                    Map.of("type", "text", "text", prompt.userPrompt())
            );
            bodyMap.put("messages", List.of(Map.of("role", "user", "content", parts)));
        } else {
            bodyMap.put("messages", List.of(Map.of("role", "user", "content", prompt.userPrompt())));
        }

        String requestJson;
        try {
            requestJson = objectMapper.writeValueAsString(bodyMap);
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile serializzare la richiesta Anthropic", ex);
        }

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(base + "/messages"))
                .timeout(properties.requestTimeout() != null ? properties.requestTimeout() : Duration.ofSeconds(60))
                .header("x-api-key", apiKey)
                .header("anthropic-version", ANTHROPIC_VERSION)
                .header("Content-Type", "application/json")
                .header("Accept", "text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString(requestJson, StandardCharsets.UTF_8))
                .build();

        HttpResponse<InputStream> response;
        try {
            response = httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw OpenAiCompatibleSupport.upstreamUnavailable(displayName());
        } catch (IOException ex) {
            throw OpenAiCompatibleSupport.upstreamUnavailable(displayName());
        }

        int status = response.statusCode();
        if (status == 401 || status == 403) {
            closeQuietly(response.body());
            throw OpenAiCompatibleSupport.invalidKeyProblem(displayName());
        }
        if (hasImage && (status == 400 || status == 422)) {
            closeQuietly(response.body());
            throw OpenAiCompatibleSupport.visionUnsupportedProblem(displayName());
        }
        if (status < 200 || status >= 300) {
            closeQuietly(response.body());
            throw OpenAiCompatibleSupport.upstreamProblem(displayName(), status);
        }

        int inputTokens = 0;
        int outputTokens = 0;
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
                if (payload.isEmpty() || "[DONE]".equals(payload)) {
                    continue;
                }
                JsonNode node = objectMapper.readTree(payload);
                String eventType = node.path("type").asText("");
                if ("message_start".equals(eventType)) {
                    inputTokens = Math.max(inputTokens, node.path("message").path("usage").path("input_tokens").asInt(0));
                } else if ("message_delta".equals(eventType)) {
                    outputTokens = Math.max(outputTokens, node.path("usage").path("output_tokens").asInt(0));
                } else if ("content_block_delta".equals(eventType)) {
                    String delta = node.path("delta").path("text").asText("");
                    if (!delta.isEmpty()) {
                        streamedChars += delta.length();
                        try {
                            onDelta.accept(delta);
                        } catch (AiStreamCancelledException cancelledEx) {
                            stopped = true;
                            break;
                        }
                    }
                } else if ("message_stop".equals(eventType)) {
                    break;
                }
            }
        } catch (AiStreamCancelledException cancelledEx) {
            stopped = true;
        } catch (IOException ex) {
            if (isCancelled.getAsBoolean()) {
                stopped = true;
            } else {
                throw OpenAiCompatibleSupport.upstreamUnavailable(displayName());
            }
        }

        int fallbackIn = OpenAiCompatibleSupport.estimateTokens(
                (prompt.systemPrompt() == null ? 0 : prompt.systemPrompt().length()) + prompt.userPrompt().length()
        );
        int fallbackOut = streamedChars > 0 ? OpenAiCompatibleSupport.estimateTokens(streamedChars) : 0;
        return new AiStreamResult(
                inputTokens > 0 ? inputTokens : fallbackIn,
                outputTokens > 0 ? outputTokens : fallbackOut,
                stopped
        );
    }

    private JsonNode fetchModelsJson(String apiKey) {
        String base = OpenAiCompatibleSupport.trimTrailingSlash(properties.anthropicBaseUrl());
        HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create(base + "/models"))
                .timeout(Duration.ofSeconds(12))
                .header("x-api-key", apiKey)
                .header("anthropic-version", ANTHROPIC_VERSION)
                .header("Accept", "application/json")
                .GET()
                .build();
        try {
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            int status = res.statusCode();
            if (status == 401 || status == 403) {
                throw OpenAiCompatibleSupport.invalidKeyProblem(displayName());
            }
            if (status < 200 || status >= 300) {
                throw OpenAiCompatibleSupport.upstreamProblem(displayName(), status);
            }
            String body = res.body();
            return (body == null || body.isBlank()) ? objectMapper.createObjectNode() : objectMapper.readTree(body);
        } catch (ApiProblemException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw OpenAiCompatibleSupport.upstreamUnavailable(displayName());
        } catch (Exception ex) {
            throw OpenAiCompatibleSupport.upstreamUnavailable(displayName());
        }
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
