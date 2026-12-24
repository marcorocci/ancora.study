package study.ancora.common.crypto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import study.ancora.account.TokenHasher;
import study.ancora.mail.EmailTemplates;

class EncryptionAndTemplatesUnitTest {

    private static final String VALID_MASTER_KEY =
            Base64.getEncoder().encodeToString("0123456789abcdef0123456789abcdef".getBytes());

    @Test
    void NF_04_NF_14_aes256GcmEncryptsWithUniqueNonceAndDetectsTampering() {
        EncryptionService service = new EncryptionService(new SecurityProperties(VALID_MASTER_KEY, true));

        EncryptionService.EncryptedPayload first = service.encrypt("sk-or-v1-secret-token");
        EncryptionService.EncryptedPayload second = service.encrypt("sk-or-v1-secret-token");

        assertThat(first.nonce()).hasSize(12);
        assertThat(first.nonce()).isNotEqualTo(second.nonce());
        assertThat(first.ciphertext()).isNotEqualTo(second.ciphertext());
        assertThat(service.decrypt(first.ciphertext(), first.nonce())).isEqualTo("sk-or-v1-secret-token");

        byte[] tampered = first.ciphertext().clone();
        tampered[0] ^= 0x55;
        assertThatThrownBy(() -> service.decrypt(tampered, first.nonce()))
                .isInstanceOf(IllegalStateException.class);

        assertThatThrownBy(() -> new EncryptionService(new SecurityProperties("", true)))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new EncryptionService(new SecurityProperties("c2hvcnQ=", true)))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void NF_02_argon2idProducesSaltedHashAndTokenHasherProducesSha256() {
        Argon2PasswordEncoder encoder = Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();
        String hash = encoder.encode("PasswordSicura2026!");

        assertThat(hash).startsWith("$argon2id$").doesNotContain("PasswordSicura2026!");
        assertThat(encoder.matches("PasswordSicura2026!", hash)).isTrue();
        assertThat(encoder.matches("PasswordErrata2026!", hash)).isFalse();

        TokenHasher tokenHasher = new TokenHasher();
        String raw = tokenHasher.generateRawToken();
        assertThat(raw).hasSizeGreaterThanOrEqualTo(40);
        assertThat(tokenHasher.sha256Hex(raw)).hasSize(64).isNotEqualTo(raw);
    }

    @Test
    void F_01_F_03_F_08_NF_32_emailTemplatesRenderBothItalianAndEnglish() {
        var verifyIt = EmailTemplates.verificationEmail("it", "https://ancora.study/verify-email?token=abc");
        var verifyEn = EmailTemplates.verificationEmail("en", "https://ancora.study/verify-email?token=abc");
        assertThat(verifyIt.subject()).contains("Conferma");
        assertThat(verifyEn.subject()).contains("Confirm");
        assertThat(verifyIt.htmlBody()).contains("verify-email?token=abc");

        var resetIt = EmailTemplates.passwordResetEmail("it", "https://ancora.study/reset-password?token=xyz");
        var resetEn = EmailTemplates.passwordResetEmail("en-US", "https://ancora.study/reset-password?token=xyz");
        assertThat(resetIt.textBody()).contains("1 ora");
        assertThat(resetEn.textBody()).contains("1 hour");

        var warnIt = EmailTemplates.inactivityWarningEmail("it", "https://ancora.study/login");
        var warnEn = EmailTemplates.inactivityWarningEmail("en", "https://ancora.study/login");
        assertThat(warnIt.textBody()).contains("12 mesi").contains("30 giorni");
        assertThat(warnEn.textBody()).contains("12 months").contains("30 days");

        var fbAlert = EmailTemplates.adminFeedbackAlertEmail(
                "blocking", "beta@ancora.study", "/read/1", "iOS", true, "Selezione PDF", "https://ancora.study/admin");
        assertThat(fbAlert.subject()).contains("blocking");
        assertThat(fbAlert.textBody()).contains("Screenshot: sì");

        var tdNoticeIt = EmailTemplates.takedownNoticeEmail("it", "Segnalazione diritti", "https://ancora.study/library");
        var tdNoticeEn = EmailTemplates.takedownNoticeEmail("en", "Copyright claim", "https://ancora.study/library");
        assertThat(tdNoticeIt.textBody()).contains("7 giorni");
        assertThat(tdNoticeEn.textBody()).contains("7 days");

        var tdDecIt = EmailTemplates.takedownDecisionEmail("it", true, "Confermato", "https://ancora.study/library");
        var tdDecEn = EmailTemplates.takedownDecisionEmail("en", false, "Respinto", "https://ancora.study/library");
        assertThat(tdDecIt.subject()).contains("rimosso");
        assertThat(tdDecEn.subject()).contains("restored");

        var proIt = EmailTemplates.proActivatedEmail(
                "it", false, null, "https://app.ancora.study/library", "https://app.ancora.study/profile");
        var passIt = EmailTemplates.proActivatedEmail(
                "it", true, "23/03/2027", "https://app.ancora.study/library", "https://app.ancora.study/profile");
        var passEn = EmailTemplates.proActivatedEmail(
                "en", true, "23/03/2027", "https://app.ancora.study/library", "https://app.ancora.study/profile");
        assertThat(proIt.subject()).isEqualTo("Benvenuto in Ancora Pro");
        assertThat(proIt.htmlBody())
                .contains("https://app.ancora.study/library")
                .contains("https://app.ancora.study/profile")
                .contains("30 GB")
                .contains("info@ancora.study")
                .doesNotContain("<img");
        assertThat(passIt.textBody()).contains("23/03/2027").contains("Nessun rinnovo automatico");
        assertThat(passEn.htmlBody()).contains("23/03/2027").contains("No automatic renewal").contains("Open your Library");
    }
}
