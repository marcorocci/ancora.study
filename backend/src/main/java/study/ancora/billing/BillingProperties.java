package study.ancora.billing;

import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Configurazione centralizzata del Piano Pro (docs/pro.md §4.1):
 * quote storage Free/Pro, provider Merchant of Record (disabled | paddle | mock),
 * prezzi Paddle, prezzi display e Portafoglio AI incluso server-side.
 * Tutti i segreti arrivano da variabili d'ambiente e non vengono mai loggati (NF-04, NF-12).
 */
@ConfigurationProperties(prefix = "ancora.billing")
public record BillingProperties(
        @DefaultValue("2147483648") long freeDocsQuotaBytes,
        @DefaultValue("32212254720") long proDocsQuotaBytes,
        @DefaultValue("5368709120") long freeVideoQuotaBytes,
        @DefaultValue("53687091200") long proVideoQuotaBytes,
        @DefaultValue("disabled") String provider,
        @DefaultValue("sandbox") String paddleEnvironment,
        String paddleApiBaseUrl,
        String paddleApiKey,
        String paddleClientToken,
        String paddleWebhookSecret,
        String paddlePriceProMonthly,
        String paddlePriceProAnnual,
        String paddlePriceSessionPass90d,
        @DefaultValue("300") long paddleWebhookMaxAgeSeconds,
        @DefaultValue("72") long pastDueGraceHours,
        @DefaultValue("90") int sessionPassDays,
        @DefaultValue("7.90") BigDecimal proMonthlyDisplayPriceEur,
        @DefaultValue("59.00") BigDecimal proAnnualDisplayPriceEur,
        @DefaultValue("19.00") BigDecimal sessionPassDisplayPriceEur,
        @DefaultValue ProAi proAi,
        @DefaultValue FreeTrialAi freeTrialAi
) {

    public static final String PROVIDER_DISABLED = "disabled";
    public static final String PROVIDER_PADDLE = "paddle";
    public static final String PROVIDER_MOCK = "mock";

    public String normalizedProvider() {
        return provider == null || provider.isBlank()
                ? PROVIDER_DISABLED
                : provider.trim().toLowerCase(Locale.ROOT);
    }

    public boolean isLivePaddle() {
        return "live".equalsIgnoreCase(paddleEnvironment == null ? "" : paddleEnvironment.trim());
    }

    public String effectivePaddleApiBaseUrl() {
        if (paddleApiBaseUrl != null && !paddleApiBaseUrl.isBlank()) {
            String trimmed = paddleApiBaseUrl.trim();
            return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
        }
        return isLivePaddle() ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
    }

    public String priceIdForTier(String planTier) {
        if (planTier == null) {
            return null;
        }
        return switch (planTier) {
            case BillingPlans.TIER_PRO_MONTHLY -> blankToNull(paddlePriceProMonthly);
            case BillingPlans.TIER_PRO_ANNUAL -> blankToNull(paddlePriceProAnnual);
            case BillingPlans.TIER_SESSION_PASS -> blankToNull(paddlePriceSessionPass90d);
            default -> null;
        };
    }

    public String tierForPriceId(String priceId) {
        if (priceId == null || priceId.isBlank()) {
            return null;
        }
        if (priceId.equals(blankToNull(paddlePriceProMonthly))) {
            return BillingPlans.TIER_PRO_MONTHLY;
        }
        if (priceId.equals(blankToNull(paddlePriceProAnnual))) {
            return BillingPlans.TIER_PRO_ANNUAL;
        }
        if (priceId.equals(blankToNull(paddlePriceSessionPass90d))) {
            return BillingPlans.TIER_SESSION_PASS;
        }
        return null;
    }

    static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    /**
     * Portafoglio AI incluso nel Pro (docs/pro.md §4.1 "proAi").
     */
    public record ProAi(
            String openrouterApiKey,
            String openaiApiKey,
            @DefaultValue("google/gemini-2.5-flash-lite") String defaultModel,
            @DefaultValue("2500000") long monthlyBudgetMicros,
            @DefaultValue("180") int monthlyTranscribeMinutes,
            @DefaultValue("2") int maxConcurrentRequestsPerUser,
            @DefaultValue("10") int reservationTtlMinutes,
            @DefaultValue("45") int transcriptionReservationTtlMinutes,
            @DefaultValue("30") int cycleDays,
            List<ProModel> models
    ) {

        public boolean textCreditsConfigured() {
            return openrouterApiKey != null && !openrouterApiKey.isBlank();
        }

        public boolean transcriptionCreditsConfigured() {
            return openaiApiKey != null && !openaiApiKey.isBlank();
        }

        public List<ProModel> effectiveModels() {
            return models == null || models.isEmpty() ? ProModel.DEFAULTS : models;
        }
    }

    /**
     * Modello della whitelist curata Pro con prezzi server-side in USD per 1M token.
     */
    public record ProModel(
            String id,
            String name,
            BigDecimal inputPerMillionUsd,
            BigDecimal outputPerMillionUsd,
            boolean vision
    ) {
        public static final List<ProModel> DEFAULTS = List.of(
                new ProModel("google/gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite",
                        new BigDecimal("0.10"), new BigDecimal("0.40"), true),
                new ProModel("google/gemini-3.1-flash-lite", "Gemini 3.1 Flash Lite",
                        new BigDecimal("0.25"), new BigDecimal("1.50"), true),
                new ProModel("anthropic/claude-haiku-5.5", "Claude Haiku 5.5",
                        new BigDecimal("0.10"), new BigDecimal("0.50"), true),
                new ProModel("openai/gpt-4o-mini", "GPT-4o mini",
                        new BigDecimal("0.15"), new BigDecimal("0.60"), true),
                new ProModel("openai/gpt-4o", "GPT-4o (avanzato)",
                        new BigDecimal("2.50"), new BigDecimal("10.00"), true)
        );

        public static final List<ProModel> TRIAL_DEFAULTS = List.of(
                new ProModel("google/gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite",
                        new BigDecimal("0.10"), new BigDecimal("0.40"), true),
                new ProModel("openai/gpt-4o-mini", "GPT-4o mini",
                        new BigDecimal("0.15"), new BigDecimal("0.60"), true)
        );
    }

    /**
     * Portafoglio AI di prova una tantum per account Free verificati (Fase 19 — F-190..F-193).
     * Spento di default (fail-closed): si attiva esplicitamente via FREE_TRIAL_AI_ENABLED=true.
     */
    public record FreeTrialAi(
            @DefaultValue("false") boolean enabled,
            String openrouterApiKey,
            @DefaultValue("google/gemini-2.5-flash-lite") String defaultModel,
            @DefaultValue("150000") long budgetMicros,
            @DefaultValue("20") int userDailyMaxActions,
            @DefaultValue("1") int maxConcurrentRequestsPerUser,
            @DefaultValue("2000000") long globalDailyBudgetMicros,
            @DefaultValue("20000000") long globalMonthlyBudgetMicros,
            @DefaultValue("10") int reservationTtlMinutes,
            @DefaultValue("365") int retentionDays,
            @DefaultValue("2000") int maxOutputTokens,
            List<ProModel> models
    ) {
        public static FreeTrialAi disabledDefaults() {
            return new FreeTrialAi(
                    false, "", "google/gemini-2.5-flash-lite", 150_000L, 20, 1,
                    2_000_000L, 20_000_000L, 10, 365, 2_000, ProModel.TRIAL_DEFAULTS
            );
        }

        public List<ProModel> effectiveModels() {
            return models == null || models.isEmpty() ? ProModel.TRIAL_DEFAULTS : models;
        }
    }
}
