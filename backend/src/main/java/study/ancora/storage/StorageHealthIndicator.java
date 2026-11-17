package study.ancora.storage;

import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.HealthIndicator;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;

/**
 * Health check Actuator per il bucket S3/Garage quando abilitato (NF-41).
 */
@Component("storage")
@ConditionalOnProperty(prefix = "ancora.storage", name = "health-enabled", havingValue = "true")
public class StorageHealthIndicator implements HealthIndicator {

    private final S3Client s3Client;
    private final StorageProperties properties;

    public StorageHealthIndicator(S3Client s3Client, StorageProperties properties) {
        this.s3Client = s3Client;
        this.properties = properties;
    }

    @Override
    public Health health() {
        try {
            s3Client.headBucket(HeadBucketRequest.builder().bucket(properties.bucket()).build());
            return Health.up()
                    .withDetail("bucket", properties.bucket())
                    .build();
        } catch (Exception ex) {
            return Health.down()
                    .withDetail("bucket", properties.bucket())
                    .withDetail("reason", ex.getClass().getSimpleName())
                    .build();
        }
    }
}
