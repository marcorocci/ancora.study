package study.ancora.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.Status;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.HeadBucketResponse;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

class StorageHealthAndConfigTest {

    private static final StorageProperties PROPS = new StorageProperties(
            "http://localhost:3900",
            "https://files.ancora.study",
            "garage",
            "ancora-files",
            "test-access",
            "test-secret",
            true,
            true
    );

    @Test
    void NF_41_storageHealthReportsUpWhenBucketExistsAndDownOnException() {
        S3Client s3Client = mock(S3Client.class);
        when(s3Client.headBucket(any(HeadBucketRequest.class)))
                .thenReturn(HeadBucketResponse.builder().build());

        StorageHealthIndicator indicator = new StorageHealthIndicator(s3Client, PROPS);
        Health up = indicator.health();
        assertThat(up.getStatus()).isEqualTo(Status.UP);
        assertThat(up.getDetails()).containsEntry("bucket", "ancora-files");

        when(s3Client.headBucket(any(HeadBucketRequest.class)))
                .thenThrow(new IllegalStateException("Connection refused"));
        Health down = indicator.health();
        assertThat(down.getStatus()).isEqualTo(Status.DOWN);
        assertThat(down.getDetails()).containsEntry("reason", "IllegalStateException");
    }

    @Test
    void NF_41_storageConfigBuildsS3ClientAndPresignerCleanly() {
        StorageConfig config = new StorageConfig();
        try (S3Client client = config.s3Client(PROPS);
             S3Presigner presigner = config.s3Presigner(PROPS)) {
            assertThat(client).isNotNull();
            assertThat(presigner).isNotNull();
        }
    }
}
