package study.ancora.mail;

import jakarta.mail.internet.MimeMessage;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import study.ancora.system.AppProperties;

/**
 * Invio delle email transazionali tramite Mailgun regione UE (API REST) in produzione/staging
 * e tramite Mailpit SMTP nello sviluppo locale (NF-12: nessun token nei log).
 */
@Service
public class EmailService {

    private static final Logger log = LoggerFactory.getLogger(EmailService.class);

    private final MailProperties mailProperties;
    private final AppProperties appProperties;
    private final RestClient restClient;
    private final ObjectProvider<JavaMailSender> mailSenderProvider;

    public EmailService(
            MailProperties mailProperties,
            AppProperties appProperties,
            RestClient.Builder restClientBuilder,
            ObjectProvider<JavaMailSender> mailSenderProvider
    ) {
        this.mailProperties = mailProperties;
        this.appProperties = appProperties;
        this.restClient = restClientBuilder.build();
        this.mailSenderProvider = mailSenderProvider;
    }

    public void sendVerificationEmail(String recipientEmail, String locale, String rawToken) {
        String url = trimTrailingSlash(appProperties.publicUrl()) + "/verify-email?token=" + rawToken;
        send(recipientEmail, EmailTemplates.verificationEmail(locale, url), "verify_email");
    }

    public void sendPasswordResetEmail(String recipientEmail, String locale, String rawToken) {
        String url = trimTrailingSlash(appProperties.publicUrl()) + "/reset-password?token=" + rawToken;
        send(recipientEmail, EmailTemplates.passwordResetEmail(locale, url), "password_reset");
    }

    public void sendInactivityWarningEmail(String recipientEmail, String locale) {
        String url = trimTrailingSlash(appProperties.publicUrl()) + "/login";
        send(recipientEmail, EmailTemplates.inactivityWarningEmail(locale, url), "inactivity_warning");
    }

    public void sendStudyReminderEmail(
            String recipientEmail,
            String locale,
            long dueCount,
            String unsubscribeToken
    ) {
        String base = trimTrailingSlash(appProperties.publicUrl());
        String studyUrl = base + "/study";
        String unsubscribeUrl = base + "/unsubscribe-reminders?token=" + unsubscribeToken;
        send(
                recipientEmail,
                EmailTemplates.studyReminderEmail(locale, dueCount, studyUrl, unsubscribeUrl),
                "study_reminder"
        );
    }

    public void sendAdminFeedbackAlert(
            String adminEmail,
            String category,
            String reporterEmail,
            String page,
            String platform,
            boolean hasScreenshot,
            String body
    ) {
        if (adminEmail == null || adminEmail.isBlank()) {
            return;
        }
        String adminUrl = trimTrailingSlash(appProperties.publicUrl()) + "/admin";
        send(
                adminEmail.trim(),
                EmailTemplates.adminFeedbackAlertEmail(
                        category,
                        reporterEmail,
                        page,
                        platform,
                        hasScreenshot,
                        body,
                        adminUrl
                ),
                "admin_feedback_alert"
        );
    }

    public void sendTakedownNoticeEmail(String recipientEmail, String locale, String reason) {
        String appUrl = trimTrailingSlash(appProperties.publicUrl()) + "/library";
        send(
                recipientEmail,
                EmailTemplates.takedownNoticeEmail(locale, reason, appUrl),
                "takedown_notice"
        );
    }

    public void sendTakedownDecisionEmail(
            String recipientEmail,
            String locale,
            boolean removed,
            String decisionNote
    ) {
        String appUrl = trimTrailingSlash(appProperties.publicUrl()) + "/library";
        send(
                recipientEmail,
                EmailTemplates.takedownDecisionEmail(locale, removed, decisionNote, appUrl),
                "takedown_decision"
        );
    }

    public void sendProActivatedEmail(String recipientEmail, String locale, boolean sessionPass, String expiresLabel) {
        String base = trimTrailingSlash(appProperties.publicUrl());
        String libraryUrl = base + "/library";
        String profileUrl = base + "/profile";
        send(
                recipientEmail,
                EmailTemplates.proActivatedEmail(locale, sessionPass, expiresLabel, libraryUrl, profileUrl),
                sessionPass ? "session_pass_activated" : "pro_activated"
        );
    }

    public void sendPaymentPastDueEmail(String recipientEmail, String locale) {
        String profileUrl = trimTrailingSlash(appProperties.publicUrl()) + "/profile";
        send(recipientEmail, EmailTemplates.paymentPastDueEmail(locale, profileUrl), "billing_past_due");
    }

    public void sendBackToFreeEmail(String recipientEmail, String locale) {
        String profileUrl = trimTrailingSlash(appProperties.publicUrl()) + "/profile";
        send(recipientEmail, EmailTemplates.backToFreeEmail(locale, profileUrl), "billing_back_to_free");
    }

    public void sendAdminBillingAlert(String adminEmail, String summary) {
        if (adminEmail == null || adminEmail.isBlank()) {
            return;
        }
        String adminUrl = trimTrailingSlash(appProperties.publicUrl()) + "/admin";
        send(adminEmail.trim(), EmailTemplates.adminBillingAlertEmail(summary, adminUrl), "admin_billing_alert");
    }

    private void send(String recipientEmail, EmailTemplates.RenderedEmail email, String kind) {
        String provider = mailProperties.provider().trim().toLowerCase(Locale.ROOT);
        switch (provider) {
            case "mailgun" -> sendViaMailgun(recipientEmail, email, kind);
            case "smtp" -> sendViaSmtp(recipientEmail, email, kind);
            case "noop" -> log.info("Email delivery skipped (noop provider) for kind={}", kind);
            default -> throw new IllegalStateException("Provider email non supportato: " + provider);
        }
    }

    private void sendViaMailgun(String recipientEmail, EmailTemplates.RenderedEmail email, String kind) {
        String apiKey = mailProperties.mailgunApiKey();
        if (apiKey == null || apiKey.isBlank()) {
            log.warn("MAILGUN_API_KEY non impostata: impossibile inviare email kind={}", kind);
            return;
        }

        String endpoint = trimTrailingSlash(mailProperties.mailgunBaseUrl())
                + "/v3/" + mailProperties.mailgunDomain() + "/messages";

        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("from", mailProperties.from());
        form.add("to", recipientEmail);
        form.add("subject", email.subject());
        form.add("text", email.textBody());
        form.add("html", email.htmlBody());

        restClient.post()
                .uri(endpoint)
                .headers(headers -> headers.setBasicAuth("api", apiKey, StandardCharsets.UTF_8))
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body(form)
                .retrieve()
                .toBodilessEntity();

        log.info("Dispatched transactional email via Mailgun EU kind={}", kind);
    }

    private void sendViaSmtp(String recipientEmail, EmailTemplates.RenderedEmail email, String kind) {
        JavaMailSender sender = mailSenderProvider.getIfAvailable();
        if (sender == null) {
            log.warn("JavaMailSender non disponibile per kind={}", kind);
            return;
        }
        try {
            MimeMessage message = sender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, true, StandardCharsets.UTF_8.name());
            helper.setFrom(mailProperties.from());
            helper.setTo(recipientEmail);
            helper.setSubject(email.subject());
            helper.setText(email.textBody(), email.htmlBody());
            sender.send(message);
            log.info("Dispatched transactional email via SMTP kind={}", kind);
        } catch (Exception ex) {
            log.warn("SMTP delivery failed for kind={}: {}", kind, ex.getClass().getSimpleName());
        }
    }

    private static String trimTrailingSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
