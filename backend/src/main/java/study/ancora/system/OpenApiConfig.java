package study.ancora.system;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class OpenApiConfig {

    @Bean
    public OpenAPI ancoraOpenApi(AppProperties appProperties) {
        return new OpenAPI()
                .info(new Info()
                        .title("Ancora API")
                        .version(appProperties.version())
                        .description("API REST v1 per Ancora — studio su libri, documenti e video."));
    }
}
