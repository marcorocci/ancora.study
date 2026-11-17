package study.ancora.worker;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Punto di ingresso del profilo worker (elaborazione coda Postgres dalla Fase 2).
 */
@Component
@Profile("worker")
public class WorkerHeartbeatRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(WorkerHeartbeatRunner.class);

    @Override
    public void run(ApplicationArguments args) {
        log.info("Ancora worker profile initialized and ready.");
    }
}
