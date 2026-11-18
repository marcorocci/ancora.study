package study.ancora.worker;

import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;

@Configuration
@Profile({"worker", "dev"})
@EnableScheduling
public class WorkerSchedulingConfig {
}
