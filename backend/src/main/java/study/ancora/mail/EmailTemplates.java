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

    // =========================================================================
    // Fase 15 — Piano Pro (docs/pro.md §4.3.7): attivazione, pagamento da aggiornare, rientro a Free
    // =========================================================================

    public static RenderedEmail proActivatedEmail(
            String locale,
            boolean sessionPass,
            String expiresLabel,
            String libraryUrl,
            String profileUrl
    ) {
        boolean en = isEnglish(locale);
        String safeLibraryUrl = HtmlUtils.htmlEscape(libraryUrl);
        String safeProfileUrl = HtmlUtils.htmlEscape(profileUrl);
        String safeExpires = expiresLabel == null || expiresLabel.isBlank()
                ? null
                : HtmlUtils.htmlEscape(expiresLabel.trim());

        if (en) {
            String subject = sessionPass
                    ? "Your 90-day Exam Session Pass is active on Ancora"
                    : "Welcome to Ancora Pro";
            String intro = proActivatedIntroEn(sessionPass, expiresLabel);
            String introHtml = proActivatedIntroEn(sessionPass, safeExpires);
            String extraBullet = sessionPass
                    ? "\n- No automatic renewal: one-off access for 90 days"
                    : "";
            String text = """
                    %s

                    What is now unlocked on your account:
                    - 30 GB for documents (PDF, EPUB, DOCX) and 50 GB for video and audio
                    - Tutor AI, Studio AI, Feynman, visual Snipping and AI chapters included (no API keys needed)
                    - 3 hours of audio transcription per month and Exam Mode unlocked%s

                    Open your Library to start studying:
                    %s

                    Manage your plan, AI credits and invoices in Profile:
                    %s

                    Your receipt and tax invoice are issued separately by Paddle.com Market Ltd, our Merchant of Record.
                    You can request a full refund within 30 days of purchase via Paddle or by emailing info@ancora.study.
                    If you ever return to the Free plan, no book, note or flashcard is locked or deleted.
                    """.formatted(intro, extraBullet, libraryUrl, profileUrl);

            String bulletsHtml = """
                    <li style="margin:0 0 6px 0">30 GB for documents (PDF, EPUB, DOCX) and 50 GB for video and audio</li>
                    <li style="margin:0 0 6px 0">Tutor AI, Studio AI, Feynman, visual Snipping and AI chapters included without API keys</li>
                    <li style="margin:0%s">3 hours of audio transcription per month and Exam Mode unlocked</li>%s
                    """.formatted(
                    sessionPass ? " 0 6px 0" : "",
                    sessionPass ? "\n<li style=\"margin:0\">No automatic renewal: one-off access for 90 days</li>" : ""
            );

            String html = wrapProActivatedHtml(
                    "en",
                    sessionPass ? "Session Pass active" : "Pro plan active",
                    sessionPass ? "Thank you, your Session Pass is active" : "Thank you, your Pro plan is active",
                    introHtml,
                    "What is now unlocked on your account",
                    bulletsHtml,
                    "Open your Library",
                    safeLibraryUrl,
                    "Need to check your AI credits or invoices? <a href=\"" + safeProfileUrl
                            + "\" style=\"color:#1F3A5F;font-weight:600;text-decoration:underline\">Open Profile</a>",
                    "Your receipt and tax invoice are issued separately by Paddle.com Market Ltd, our Merchant of Record. You can request a full refund within 30 days of purchase via Paddle or by writing to <a href=\"mailto:info@ancora.study\" style=\"color:#1F3A5F;text-decoration:underline\">info@ancora.study</a>. If you ever return to the Free plan, no book, note or flashcard is locked or deleted."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = sessionPass
                ? "Il tuo Pass Sessione d'Esame 90 giorni è attivo su Ancora"
                : "Benvenuto in Ancora Pro";
        String intro = proActivatedIntroIt(sessionPass, expiresLabel);
        String introHtml = proActivatedIntroIt(sessionPass, safeExpires);
        String extraBullet = sessionPass
                ? "\n- Nessun rinnovo automatico: un unico pagamento per 90 giorni"
                : "";
        String text = """
                %s

                Cosa è incluso nel tuo account:
                - 30 GB per documenti (PDF, EPUB, DOCX) e 50 GB per video e audio
                - Tutor AI, Studio AI, Feynman, Snipping visivo e Capitoli AI inclusi senza chiavi API
                - 3 ore al mese di trascrizione audio e Modalità Esame sbloccata%s

                Apri la tua Libreria e inizia a studiare:
                %s

                Controlla crediti AI, abbonamento e fatture nel Profilo:
                %s

                Ricevuta e fattura fiscale sono emesse separatamente da Paddle.com Market Ltd, nostro Merchant of Record.
                Puoi richiedere il rimborso completo entro 30 giorni dall'acquisto tramite Paddle o scrivendo a info@ancora.study.
                Se in futuro torni al Piano Free, nessun libro, appunto o flashcard viene bloccato o eliminato.
                """.formatted(intro, extraBullet, libraryUrl, profileUrl);

        String bulletsHtml = """
                <li style="margin:0 0 6px 0">30 GB per documenti (PDF, EPUB, DOCX) e 50 GB per video e audio</li>
                <li style="margin:0 0 6px 0">Tutor AI, Studio AI, Feynman, Snipping visivo e Capitoli AI inclusi senza chiavi API</li>
                <li style="margin:0%s">3 ore al mese di trascrizione audio e Modalità Esame sbloccata</li>%s
                """.formatted(
                sessionPass ? " 0 6px 0" : "",
                sessionPass ? "\n<li style=\"margin:0\">Nessun rinnovo automatico: un unico pagamento per 90 giorni</li>" : ""
        );

        String html = wrapProActivatedHtml(
                "it",
                sessionPass ? "Pass Sessione attivo" : "Piano Pro attivo",
                sessionPass ? "Grazie, il tuo Pass Sessione è attivo" : "Grazie, il tuo Piano Pro è attivo",
                introHtml,
                "Cosa è incluso nel tuo account",
                bulletsHtml,
                "Vai alla tua Libreria",
                safeLibraryUrl,
                "Vuoi controllare i crediti AI o le fatture? <a href=\"" + safeProfileUrl
                        + "\" style=\"color:#1F3A5F;font-weight:600;text-decoration:underline\">Apri il Profilo</a>",
                "Ricevuta e fattura fiscale sono emesse separatamente da Paddle.com Market Ltd, nostro Merchant of Record. Puoi richiedere il rimborso completo entro 30 giorni dall'acquisto tramite Paddle o scrivendo a <a href=\"mailto:info@ancora.study\" style=\"color:#1F3A5F;text-decoration:underline\">info@ancora.study</a>. Se in futuro torni al Piano Free, nessun libro, appunto o flashcard viene bloccato o eliminato."
        );
        return new RenderedEmail(subject, text, html);
    }

    private static String proActivatedIntroEn(boolean sessionPass, String expiresLabel) {
        String expiryPart = expiresLabel != null && !expiresLabel.isBlank() ? " until " + expiresLabel : "";
        return sessionPass
                ? "Your Exam Session Pass is active" + expiryPart
                + ". It does not renew automatically: nothing will be charged when it ends and all your books, notes and flashcards remain accessible."
                : "Your Pro plan is active on Ancora. Everything is ready to study without managing API keys, and you can manage or cancel your renewal anytime from your Profile.";
    }

    private static String proActivatedIntroIt(boolean sessionPass, String expiresLabel) {
        String expiryPart = expiresLabel != null && !expiresLabel.isBlank() ? " fino al " + expiresLabel : "";
        return sessionPass
                ? "Il tuo Pass Sessione d'Esame è attivo" + expiryPart
                + ". Non prevede rinnovo automatico: alla scadenza non verrà effettuato alcun addebito e tutti i tuoi libri, appunti e flashcard resteranno sempre accessibili."
                : "Il tuo Piano Pro è attivo su Ancora. Hai tutto pronto per studiare senza gestire chiavi API e puoi gestire o disdire il rinnovo in qualsiasi momento dal tuo Profilo.";
    }

    /**
     * Template transazionale dedicato all'attivazione Pro/Pass: HTML leggero, nessuna immagine remota
     * né pixel di tracciamento e alta parità testo/HTML per massimizzare la deliverability.
     */
    private static String wrapProActivatedHtml(
            String lang,
            String badge,
            String heading,
            String intro,
            String listTitle,
            String bulletsHtml,
            String primaryCtaLabel,
            String primaryCtaHref,
            String secondaryLineHtml,
            String footerHtml
    ) {
        return """
                <!doctype html>
                <html lang="%s">
                <head><meta charset="utf-8" /></head>
                <body style="margin:0;padding:24px;background:#FAF8F3;color:#1E2228;font-family:Inter,system-ui,-apple-system,sans-serif">
                  <div style="max-width:540px;margin:0 auto;background:#FFFFFF;border:1px solid #E4DED3;border-radius:16px;padding:32px 28px">
                    <div style="margin-bottom:20px">
                      <div style="font-family:Georgia,serif;font-size:24px;font-weight:600;color:#1F3A5F;line-height:1.1">ancora</div>
                      <div style="width:32px;height:3px;background:#F2B544;border-radius:2px;margin-top:6px"></div>
                    </div>
                    <div style="margin:0 0 12px 0">
                      <span style="display:inline-block;padding:4px 10px;background:#E8EDF4;color:#1F3A5F;border-radius:999px;font-size:12px;font-weight:600">%s</span>
                    </div>
                    <h1 style="margin:0 0 12px 0;font-family:Georgia,serif;font-size:22px;line-height:1.3;color:#1E2228">%s</h1>
                    <p style="margin:0 0 20px 0;font-size:15px;line-height:1.55;color:#1E2228">%s</p>
                    <div style="background:#FAF8F3;border:1px solid #E4DED3;border-radius:12px;padding:16px 18px;margin:0 0 24px 0">
                      <div style="font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#5B6470;margin:0 0 8px 0">%s</div>
                      <ul style="margin:0;padding:0 0 0 18px;font-size:14px;line-height:1.55;color:#1E2228">
                        %s
                      </ul>
                    </div>
                    <p style="margin:0 0 16px 0">
                      <a href="%s" style="display:inline-block;padding:12px 22px;background:#1F3A5F;color:#FFFFFF;text-decoration:none;border-radius:12px;font-weight:600;font-size:15px">%s</a>
                    </p>
                    <p style="margin:0 0 24px 0;font-size:14px;line-height:1.5;color:#5B6470">%s</p>
                    <p style="margin:0;padding-top:16px;border-top:1px solid #EFEAE0;font-size:12px;line-height:1.5;color:#5B6470">%s</p>
                  </div>
                </body>
                </html>
                """.formatted(
                lang,
                badge,
                heading,
                intro,
                listTitle,
                bulletsHtml,
                primaryCtaHref,
                primaryCtaLabel,
                secondaryLineHtml,
                footerHtml
        );
    }

    public static RenderedEmail paymentPastDueEmail(String locale, String profileUrl) {
        boolean en = isEnglish(locale);
        String safeUrl = HtmlUtils.htmlEscape(profileUrl);
        if (en) {
            String subject = "Update your payment method for Ancora Pro";
            String text = """
                    Hello,

                    We could not renew your Ancora Pro subscription. Pro stays active for a few more days while we retry.
                    Update your payment method from your Profile:
                    %s

                    Your books, notes and flashcards are always safe, whatever happens.
                    """.formatted(profileUrl);
            String html = wrapHtml(
                    "Payment to update",
                    "We could not renew your Ancora Pro subscription. Pro stays active for a few more days while we retry the payment.",
                    "Update payment method",
                    safeUrl,
                    "Your books, notes and flashcards are always safe, whatever happens."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = "Aggiorna il metodo di pagamento di Ancora Pro";
        String text = """
                Ciao,

                non siamo riusciti a rinnovare il tuo abbonamento Ancora Pro. Il Pro resta attivo ancora per qualche giorno mentre riproviamo.
                Aggiorna il metodo di pagamento dal Profilo:
                %s

                I tuoi libri, appunti e flashcard sono sempre al sicuro, qualunque cosa accada.
                """.formatted(profileUrl);
        String html = wrapHtml(
                "Pagamento da aggiornare",
                "Non siamo riusciti a rinnovare il tuo abbonamento Ancora Pro. Il Pro resta attivo ancora per qualche giorno mentre riproviamo il pagamento.",
                "Aggiorna il pagamento",
                safeUrl,
                "I tuoi libri, appunti e flashcard sono sempre al sicuro, qualunque cosa accada."
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail backToFreeEmail(String locale, String profileUrl) {
        boolean en = isEnglish(locale);
        String safeUrl = HtmlUtils.htmlEscape(profileUrl);
        if (en) {
            String subject = "You are back on the Ancora Free plan";
            String text = """
                    Hello,

                    Your Pro access has ended and your account is now on the Free plan.
                    No book, note or flashcard has been locked or deleted: everything stays readable and exportable.
                    Only new uploads beyond the Free quota (2 GB documents, 5 GB video and audio) are paused.

                    You can come back to Pro at any time from your Profile:
                    %s
                    """.formatted(profileUrl);
            String html = wrapHtml(
                    "You are back on the Free plan",
                    "Your Pro access has ended. <strong>No book, note or flashcard has been locked or deleted</strong>: everything stays readable and exportable (.md, .apkg, .tsv, ZIP). Only new uploads beyond the Free quota are paused.",
                    "Open Profile",
                    safeUrl,
                    "You can bring your own API key (BYOK) to keep using AI for free."
            );
            return new RenderedEmail(subject, text, html);
        }

        String subject = "Sei tornato al Piano Free di Ancora";
        String text = """
                Ciao,

                il tuo accesso Pro è terminato e il tuo account è ora sul Piano Free.
                Nessun libro, appunto o flashcard è stato bloccato o eliminato: tutto resta leggibile ed esportabile.
                Sono sospesi solo i nuovi caricamenti oltre la quota Free (2 GB documenti, 5 GB video e audio).

                Puoi tornare al Pro in qualsiasi momento dal Profilo:
                %s
                """.formatted(profileUrl);
        String html = wrapHtml(
                "Sei tornato al Piano Free",
                "Il tuo accesso Pro è terminato. <strong>Nessun libro, appunto o flashcard è stato bloccato o eliminato</strong>: tutto resta leggibile ed esportabile (.md, .apkg, .tsv, ZIP). Sono sospesi solo i nuovi caricamenti oltre la quota Free.",
                "Apri il Profilo",
                safeUrl,
                "Puoi collegare una tua chiave API (BYOK) per continuare a usare l'AI gratuitamente."
        );
        return new RenderedEmail(subject, text, html);
    }

    public static RenderedEmail adminBillingAlertEmail(String summary, String adminUrl) {
        String safeSummary = HtmlUtils.htmlEscape(summary);
        String subject = "[Ancora] Azione manuale richiesta sulla fatturazione";
        String text = """
                Un'operazione di fatturazione richiede una verifica manuale.

                %s

                Pannello di amministrazione:
                %s
                """.formatted(summary, adminUrl);
        String html = wrapHtml(
                "Azione manuale sulla fatturazione",
                safeSummary,
                "Apri Amministrazione",
                HtmlUtils.htmlEscape(adminUrl),
                "Questa notifica non contiene dati personali dell'utente."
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
