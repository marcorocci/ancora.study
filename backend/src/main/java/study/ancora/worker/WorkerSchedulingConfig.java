package study.ancora.worker;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

/**
 * Configura lo scheduler del worker con 4 thread dedicati (upload rapidi, job pesanti OCR/video 480p,
 * promemoria e pulizia oraria sandbox ospite) senza starvation (ADR 0004, ADR 0016, NF-45).
 */
@Configuration
@Profile({"worker", "dev"})
@EnableScheduling
public class WorkerSchedulingConfig {

    @Bean
    public TaskScheduler taskScheduler() {
        ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
        scheduler.setPoolSize(4);
        scheduler.setThreadNamePrefix("ancora-worker-");
        scheduler.setWaitForTasksToCompleteOnShutdown(true);
        scheduler.setAwaitTerminationSeconds(15);
        return scheduler;
    }
}
