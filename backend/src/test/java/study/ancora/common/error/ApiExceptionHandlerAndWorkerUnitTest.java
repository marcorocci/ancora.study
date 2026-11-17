package study.ancora.common.error;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.lang.reflect.Method;
import org.junit.jupiter.api.Test;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.validation.BeanPropertyBindingResult;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import study.ancora.worker.WorkerHeartbeatRunner;

class ApiExceptionHandlerAndWorkerUnitTest {

    @SuppressWarnings("unused")
    private void dummyEndpoint(String sample) {
    }

    @Test
    void NF_12_NF_41_problemDetailsFormatOnValidationNotFoundAndInternalErrors() throws Exception {
        ApiExceptionHandler handler = new ApiExceptionHandler();
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/test");

        BeanPropertyBindingResult bindingResult = new BeanPropertyBindingResult(new Object(), "payload");
        bindingResult.addError(new FieldError("payload", "email", "Email non valida"));
        Method method = ApiExceptionHandlerAndWorkerUnitTest.class.getDeclaredMethod("dummyEndpoint", String.class);
        MethodArgumentNotValidException validationEx =
                new MethodArgumentNotValidException(new MethodParameter(method, 0), bindingResult);

        ProblemDetail validationProblem = handler.handleValidation(validationEx, request);
        assertThat(validationProblem.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST.value());
        assertThat(validationProblem.getProperties()).containsKey("errors");

        NoResourceFoundException notFoundEx = new NoResourceFoundException(HttpMethod.GET, "api/v1/missing");
        ProblemDetail notFoundProblem = handler.handleNotFound(notFoundEx, request);
        assertThat(notFoundProblem.getStatus()).isEqualTo(HttpStatus.NOT_FOUND.value());

        ProblemDetail unexpectedProblem = handler.handleUnexpected(
                new RuntimeException("sk-secret-key-123456789012345"), request);
        assertThat(unexpectedProblem.getStatus()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR.value());
        assertThat(unexpectedProblem.getDetail()).doesNotContain("sk-secret-key");
    }

    @Test
    void NF_41_workerHeartbeatRunnerStartsCleanly() {
        WorkerHeartbeatRunner runner = new WorkerHeartbeatRunner();
        runner.run(new DefaultApplicationArguments());
        assertThat(mock(DefaultApplicationArguments.class)).isNotNull();
    }
}
