package study.ancora.media;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * All'avvio di {@code backend-api} ripulisce in modo idempotente eventuali trascrizioni già salvate
 * da sottotitoli YouTube/WebVTT roll-up con righe ripetute (F-71, F-73, F-183).
 */
@Component
@Profile("api")
public class TranscriptRollUpStartupRepair {

    private static final Logger log = LoggerFactory.getLogger(TranscriptRollUpStartupRepair.class);

    private final MediaTranscriptService mediaTranscriptService;

    public TranscriptRollUpStartupRepair(MediaTranscriptService mediaTranscriptService) {
        this.mediaTranscriptService = mediaTranscriptService;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void onApplicationReady() {
        try {
            int repaired = mediaTranscriptService.repairExistingRollUpTranscripts();
            if (repaired > 0) {
                log.info("Startup roll-up transcript repair completed count={}", repaired);
            }
        } catch (Exception ex) {
            log.warn("Startup roll-up transcript repair skipped: {}", ex.getClass().getSimpleName());
        }
    }
}
