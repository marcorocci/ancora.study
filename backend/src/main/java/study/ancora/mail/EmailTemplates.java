package study.ancora.mail;

import java.util.Locale;
import org.springframework.web.util.HtmlUtils;

/**
 * Template transazionali in italiano e inglese (F-01, F-03, F-08, NF-32).
 */
public final class EmailTemplates {

    private EmailTemplates() {
    }

    public record RenderedEmail(String subject, String textBody, String htmlBody) {
    }

    public static RenderedEmail verificationEmail(String locale, String verifyUrl) {
        boolean en = isEnglish(locale);
        String safeUrl = HtmlUtils.htmlEscape(verifyUrl);
        if (en) {
            String subject = "Confirm your email on Ancora";
            String text = """
                    Welcome to Ancora!

                    Confirm your email address to start uploading your books, documents, and videos:
                    %s

                    If you did not create an account on Ancora, you can ignore this message.
                    """.formatted(verifyUrl);
            String html = wrapHtml(
                    "Confirm your email",
                    "Confirm your email address to start uploading your books, documents, and videos.",
                    "Confirm email",
                    safeUrl,
                    "If you did not create an account on Ancora, you can safely ignore this message."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = "Conferma la tua email su Ancora";
        String text = """
                Ti diamo il benvenuto su Ancora!

                Conferma il tuo indirizzo email per iniziare a caricare libri, documenti e video:
                %s

                Se non hai creato tu un account su Ancora, puoi ignorare questo messaggio.
                """.formatted(verifyUrl);
        String html = wrapHtml(
                "Conferma la tua email",
                "Conferma il tuo indirizzo email per iniziare a caricare i tuoi libri, documenti e video.",
                "Conferma email",
                safeUrl,
                "Se non hai creato tu un account su Ancora, puoi ignorare questo messaggio."
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail passwordResetEmail(String locale, String resetUrl) {
        boolean en = isEnglish(locale);
        String safeUrl = HtmlUtils.htmlEscape(resetUrl);
        if (en) {
            String subject = "Reset your Ancora password";
            String text = """
                    You requested a password reset on Ancora.

                    Use this single-use link within 1 hour to choose a new password:
                    %s

                    If you did not ask for a reset, ignore this email: your password has not changed.
                    """.formatted(resetUrl);
            String html = wrapHtml(
                    "Reset your password",
                    "Use the button below within 1 hour to choose a new password. The link works only once.",
                    "Choose new password",
                    safeUrl,
                    "If you did not ask for a reset, ignore this email: your password has not changed."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = "Reimposta la password di Ancora";
        String text = """
                Hai chiesto di reimpostare la password su Ancora.

                Usa questo link (valido per 1 ora e utilizzabile una sola volta) per scegliere una nuova password:
                %s

                Se non l'hai chiesto tu, ignora questa email: la tua password non è cambiata.
                """.formatted(resetUrl);
        String html = wrapHtml(
                "Reimposta la password",
                "Usa il pulsante qui sotto entro 1 ora per scegliere una nuova password. Il link funziona una sola volta.",
                "Scegli nuova password",
                safeUrl,
                "Se non l'hai chiesto tu, ignora questa email: la tua password non è cambiata."
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail inactivityWarningEmail(String locale, String appUrl) {
        boolean en = isEnglish(locale);
        String safeUrl = HtmlUtils.htmlEscape(appUrl);
        if (en) {
            String subject = "Your Ancora account has been inactive for 12 months";
            String text = """
                    Hello,

                    You have not signed in to Ancora for 12 months.
                    On the Free plan, uploaded files are deleted after 13 months of inactivity (in 30 days).

                    Sign in once to keep all your files, or export your notes and flashcards from your Profile:
                    %s
                    """.formatted(appUrl);
            String html = wrapHtml(
                    "Keep your files on Ancora",
                    "You have not signed in for 12 months. In 30 days your uploaded files on the Free plan will be removed unless you sign in. You can also export all your notes and flashcards at any time.",
                    "Sign in to Ancora",
                    safeUrl,
                    "Signing in once resets the inactivity counter immediately."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = "Non accedi ad Ancora da 12 mesi";
        String text = """
                Ciao,

                non accedi al tuo account Ancora da 12 mesi.
                Nel piano Free i file caricati vengono cancellati dopo 13 mesi di inattività (tra 30 giorni).

                Ti basta accedere una volta per mantenere tutti i tuoi file, oppure esportare note e flashcard dal Profilo:
                %s
                """.formatted(appUrl);
        String html = wrapHtml(
                "Mantieni i tuoi file su Ancora",
                "Non accedi da 12 mesi. Tra 30 giorni i file caricati nel piano Free verranno rimossi se non effettui un accesso. Fino ad allora puoi anche esportare note e flashcard dal tuo Profilo.",
                "Accedi ad Ancora",
                safeUrl,
                "Un singolo accesso azzera subito il conteggio di inattività."
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail studyReminderEmail(
            String locale,
            long dueCount,
            String studyUrl,
            String unsubscribeUrl
    ) {
        boolean en = isEnglish(locale);
        String safeStudyUrl = HtmlUtils.htmlEscape(studyUrl);
        String safeUnsubUrl = HtmlUtils.htmlEscape(unsubscribeUrl);

        if (en) {
            String cardsLabel = dueCount == 1 ? "1 card to review" : dueCount + " cards to review";
            String subject = "You have " + cardsLabel + " on Ancora";
            String text = """
                    Hello,

                    You have %s today on Ancora:
                    %s

                    Disable email reminders with one tap:
                    %s
                    """.formatted(cardsLabel, studyUrl, unsubscribeUrl);
            String footer = "Prefer not to receive email reminders? <a href=\"" + safeUnsubUrl
                    + "\" style=\"color:#1F3A5F;font-weight:600\">Turn off with one tap</a>.";
            String html = wrapHtml(
                    "Today's review",
                    "You have " + cardsLabel + " waiting in your Study session.",
                    "Start review",
                    safeStudyUrl,
                    footer
            );
            return new RenderedEmail(subject, text, html);
        }

        String cardsLabel = dueCount == 1 ? "1 carta da ripassare" : dueCount + " carte da ripassare";
        String subject = "Hai " + cardsLabel + " su Ancora";
        String text = """
                Ciao,

                oggi hai %s su Ancora:
                %s

                Disattiva i promemoria via email con un tocco:
                %s
                """.formatted(cardsLabel, studyUrl, unsubscribeUrl);
        String footer = "Non vuoi più ricevere questi promemoria? <a href=\"" + safeUnsubUrl
                + "\" style=\"color:#1F3A5F;font-weight:600\">Disattivali con un tocco</a>.";
        String html = wrapHtml(
                "Il tuo ripasso di oggi",
                "Hai " + cardsLabel + " pronte nella sezione Studio.",
                "Inizia ripasso",
                safeStudyUrl,
                footer
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail adminFeedbackAlertEmail(
            String category,
            String reporterEmail,
            String page,
            String platform,
            boolean hasScreenshot,
            String body,
            String adminUrl
    ) {
        String safeAdminUrl = HtmlUtils.htmlEscape(adminUrl);
        String safeBody = HtmlUtils.htmlEscape(body);
        String safeMeta = HtmlUtils.htmlEscape(
                "Categoria: " + category
                        + " · Utente: " + (reporterEmail != null ? reporterEmail : "n/d")
                        + " · Pagina: " + (page != null ? page : "n/d")
                        + " · Piattaforma: " + (platform != null ? platform : "n/d")
                        + (hasScreenshot ? " · Screenshot allegato" : "")
        );
        String subject = "[Ancora] Nuova segnalazione (" + category + ")";
        String text = """
                Nuova segnalazione inviata da un utente su Ancora.

                Categoria: %s
                Utente: %s
                Pagina: %s
                Piattaforma: %s
                Screenshot: %s

                Descrizione:
                %s

                Apri il pannello di amministrazione:
                %s
                """.formatted(
                category,
                reporterEmail != null ? reporterEmail : "n/d",
                page != null ? page : "n/d",
                platform != null ? platform : "n/d",
                hasScreenshot ? "sì" : "no",
                body,
                adminUrl
        );
        String html = wrapHtml(
                "Nuova segnalazione (" + HtmlUtils.htmlEscape(category) + ")",
                safeMeta + "<br/><br/>" + safeBody,
                "Apri Amministrazione",
                safeAdminUrl,
                "Ricevi questa notifica come amministratore di Ancora."
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail takedownNoticeEmail(
            String locale,
            String reason,
            String appUrl
    ) {
        boolean en = isEnglish(locale);
        String safeUrl = HtmlUtils.htmlEscape(appUrl);
        String safeReason = HtmlUtils.htmlEscape(reason);
        if (en) {
            String subject = "Notice of takedown review on Ancora";
            String text = """
                    Hello,

                    We received a formal takedown notice regarding a file in your Ancora library.
                    While we review the notice (within 7 days), the reported item has been temporarily hidden.

                    Stated reason:
                    %s

                    If you hold the rights or lawful permission to use this material, reply to this email.
                    %s
                    """.formatted(reason, appUrl);
            String html = wrapHtml(
                    "Item temporarily hidden under review",
                    "We received a formal takedown notice regarding an item in your library. While under review, access to that item is temporarily suspended.<br/><br/><strong>Reason:</strong> " + safeReason,
                    "Open Ancora",
                    safeUrl,
                    "Final review is completed within 7 days in accordance with our Terms of Use."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = "Avviso di segnalazione e verifica su Ancora";
        String text = """
                Ciao,

                abbiamo ricevuto una richiesta formale di rimozione relativa a un contenuto nella tua libreria Ancora.
                Durante la verifica (entro 7 giorni), il contenuto segnalato è temporaneamente nascosto.

                Motivazione ricevuta:
                %s

                Se possiedi i diritti o usi lecitamente il materiale, puoi rispondere a questa email.
                %s
                """.formatted(reason, appUrl);
        String html = wrapHtml(
                "Contenuto temporaneamente nascosto per verifica",
                "Abbiamo ricevuto una richiesta formale di rimozione relativa a un contenuto nella tua libreria. Durante l'istruttoria il contenuto resta temporaneamente nascosto.<br/><br/><strong>Motivazione:</strong> " + safeReason,
                "Apri Ancora",
                safeUrl,
                "La decisione finale viene comunicata entro 7 giorni come previsto dai Termini d'uso."
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail takedownDecisionEmail(
            String locale,
            boolean removed,
            String decisionNote,
            String appUrl
    ) {
        boolean en = isEnglish(locale);
        String safeUrl = HtmlUtils.htmlEscape(appUrl);
        String safeNote = decisionNote != null && !decisionNote.isBlank()
                ? HtmlUtils.htmlEscape(decisionNote)
                : "";
        if (en) {
            String subject = removed
                    ? "Final decision: reported item removed on Ancora"
                    : "Final decision: reported item restored on Ancora";
            String outcome = removed
                    ? "Following our review, the reported item has been permanently removed and your storage quota updated."
                    : "Following our review, the takedown request was not upheld and the item is visible again in your library.";
            String text = outcome + (safeNote.isEmpty() ? "" : "\n\nNote: " + decisionNote) + "\n\n" + appUrl;
            String html = wrapHtml(
                    removed ? "Item permanently removed" : "Item restored to your library",
                    outcome + (safeNote.isEmpty() ? "" : "<br/><br/><strong>Note:</strong> " + safeNote),
                    "Open Ancora",
                    safeUrl,
                    "Every step of this procedure has been recorded with date in our audit log."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = removed
                ? "Decisione finale: contenuto rimosso su Ancora"
                : "Decisione finale: contenuto ripristinato su Ancora";
        String outcome = removed
                ? "A seguito della verifica, il contenuto segnalato è stato rimosso definitivamente e lo spazio occupato è stato liberato."
                : "A seguito della verifica, la richiesta di rimozione è stata respinta e il contenuto è nuovamente visibile nella tua libreria.";
        String text = outcome + (safeNote.isEmpty() ? "" : "\n\nNota: " + decisionNote) + "\n\n" + appUrl;
        String html = wrapHtml(
                removed ? "Contenuto rimosso definitivamente" : "Contenuto ripristinato in libreria",
                outcome + (safeNote.isEmpty() ? "" : "<br/><br/><strong>Nota:</strong> " + safeNote),
                "Apri Ancora",
                safeUrl,
                "Ogni passaggio della procedura resta tracciato con data nel registro interno."
        );
        return new RenderedEmail(subject, text, html);
    }

    private static boolean isEnglish(String locale) {
        return locale != null && locale.trim().toLowerCase(Locale.ROOT).startsWith("en");
    }

    private static String wrapHtml(
            String heading,
            String body,
            String ctaLabel,
            String ctaHref,
            String footer
    ) {
        return """
                <!doctype html>
                <html>
                <body style="margin:0;padding:24px;background:#FAF8F3;color:#1E2228;font-family:Inter,system-ui,sans-serif">
                  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E4DED3;border-radius:16px;padding:28px">
                    <div style="font-family:Georgia,serif;font-size:24px;font-weight:600;color:#1F3A5F;margin-bottom:16px">ancora</div>
                    <h1 style="margin:0 0 12px 0;font-size:20px;color:#1E2228">%s</h1>
                    <p style="margin:0 0 20px 0;font-size:15px;line-height:1.5;color:#1E2228">%s</p>
                    <p style="margin:0 0 24px 0">
                      <a href="%s" style="display:inline-block;padding:12px 20px;background:#1F3A5F;color:#FFFFFF;text-decoration:none;border-radius:12px;font-weight:600;font-size:15px">%s</a>
                    </p>
                    <p style="margin:0;font-size:12px;line-height:1.45;color:#5B6470">%s</p>
                  </div>
                </body>
                </html>
                """.formatted(heading, body, ctaHref, ctaLabel, footer);
    }
}
