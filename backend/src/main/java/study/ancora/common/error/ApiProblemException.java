package study.ancora.common.error;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;

public class ApiProblemException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final String title;
    private final Map<String, Object> properties;

    public ApiProblemException(HttpStatus status, String code, String title, String detail) {
        this(status, code, title, detail, Map.of());
    }

    /**
     * Variante con proprietà aggiuntive esposte nel Problem Details (es. periodEnd per pro-ai-budget-exceeded).
     * Le proprietà non devono mai contenere segreti né testi degli utenti (NF-12).
     */
    public ApiProblemException(
            HttpStatus status,
            String code,
            String title,
            String detail,
            Map<String, Object> properties
    ) {
        super(detail);
        this.status = status;
        this.code = code;
        this.title = title;
        this.properties = properties == null || properties.isEmpty()
                ? Map.of()
                : java.util.Collections.unmodifiableMap(new LinkedHashMap<>(properties));
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }

    public String getTitle() {
        return title;
    }

    public Map<String, Object> getProperties() {
        return properties;
    }
}
