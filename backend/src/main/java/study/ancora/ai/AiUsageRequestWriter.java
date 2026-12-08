package study.ancora.ai;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Inserisce una riga nel registro d'uso {@code ai_requests} in una transazione {@code REQUIRES_NEW}
 * indipendente (F-47, NF-12, ADR 0010): evita che una violazione di chiave esterna (es. utente eliminato
 * durante una chiamata AI in volo dentro un metodo {@code @Transactional}) mandi in stato aborted
 * ({@code 25P02}) la transazione del chiamante.
 */
@Component
public class AiUsageRequestWriter {

    private static final Logger log = LoggerFactory.getLogger(AiUsageRequestWriter.class);

    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    public AiUsageRequestWriter(JdbcTemplate jdbcTemplate, Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void insertQuietly(
            UUID id,
            UUID userId,
            UUID documentId,
            String action,
            String provider,
            String model,
            int inputTokens,
            int outputTokens,
            Integer audioSeconds,
            String status,
            String billingSource,
            long costMicros
    ) {
        try {
            jdbcTemplate.update(
                    """
                    INSERT INTO ai_requests (
                        id, user_id, document_id, action, provider, model, input_tokens, output_tokens,
                        audio_seconds, status, billing_source, estimated_cost_micros, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    id,
                    userId,
                    documentId,
                    action,
                    provider,
                    model,
                    Math.max(0, inputTokens),
                    Math.max(0, outputTokens),
                    audioSeconds,
                    status,
                    billingSource,
                    Math.max(0L, costMicros),
                    Timestamp.from(Instant.now(clock))
            );
        } catch (DataIntegrityViolationException ex) {
            // Utente o documento rimosso durante l'operazione in volo: la prenotazione è già stata chiusa
            log.warn("Skipped ai_requests audit insert due to integrity constraint action={} source={}",
                    action, billingSource);
        }
    }
}
