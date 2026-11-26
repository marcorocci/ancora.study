package study.ancora.common.error;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import study.ancora.common.logging.LogSanitizer;

/**
 * Gestione centralizzata degli errori secondo RFC 9457 (Problem Details).
 */
@RestControllerAdvice
public class ApiExceptionHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler(ApiProblemException.class)
    public ProblemDetail handleApiProblem(ApiProblemException ex, HttpServletRequest request) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(ex.getStatus(), ex.getMessage());
        problem.setTitle(ex.getTitle());
        problem.setType(URI.create("https://ancora.study/problems/" + ex.getCode()));
        problem.setInstance(URI.create(request.getRequestURI()));
        problem.setProperty("code", ex.getCode());
        ex.getProperties().forEach((key, value) -> {
            if (!"code".equals(key)) {
                problem.setProperty(key, value);
            }
        });
        return problem;
    }

    public ProblemDetail handleValidation(MethodArgumentNotValidException ex, HttpServletRequest request) {
        return buildValidationProblem(ex, request.getRequestURI());
    }

    public ProblemDetail handleNotFound(NoResourceFoundException ex, HttpServletRequest request) {
        return buildNotFoundProblem(request.getRequestURI());
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request
    ) {
        ProblemDetail problem = buildValidationProblem(ex, resolveRequestPath(request));
        return handleExceptionInternal(ex, problem, headers, HttpStatus.BAD_REQUEST, request);
    }

    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request
    ) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.BAD_REQUEST,
                "Il formato dei dati inviati non è valido."
        );
        problem.setTitle("Richiesta non leggibile");
        problem.setType(URI.create("https://ancora.study/problems/invalid-json"));
        problem.setInstance(URI.create(resolveRequestPath(request)));
        problem.setProperty("code", "invalid-json");
        return handleExceptionInternal(ex, problem, headers, HttpStatus.BAD_REQUEST, request);
    }

    @Override
    protected ResponseEntity<Object> handleNoResourceFoundException(
            NoResourceFoundException ex,
            HttpHeaders headers,
            HttpStatusCode status,
            WebRequest request
    ) {
        ProblemDetail problem = buildNotFoundProblem(resolveRequestPath(request));
        return handleExceptionInternal(ex, problem, headers, HttpStatus.NOT_FOUND, request);
    }

    @ExceptionHandler(Exception.class)
    public ProblemDetail handleUnexpected(Exception ex, HttpServletRequest request) {
        log.error("Unhandled error on {} {}: {}",
                request.getMethod(),
                request.getRequestURI(),
                LogSanitizer.sanitizeText(ex.getClass().getSimpleName()));

        ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.INTERNAL_SERVER_ERROR,
                "Si è verificato un errore interno. Riprova tra qualche istante."
        );
        problem.setTitle("Errore interno");
        problem.setType(URI.create("https://ancora.study/problems/internal-error"));
        problem.setInstance(URI.create(request.getRequestURI()));
        problem.setProperty("code", "internal-error");
        return problem;
    }

    private static ProblemDetail buildValidationProblem(MethodArgumentNotValidException ex, String path) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.BAD_REQUEST,
                "Uno o più campi della richiesta non sono validi."
        );
        problem.setTitle("Richiesta non valida");
        problem.setType(URI.create("https://ancora.study/problems/validation-error"));
        problem.setInstance(URI.create(path));
        problem.setProperty("code", "validation-error");

        Map<String, String> errors = new LinkedHashMap<>();
        for (FieldError fieldError : ex.getBindingResult().getFieldErrors()) {
            errors.put(fieldError.getField(), fieldError.getDefaultMessage());
        }
        problem.setProperty("errors", errors);
        return problem;
    }

    private static ProblemDetail buildNotFoundProblem(String path) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.NOT_FOUND,
                "La risorsa richiesta non esiste."
        );
        problem.setTitle("Risorsa non trovata");
        problem.setType(URI.create("https://ancora.study/problems/not-found"));
        problem.setInstance(URI.create(path));
        problem.setProperty("code", "not-found");
        return problem;
    }

    private static String resolveRequestPath(WebRequest request) {
        if (request instanceof ServletWebRequest swr) {
            return swr.getRequest().getRequestURI();
        }
        return "/";
    }
}
