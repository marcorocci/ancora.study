package study.ancora.ai;

import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import java.io.IOException;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import study.ancora.account.GuestGuard;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1")
@Tag(name = "AI", description = "Chiavi BYOK, azioni AI in streaming e traduzione selezione (F-36, F-40..F-49)")
public class AiController {

    private final AiKeyAndUsageService keysAndUsage;
    private final AiActionStreamService actions;
    private final TranslationService translations;
    private final GuestGuard guestGuard;

    public AiController(
            AiKeyAndUsageService keysAndUsage,
            AiActionStreamService actions,
            TranslationService translations,
            GuestGuard guestGuard
    ) {
        this.keysAndUsage = keysAndUsage;
        this.actions = actions;
        this.translations = translations;
        this.guestGuard = guestGuard;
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
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return keysAndUsage.saveAndVerifyKey(userId, provider, body.apiKey());
    }

    @DeleteMapping("/ai/keys/{provider}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMyKey(@PathVariable String provider) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        keysAndUsage.deleteKey(userId, provider);
    }

    @GetMapping("/ai/models")
    public AiDtos.AiModelsResponse getProviderModels(
            @RequestParam(name = "provider", required = false) String provider
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return keysAndUsage.listModels(userId, provider);
    }

    @PostMapping("/ai/estimate")
    public AiDtos.AiChapterEstimateResponse estimateChapterCost(
            @Valid @RequestBody AiDtos.AiChapterEstimateRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return actions.estimateChapter(userId, body);
    }

    @PostMapping(path = "/ai/actions", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter executeStreamingAction(
            @Valid @RequestBody AiDtos.AiActionRequest body,
            HttpServletResponse servletRes
    ) throws IOException {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        servletRes.setHeader("X-Accel-Buffering", "no");
        servletRes.setHeader("Cache-Control", "no-cache, no-transform");
        // Validazioni, chiavi e prenotazioni Pro avvengono qui: un errore resta una normale risposta 4xx
        SseEmitter emitter = actions.streamAction(userId, body);
        // Commit sul thread della richiesta prima che il task di streaming scriva: gli header di sicurezza
        // vengono scritti una sola volta qui, senza scritture concorrenti con il thread SSE.
        servletRes.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
        servletRes.flushBuffer();
        return emitter;
    }

    @PostMapping("/ai/cards/suggest")
    public AiDtos.SuggestCardsResponse proposeFlashcards(
            @Valid @RequestBody AiDtos.SuggestCardsRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return actions.suggestCards(userId, body);
    }

    @GetMapping("/ai/usage")
    public AiDtos.AiUsageSummaryResponse getMyAiUsage() {
        return keysAndUsage.getUsage(CurrentUser.requireUserId());
    }

    @PostMapping("/translate")
    public AiDtos.TranslateResponse translateSelectedPassage(
            @Valid @RequestBody AiDtos.TranslateRequest body
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return translations.translateSelection(userId, body);
    }
}
