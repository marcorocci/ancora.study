package study.ancora.billing;

import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Costanti condivise per tier, stati e modalità di addebito AI del Piano Pro.
 */
public final class BillingPlans {

    public static final String PLAN_FREE = "free";
    public static final String PLAN_PRO = "pro";

    public static final String TIER_FREE = "free";
    public static final String TIER_PRO_MONTHLY = "pro_monthly";
    public static final String TIER_PRO_ANNUAL = "pro_annual";
    public static final String TIER_SESSION_PASS = "session_pass_90d";
    public static final String TIER_ADMIN_COMP = "admin_comp";

    /** Tier acquistabili dal checkout (admin_comp è solo un grant manuale). */
    public static final Set<String> PURCHASABLE_TIERS = Set.of(TIER_PRO_MONTHLY, TIER_PRO_ANNUAL, TIER_SESSION_PASS);

    /** Precedenza deterministica: admin_comp > pro_annual > pro_monthly > session_pass_90d. */
    public static final List<String> TIER_PRECEDENCE =
            List.of(TIER_ADMIN_COMP, TIER_PRO_ANNUAL, TIER_PRO_MONTHLY, TIER_SESSION_PASS);

    public static final String STATUS_ACTIVE = "active";
    public static final String STATUS_TRIALING = "trialing";
    public static final String STATUS_PAST_DUE = "past_due";
    public static final String STATUS_PAUSED = "paused";
    public static final String STATUS_CANCELED = "canceled";
    public static final String STATUS_EXPIRED = "expired";
    public static final String STATUS_REFUNDED = "refunded";

    public static final String AI_MODE_AUTO = "auto";
    public static final String AI_MODE_PRO_INCLUDED = "pro_included";
    public static final String AI_MODE_BYOK = "byok";
    public static final Set<String> AI_MODES = Set.of(AI_MODE_AUTO, AI_MODE_PRO_INCLUDED, AI_MODE_BYOK);

    public static final String BILLING_SOURCE_BYOK = "byok";
    public static final String BILLING_SOURCE_PRO = "pro_included";
    public static final String BILLING_SOURCE_TRIAL = "free_trial";

    /** Pseudo-provider con cui il frontend chiede esplicitamente i crediti AI inclusi nel Pro o di prova. */
    public static final String PRO_PROVIDER_ID = "pro";
    public static final String TRIAL_PROVIDER_ID = "trial";

    private BillingPlans() {
    }

    public static int precedenceRank(String tier) {
        int idx = TIER_PRECEDENCE.indexOf(tier);
        return idx < 0 ? Integer.MAX_VALUE : idx;
    }

    public static String normalizeAiMode(String raw) {
        if (raw == null || raw.isBlank()) {
            return AI_MODE_AUTO;
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        return AI_MODES.contains(norm) ? norm : AI_MODE_AUTO;
    }
}
