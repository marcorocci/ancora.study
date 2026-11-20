package study.ancora.ai;

import java.util.List;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/**
 * Contratto unico per tutti i provider BYOK supportati: OpenRouter, OpenAI e Anthropic (SPEC.md Architettura).
 * Le chiavi arrivano decifrate solo per la durata della chiamata e non vengono mai salvate né loggate (NF-04).
 */
public interface AiProvider {

    String providerId();

    String displayName();

    String defaultModel();

    String smallTranslationModel();

    void verifyKey(String apiKey);

    List<AiDtos.AiModelOption> listModels(String apiKey);

    AiStreamResult streamCompletion(
            String apiKey,
            AiPromptSpec prompt,
            Consumer<String> onDelta,
            BooleanSupplier isCancelled
    );

    default AiCompletionResult completeSync(String apiKey, AiPromptSpec prompt) {
        StringBuilder sb = new StringBuilder();
        AiStreamResult res = streamCompletion(apiKey, prompt, sb::append, () -> false);
        return new AiCompletionResult(sb.toString(), res.inputTokens(), res.outputTokens());
    }

    record AiPromptSpec(
            String model,
            String systemPrompt,
            String userPrompt,
            String imageDataUrl,
            int maxOutputTokens,
            double temperature
    ) {
        public AiPromptSpec(
                String model,
                String systemPrompt,
                String userPrompt,
                int maxOutputTokens,
                double temperature
        ) {
            this(model, systemPrompt, userPrompt, null, maxOutputTokens, temperature);
        }

        @Override
        public String toString() {
            return "AiPromptSpec[model=" + model
                    + ", userPrompt=[REDACTED], imageDataUrl=[REDACTED]"
                    + ", maxOutputTokens=" + maxOutputTokens + "]";
        }
    }

    record AiStreamResult(
            int inputTokens,
            int outputTokens,
            boolean stopped
    ) {
    }

    record AiCompletionResult(
            String content,
            int inputTokens,
            int outputTokens
    ) {
    }
}
