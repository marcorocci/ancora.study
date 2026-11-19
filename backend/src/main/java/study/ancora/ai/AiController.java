package study.ancora.ai;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1")
@Tag(name = "AI", description = "Chiavi BYOK, azioni AI in streaming e traduzione selezione (F-36, F-40..F-49)")
public class AiController {

    private final AiKeyAndUsageService keysAndUsage;
    private final AiActionStreamService actions;
    private final TranslationService translations;

    public AiController(
            AiKeyAndUsageService keysAndUsage,
            AiActionStreamService actions,
            TranslationService translations
    ) {
        this.keysAndUsage = keysAndUsage;
        this.actions = actions;
        this.translations = translations;
    }

    @GetMapping("/ai/keys")
    public AiDtos.AiKeysListResponse getMyKeys() {
        return keysAndUsage.listKeys(CurrentUser.requireUserId());
    }

    @PutMapping("/ai/keys/{provider}")
    public AiDtos.ApiKeyResponse putMyKey(
            @PathVariable String provider,
            @Valid @RequestBody AiDtos.SaveApiKeyRequest body
    ) {
        return keysAndUsage.saveAndVerifyKey(CurrentUser.requireUserId(), provider, body.apiKey());
    }

    @DeleteMapping("/ai/keys/{provider}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMyKey(@PathVariable String provider) {
        keysAndUsage.deleteKey(CurrentUser.requireUserId(), provider);
    }

    @GetMapping("/ai/models")
    public AiDtos.AiModelsResponse getProviderModels(
            @RequestParam(name = "provider", required = false) String provider
    ) {
        return keysAndUsage.listModels(CurrentUser.requireUserId(), provider);
    }

    @PostMapping("/ai/estimate")
    public AiDtos.AiChapterEstimateResponse estimateChapterCost(
            @Valid @RequestBody AiDtos.AiChapterEstimateRequest body
    ) {
        return actions.estimateChapter(CurrentUser.requireUserId(), body);
    }

    @PostMapping(path = "/ai/actions", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter executeStreamingAction(
            @Valid @RequestBody AiDtos.AiActionRequest body,
            HttpServletResponse servletRes
    ) {
        servletRes.setHeader("X-Accel-Buffering", "no");
        servletRes.setHeader("Cache-Control", "no-cache, no-transform");
        return actions.streamAction(CurrentUser.requireUserId(), body);
    }

    @PostMapping("/ai/cards/suggest")
    public AiDtos.SuggestCardsResponse proposeFlashcards(
            @Valid @RequestBody AiDtos.SuggestCardsRequest body
    ) {
        return actions.suggestCards(CurrentUser.requireUserId(), body);
    }

    @GetMapping("/ai/usage")
    public AiDtos.AiUsageSummaryResponse getMyAiUsage() {
        return keysAndUsage.getUsage(CurrentUser.requireUserId());
    }

    @PostMapping("/translate")
    public AiDtos.TranslateResponse translateSelectedPassage(
            @Valid @RequestBody AiDtos.TranslateRequest body
    ) {
        return translations.translateSelection(CurrentUser.requireUserId(), body);
    }
}
