package study.ancora.ai;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.containing;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.junit5.WireMockExtension;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.jdbc.core.JdbcTemplate;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsRepository;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.billing.BillingProperties;
import study.ancora.billing.BillingProvider;
import study.ancora.billing.ProAiBudgetService;
import study.ancora.billing.TrialAiBudgetService;
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.error.ApiProblemException;

/**
 * Verifiche unitarie ADR 0017 su Vision detail:"high", stima token calibrata per modello,
 * parsing architecture.input_modalities su OpenRouter e blocco fail-fast vision=false pre-prenotazione.
 */
class AiVisionAndModelsUnitTest {

    @RegisterExtension
    static final WireMockExtension WIREMOCK = WireMockExtension.newInstance()
            .options(wireMockConfig().dynamicPort())
            .build();

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void parseVisionModalityDistinguishesTrueFalseAndUnknownNull() throws Exception {
        assertThat(OpenRouterAiProvider.parseVisionModality(
                objectMapper.readTree("{\"architecture\":{\"input_modalities\":[\"text\",\"image\"]}}")))
                .isTrue();
        assertThat(OpenRouterAiProvider.parseVisionModality(
                objectMapper.readTree("{\"architecture\":{\"input_modalities\":[\"text\"]}}")))
                .isFalse();
        assertThat(OpenRouterAiProvider.parseVisionModality(
                objectMapper.readTree("{\"architecture\":{}}")))
                .isNull();
        assertThat(OpenRouterAiProvider.parseVisionModality(
                objectMapper.readTree("{}")))
                .isNull();
    }

    @Test
    void estimateImageTokensCalibratedForHighDetailModels() {
        assertThat(AiActionStreamService.estimateImageTokensForModel("openai/gpt-4o-mini")).isEqualTo(28_000);
        assertThat(AiActionStreamService.estimateImageTokensForModel("gpt-4o-mini")).isEqualTo(28_000);
        assertThat(AiActionStreamService.estimateImageTokensForModel("google/gemini-2.5-flash-lite")).isEqualTo(500);
        assertThat(AiActionStreamService.estimateImageTokensForModel("google/gemini-3.1-flash-lite")).isEqualTo(500);
        assertThat(AiActionStreamService.estimateImageTokensForModel("openai/gpt-4o")).isEqualTo(1_500);
        assertThat(AiActionStreamService.estimateImageTokensForModel("anthropic/claude-haiku-5.5")).isEqualTo(1_500);
    }

    @Test
    void openAiCompatibleSupportSendsHighDetailForVisionImages() {
        WIREMOCK.stubFor(post(urlEqualTo("/v1/chat/completions"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "text/event-stream")
                        .withBody("data: {\"choices\":[{\"delta\":{\"content\":\"Traduzione ok\"}}]}\n\ndata: [DONE]\n\n")));

        OpenAiCompatibleSupport client = new OpenAiCompatibleSupport(objectMapper, Duration.ofSeconds(10));
        StringBuilder out = new StringBuilder();
        client.streamChatCompletions(
                WIREMOCK.baseUrl() + "/v1",
                "sk-test",
                java.util.Map.of(),
                "OpenRouter",
                new AiProvider.AiPromptSpec(
                        "google/gemini-2.5-flash-lite",
                        "sys",
                        "Traduci",
                        "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
                        500,
                        0.2
                ),
                out::append,
                () -> false
        );

        assertThat(out.toString()).isEqualTo("Traduzione ok");
        WIREMOCK.verify(postRequestedFor(urlEqualTo("/v1/chat/completions"))
                .withRequestBody(containing("\"detail\":\"high\""))
                .withRequestBody(containing("data:image/webp;base64,")));
    }

    @Test
    void resolveAndReserveRejectsNonVisionCuratedModelBeforeReservingBudget() {
        UUID userId = UUID.randomUUID();
        UserEntity user = new UserEntity();
        user.setId(userId);
        user.setPlan("pro");

        UserRepository userRepo = mock(UserRepository.class);
        when(userRepo.findById(userId)).thenReturn(Optional.of(user));
        UserSettingsRepository settingsRepo = mock(UserSettingsRepository.class);
        when(settingsRepo.findById(userId)).thenReturn(Optional.empty());
        BillingEntitlementService entitlement = mock(BillingEntitlementService.class);
        when(entitlement.isEffectivePro(user)).thenReturn(true);
        when(entitlement.proAiAvailable(user)).thenReturn(true);

        ProAiBudgetService proBudget = mock(ProAiBudgetService.class);
        when(proBudget.resolveProModel("text-only/model", null)).thenReturn("text-only/model");
        when(proBudget.findProModel("text-only/model")).thenReturn(Optional.of(
                new BillingProperties.ProModel("text-only/model", "Text Only",
                        new BigDecimal("0.10"), new BigDecimal("0.40"), false)));

        AiProvider openRouter = mock(AiProvider.class);
        when(openRouter.providerId()).thenReturn("openrouter");

        AiKeyAndUsageService keyService = new AiKeyAndUsageService(
                mock(JdbcTemplate.class),
                settingsRepo,
                userRepo,
                mock(EncryptionService.class),
                entitlement,
                proBudget,
                mock(TrialAiBudgetService.class),
                mock(BillingProvider.class),
                mock(AiUsageRequestWriter.class),
                List.of(openRouter),
                Clock.systemUTC()
        );

        assertThatThrownBy(() -> keyService.resolveAndReserveForAction(
                userId, "pro", "text-only/model", "ask", 500, 1000, true))
                .isInstanceOf(ApiProblemException.class)
                .extracting(ex -> ((ApiProblemException) ex).getCode())
                .isEqualTo("model-vision-unsupported");

        verify(proBudget, never()).reserveForText(
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.anyInt(),
                org.mockito.ArgumentMatchers.anyInt());
    }
}
