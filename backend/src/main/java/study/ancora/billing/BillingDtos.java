package study.ancora.billing;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Contratti REST del Piano Pro (docs/pro.md §4.2): stato piano, offerte, checkout, portale cliente,
 * checkout simulato locale ed export GDPR. Nessun dato di carta transita mai dal backend Ancora.
 */
public final class BillingDtos {

    private BillingDtos() {
    }

    public record PlanOfferDto(
            String planTier,
            BigDecimal displayPriceEur,
            String billingInterval,
            boolean renewsAutomatically,
            int durationDays,
            boolean available
    ) {
    }

    public record ProAiBudgetDto(
            boolean active,
            boolean textCreditsConfigured,
            boolean transcriptionCreditsConfigured,
            long budgetMicros,
            long spentMicros,
            long reservedMicros,
            long remainingMicros,
            int usedPercent,
            int transcribeMinutesLimit,
            int transcribeMinutesUsed,
            int transcribeMinutesRemaining,
            Instant periodStart,
            Instant periodEnd,
            boolean exhausted
    ) {
        public static ProAiBudgetDto inactive(boolean textConfigured, boolean transcriptionConfigured) {
            return new ProAiBudgetDto(false, textConfigured, transcriptionConfigured,
                    0L, 0L, 0L, 0L, 0, 0, 0, 0, null, null, false);
        }
    }

    /**
     * Stato del portafoglio AI di prova una tantum per account Free verificati (Fase 19 — F-190..F-193).
     * Per status = "already_claimed" tutti i contatori sono sempre azzerati (zero leak cross-account).
     */
    public record TrialAiBudgetDto(
            boolean enabled,
            String status,
            long budgetMicros,
            long spentMicros,
            long reservedMicros,
            long remainingMicros,
            int usedPercent,
            int actionsUsed,
            int dailyActionsLimit,
            int dailyActionsUsed,
            boolean exhausted
    ) {
        public static TrialAiBudgetDto ofStatus(boolean enabled, String status, int dailyLimit, boolean exhausted) {
            return new TrialAiBudgetDto(enabled, status, 0L, 0L, 0L, 0L, exhausted ? 100 : 0, 0, dailyLimit, 0, exhausted);
        }
    }

    public record BillingStatusResponse(
            boolean effectivePro,
            String plan,
            String planTier,
            Instant planExpiresAt,
            String subscriptionStatus,
            boolean cancelAtPeriodEnd,
            Instant currentPeriodStart,
            Instant currentPeriodEnd,
            boolean renewsAutomatically,
            String billingProvider,
            boolean checkoutEnabled,
            String paddleEnvironment,
            String paddleClientToken,
            boolean canOpenPortal,
            List<PlanOfferDto> plans,
            ProAiBudgetDto aiBudget,
            long storageDocsQuotaBytes,
            long storageVideoQuotaBytes,
            TrialAiBudgetDto trialBudget
    ) {
    }

    /** Solo valori pubblici: il token client Paddle è progettato per stare nel browser. */
    public record PublicBillingConfigResponse(
            String billingProvider,
            boolean checkoutEnabled,
            String paddleEnvironment,
            String paddleClientToken
    ) {
    }

    public record CreateCheckoutRequest(
            @NotBlank @Size(max = 24) String planTier
    ) {
    }

    public record CheckoutSessionResponse(
            String provider,
            String mode,
            String transactionId,
            String checkoutUrl,
            String paddleEnvironment,
            String paddleClientToken,
            String planTier
    ) {
    }

    public record PortalSessionResponse(
            String portalUrl
    ) {
    }

    public record MockCompleteCheckoutRequest(
            @NotBlank @Size(max = 128) String transactionId,
            @NotBlank @Size(max = 24) String planTier,
            @NotBlank @Size(max = 16) String outcome
    ) {
    }

    public record BillingSubscriptionExportItem(
            String provider,
            String planTier,
            String status,
            boolean cancelAtPeriodEnd,
            Instant currentPeriodStart,
            Instant currentPeriodEnd,
            Instant canceledAt,
            Instant createdAt
    ) {
    }

    public record BillingExportDto(
            String plan,
            String planTier,
            Instant planExpiresAt,
            List<BillingSubscriptionExportItem> subscriptions,
            ProAiBudgetDto currentAiCycle,
            TrialAiBudgetDto trialAiBudget,
            String note
    ) {
    }

    /** Esito di un ricalcolo del piano: usato per email transazionali e protezione inattività. */
    public record PlanTransition(
            UUID userId,
            String previousPlan,
            String newPlan,
            String previousTier,
            String newTier,
            Instant planExpiresAt
    ) {
        public boolean upgraded() {
            return BillingPlans.PLAN_FREE.equals(previousPlan) && BillingPlans.PLAN_PRO.equals(newPlan);
        }

        public boolean downgraded() {
            return BillingPlans.PLAN_PRO.equals(previousPlan) && BillingPlans.PLAN_FREE.equals(newPlan);
        }
    }

    /** Prenotazione atomica pre-volo sul portafoglio AI Pro. */
    public record ReservationHandle(
            UUID reservationId,
            UUID cycleId,
            long reservedMicros
    ) {
    }
}
