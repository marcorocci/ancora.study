package study.ancora.library.pipeline;

public class DocumentValidationException extends RuntimeException {

    private final String reasonCode;

    public DocumentValidationException(String reasonCode, String message) {
        super(message);
        this.reasonCode = reasonCode;
    }

    public String getReasonCode() {
        return reasonCode;
    }
}
