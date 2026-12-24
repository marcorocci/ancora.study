package study.ancora.billing;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import study.ancora.system.AppProperties;

/**
 * Selezione del Merchant of Record con guardrail fail-closed (docs/pro.md §1.6, NF-04, NF-12):
 * l'avvio fallisce se BILLING_PROVIDER=mock con APP_ENV=production o se il provider è sconosciuto.
 */
@Configuration
public class BillingConfig {

    private static final Logger log = LoggerFactory.getLogger(BillingConfig.class);

    @Bean
    public BillingProvider billingProvider(
            BillingProperties properties,
            AppProperties appProperties,
            ObjectMapper objectMapper
    ) {
        return createProvider(properties, appProperties, objectMapper);
    }

    static BillingProvider createProvider(
            BillingProperties properties,
            AppProperties appProperties,
            ObjectMapper objectMapper
    ) {
        String provider = properties.normalizedProvider();
        String env = appProperties.environment() == null
                ? ""
                : appProperties.environment().trim().toLowerCase(Locale.ROOT);
        return switch (provider) {
            case BillingProperties.PROVIDER_MOCK -> {
                if ("production".equals(env) || "prod".equals(env)) {
                    throw new IllegalStateException(
                            "BILLING_PROVIDER=mock non è consentito con APP_ENV=production: configura Paddle o usa disabled.");
                }
                log.warn("Billing provider MOCK attivo (solo sviluppo/E2E, nessun addebito reale)");
                yield new MockBillingProvider(properties, appProperties.publicUrl());
            }
            case BillingProperties.PROVIDER_PADDLE -> {
                log.info("Billing provider Paddle attivo environment={}", properties.isLivePaddle() ? "live" : "sandbox");
                warnIfDuplicatePaddlePrices(properties);
                yield new PaddleBillingProvider(properties, appProperties.publicUrl(), objectMapper);
            }
            case BillingProperties.PROVIDER_DISABLED -> new DisabledBillingProvider();
            default -> throw new IllegalStateException(
                    "BILLING_PROVIDER non valido: usa disabled, paddle oppure mock.");
        };
    }

    private static void warnIfDuplicatePaddlePrices(BillingProperties properties) {
        List<String> configured = Stream.of(
                        BillingProperties.blankToNull(properties.paddlePriceProMonthly()),
                        BillingProperties.blankToNull(properties.paddlePriceProAnnual()),
                        BillingProperties.blankToNull(properties.paddlePriceSessionPass90d())
                )
                .filter(Objects::nonNull)
                .toList();
        Set<String> distinct = new HashSet<>(configured);
        if (distinct.size() < configured.size()) {
            log.warn("Configurazione Paddle anomala: almeno due variabili PADDLE_PRICE_* condividono lo stesso ID; "
                    + "usa tre Price ID pri_... distinti per Mensile, Annuale e Pass Sessione");
        }
    }
}
