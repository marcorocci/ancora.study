package study.ancora.common.ratelimit;

import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;

/**
 * Rate limiter basato su Bucket4j per login, registrazione, recupero password e caricamento (NF-07).
 */
@Service
public class RateLimitService {

    private static final int MAX_TRACKED_BUCKETS = 10_000;

    private final RateLimitProperties properties;
    private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();

    public RateLimitService(RateLimitProperties properties) {
        this.properties = properties;
    }

    public RateLimitDecision checkLogin(String clientKey) {
        return consume("login:" + clientKey, properties.loginCapacity(), properties.loginWindow());
    }

    public RateLimitDecision checkRegister(String clientKey) {
        return consume("register:" + clientKey, properties.registerCapacity(), properties.registerWindow());
    }

    public RateLimitDecision checkForgotPassword(String clientKey) {
        return consume("forgot:" + clientKey, properties.forgotCapacity(), properties.forgotWindow());
    }

    public RateLimitDecision checkUpload(String clientKey) {
        return consume("upload:" + clientKey, properties.uploadCapacity(), properties.uploadWindow());
    }

    public RateLimitDecision checkAi(String clientKey) {
        return consume("ai:" + clientKey, properties.aiCapacity(), properties.aiWindow());
    }

    public RateLimitDecision checkBilling(String clientKey) {
        return consume("billing:" + clientKey, properties.billingCapacity(), properties.billingWindow());
    }

    public RateLimitDecision checkWebhook(String clientKey) {
        return consume("webhook:" + clientKey, properties.webhookCapacity(), properties.webhookWindow());
    }

    public RateLimitDecision checkGuest(String clientKey) {
        return consume("guest:" + clientKey, properties.guestCapacity(), properties.guestWindow());
    }

    public void resetAll() {
        buckets.clear();
    }

    private RateLimitDecision consume(String key, int capacity, Duration window) {
        if (buckets.size() > MAX_TRACKED_BUCKETS) {
            buckets.clear();
        }
        Bucket bucket = buckets.computeIfAbsent(key, ignored -> {
            Bandwidth limit = Bandwidth.builder()
                    .capacity(capacity)
                    .refillGreedy(capacity, window)
                    .build();
            return Bucket.builder().addLimit(limit).build();
        });
        ConsumptionProbe probe = bucket.tryConsumeAndReturnRemaining(1);
        if (probe.isConsumed()) {
            return new RateLimitDecision(true, 0L);
        }
        long retryAfterSeconds = Math.max(1L, Duration.ofNanos(probe.getNanosToWaitForRefill()).toSeconds() + 1L);
        return new RateLimitDecision(false, retryAfterSeconds);
    }

    public record RateLimitDecision(boolean allowed, long retryAfterSeconds) {
    }
}
