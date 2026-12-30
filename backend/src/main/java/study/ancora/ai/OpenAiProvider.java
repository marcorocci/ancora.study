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
public class OpenAiProvider implements AiProvider {

    private static final List<AiDtos.AiModelOption> CURATED_MODELS = List.of(
            new AiDtos.AiModelOption("gpt-4o-mini", "GPT-4o mini", "openai", new BigDecimal("0.15"), new BigDecimal("0.60"), Boolean.TRUE),
            new AiDtos.AiModelOption("gpt-4o", "GPT-4o", "openai", new BigDecimal("2.50"), new BigDecimal("10.00"), Boolean.TRUE),
            new AiDtos.AiModelOption("gpt-4.1-mini", "GPT-4.1 mini", "openai", new BigDecimal("0.40"), new BigDecimal("1.60"), Boolean.TRUE)
    );

    private final AiProperties properties;
    private final OpenAiCompatibleSupport client;

    public OpenAiProvider(AiProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.client = new OpenAiCompatibleSupport(objectMapper, properties.requestTimeout());
    }

    @Override
    public String providerId() {
        return "openai";
    }

    @Override
    public String displayName() {
        return "OpenAI";
    }

    @Override
    public String defaultModel() {
        return properties.openaiSmallModel();
    }

    @Override
    public String smallTranslationModel() {
        return properties.openaiSmallModel();
    }

    @Override
    public void verifyKey(String apiKey) {
        String base = OpenAiCompatibleSupport.trimTrailingSlash(properties.openaiBaseUrl());
        client.sendJsonGet(base + "/models", apiKey, Map.of(), displayName());
    }

    @Override
    public List<AiDtos.AiModelOption> listModels(String apiKey) {
        String base = OpenAiCompatibleSupport.trimTrailingSlash(properties.openaiBaseUrl());
        JsonNode root = client.sendJsonGet(base + "/models", apiKey, Map.of(), displayName());
        JsonNode data = root.get("data");
        if (data == null || !data.isArray() || data.isEmpty()) {
            return CURATED_MODELS;
        }

        List<AiDtos.AiModelOption> models = new ArrayList<>();
        for (JsonNode item : data) {
            String id = item.path("id").asText("").trim();
            if (id.startsWith("gpt-") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) {
                BigDecimal inPrice = id.contains("mini") ? new BigDecimal("0.15") : new BigDecimal("2.50");
                BigDecimal outPrice = id.contains("mini") ? new BigDecimal("0.60") : new BigDecimal("10.00");
                models.add(new AiDtos.AiModelOption(id, id, providerId(), inPrice, outPrice));
            }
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
        return client.streamChatCompletions(
                properties.openaiBaseUrl(),
                apiKey,
                Map.of(),
                displayName(),
                prompt,
                onDelta,
                isCancelled
        );
    }
}
