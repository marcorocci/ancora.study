package study.ancora.ai;

/**
 * Segnale interno lanciato quando il client chiude lo stream SSE o preme il tasto Stop (F-44).
 */
public class AiStreamCancelledException extends RuntimeException {

    public AiStreamCancelledException() {
        super("AI stream cancelled by client");
    }
}
