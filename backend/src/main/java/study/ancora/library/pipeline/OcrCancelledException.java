package study.ancora.library.pipeline;

/**
 * Eccezione interna lanciata quando un lavoro OCR viene annullato dall'utente
 * (o il documento viene eliminato) prima o durante l'esecuzione nel worker (F-121, F-122, ADR 0017).
 * Catturata da {@link DocumentJobWorker} per marcare il job {@code cancelled} senza ritentarlo.
 */
public class OcrCancelledException extends RuntimeException {

    public OcrCancelledException(String message) {
        super(message);
    }
}
