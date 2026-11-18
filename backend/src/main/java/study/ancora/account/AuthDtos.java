package study.ancora.account;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;

public final class AuthDtos {

    private AuthDtos() {
    }

    public record RegisterRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank @Size(min = 10, max = 128) String password,
            Boolean ageConfirmed,
            Boolean termsAccepted,
            @Size(max = 16) String locale
    ) {
        @Override
        public String toString() {
            return "RegisterRequest[email=" + email + ", password=[REDACTED]]";
        }
    }

    public record LoginRequest(
            @NotBlank @Email @Size(max = 320) String email,
            @NotBlank @Size(min = 1, max = 128) String password
    ) {
        @Override
        public String toString() {
            return "LoginRequest[email=" + email + ", password=[REDACTED]]";
        }
    }

    public record VerifyEmailRequest(
            @NotBlank @Size(max = 256) String token
    ) {
        @Override
        public String toString() {
            return "VerifyEmailRequest[token=[REDACTED]]";
        }
    }

    public record ForgotPasswordRequest(
            @NotBlank @Email @Size(max = 320) String email
    ) {
    }

    public record ResetPasswordRequest(
            @NotBlank @Size(max = 256) String token,
            @NotBlank @Size(min = 10, max = 128) String newPassword
    ) {
        @Override
        public String toString() {
            return "ResetPasswordRequest[token=[REDACTED], newPassword=[REDACTED]]";
        }
    }

    public record CompleteGoogleRequest(
            Boolean ageConfirmed,
            Boolean termsAccepted,
            @Size(max = 16) String locale
    ) {
    }

    public record PendingGoogleResponse(
            boolean pending,
            String email,
            String displayName
    ) {
    }

    @Schema(description = "Sessione attiva dell'utente")
    public record SessionInfoResponse(
            String sessionId,
            Instant createdAt,
            Instant lastAccessedAt,
            Instant expiresAt,
            boolean current
    ) {
    }
}
