package study.ancora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.springframework.stereotype.Component;

@Component
public class OpenRouterAiProvider implements AiProvider {

    private static final Map<String, String> OPENROUTER_HEADERS = Map.of(
            "HTTP-Referer", "https://ancora.study",
            "X-Title", "Ancora"
    );

    private static final List<AiDtos.AiModelOption> FALLBACK_MODELS = List.of(
            new AiDtos.AiModelOption(
                    "google/gemini-2.5-flash-lite",
                    "Gemini 2.5 Flash Lite (OpenRouter)",
                    "openrouter",
                    new BigDecimal("0.10"),
                    new BigDecimal("0.40"),
                    Boolean.TRUE
            ),
            new AiDtos.AiModelOption(
                    "openai/gpt-4o-mini",
                    "GPT-4o mini (OpenRouter)",
                    "openrouter",
                    new BigDecimal("0.15"),
                    new BigDecimal("0.60"),
                    Boolean.TRUE
            ),
            new AiDtos.AiModelOption(
                    "anthropic/claude-sonnet-5.6",
                    "Claude Sonnet 5.6 (OpenRouter)",
                    "openrouter",
                    new BigDecimal("2.00"),
                    new BigDecimal("10.00"),
                    Boolean.TRUE
            )
    );

    private final AiProperties properties;
    private final OpenAiCompatibleSupport client;

    public OpenRouterAiProvider(AiProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.client = new OpenAiCompatibleSupport(objectMapper, properties.requestTimeout());
    }

    @Override
    public String providerId() {
        return "openrouter";
    }

    @Override
    public String displayName() {
        return "OpenRouter";
    }

    @Override
    public String defaultModel() {
        return properties.openrouterSmallModel();
    }

    @Override
    public String smallTranslationModel() {
        return properties.openrouterSmallModel();
    }

    @Override
    public void verifyKey(String apiKey) {
        String base = OpenAiCompatibleSupport.trimTrailingSlash(properties.openrouterBaseUrl());
        client.sendJsonGet(base + "/auth/key", apiKey, OPENROUTER_HEADERS, displayName());
    }

    @Override
    public List<AiDtos.AiModelOption> listModels(String apiKey) {
        String base = OpenAiCompatibleSupport.trimTrailingSlash(properties.openrouterBaseUrl());
        JsonNode root = client.sendJsonGet(base + "/models", apiKey, OPENROUTER_HEADERS, displayName());
        JsonNode data = root.get("data");
        if (data == null || !data.isArray() || data.isEmpty()) {
            return FALLBACK_MODELS;
        }

        List<AiDtos.AiModelOption> models = new ArrayList<>();
        for (JsonNode item : data) {
            String id = item.path("id").asText("").trim();
            if (id.isEmpty()) {
                continue;
            }
            String name = item.path("name").asText(id).trim();
            JsonNode pricing = item.path("pricing");
            BigDecimal inputMillion = OpenAiCompatibleSupport.parsePerTokenPriceToMillion(
                    pricing.get("prompt"), new BigDecimal("0.50")
            );
            BigDecimal outputMillion = OpenAiCompatibleSupport.parsePerTokenPriceToMillion(
                    pricing.get("completion"), new BigDecimal("1.50")
            );
            Boolean vision = parseVisionModality(item);
            models.add(new AiDtos.AiModelOption(id, name, providerId(), inputMillion, outputMillion, vision));
            if (models.size() >= 60) {
                break;
            }
        }
        return models.isEmpty() ? FALLBACK_MODELS : models;
    }

    static Boolean parseVisionModality(JsonNode item) {
        if (item == null || item.isNull()) {
            return null;
        }
        JsonNode modalities = item.path("architecture").path("input_modalities");
        if (!modalities.isArray() || modalities.isEmpty()) {
            return null;
        }
        for (JsonNode modality : modalities) {
            if ("image".equalsIgnoreCase(modality.asText("").trim())) {
                return Boolean.TRUE;
            }
        }
        return Boolean.FALSE;
    }

    @Override
    public AiStreamResult streamCompletion(
            String apiKey,
            AiPromptSpec prompt,
            Consumer<String> onDelta,
            BooleanSupplier isCancelled
    ) {
        return client.streamChatCompletions(
                properties.openrouterBaseUrl(),
                apiKey,
                OPENROUTER_HEADERS,
                displayName(),
                prompt,
                onDelta,
                isCancelled
        );
    }
}
