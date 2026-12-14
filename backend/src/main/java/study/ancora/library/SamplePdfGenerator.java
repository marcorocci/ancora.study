package study.ancora.library;

import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.destination.PDPageFitDestination;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Component;
import study.ancora.exam.ExamDtos;
import study.ancora.library.pipeline.CoverWebpGenerator;
import study.ancora.library.pipeline.DocumentChunkService;
import study.ancora.library.pipeline.LanguageAndSearchConfigResolver;

/**
 * Genera in memoria (e mette in cache per lingua IT/EN) la guida PDF interattiva di esempio
 * di 3 pagine con testo nativo selezionabile, indice capitoli PDF (PDDocumentOutline con
 * riferimenti indiretti PDPage compatibili con pdf.js), chunk per pagina e copertina WebP <= 400 px
 * (F-66, NF-23, NF-32, ADR 0014).
 */
@Component
public class SamplePdfGenerator {

    public static final String WELCOME_SAMPLE_KEY = "welcome-guide";
    private static final String SAMPLE_AUTHOR = "Ancora Study";

    private static final float PAGE_MARGIN = 54f;
    private static final Color COLOR_INK = new Color(0x1F, 0x3A, 0x5F);
    private static final Color COLOR_AMBER = new Color(0xF2, 0xB5, 0x44);
    private static final Color COLOR_TEXT = new Color(0x1E, 0x22, 0x28);
    private static final Color COLOR_MUTED = new Color(0x52, 0x5B, 0x67);
    private static final Color COLOR_BOX_BG = new Color(0xF6, 0xF2, 0xEA);
    private static final Color COLOR_RULE = new Color(0xDF, 0xD8, 0xCA);

    private final CoverWebpGenerator coverWebpGenerator;
    private final ConcurrentHashMap<String, GeneratedSamplePdf> cache = new ConcurrentHashMap<>();

    public SamplePdfGenerator(CoverWebpGenerator coverWebpGenerator) {
        this.coverWebpGenerator = coverWebpGenerator;
    }

    public GeneratedSamplePdf getWelcomeGuide(String rawLocale) {
        String lang = normalizeLang(rawLocale);
        return cache.computeIfAbsent(lang, this::buildWelcomeGuide);
    }

    public static String normalizeLang(String rawLocale) {
        if (rawLocale == null || rawLocale.isBlank()) {
            return "it";
        }
        String lower = rawLocale.trim().toLowerCase(Locale.ROOT);
        return lower.startsWith("en") ? "en" : "it";
    }

    private GeneratedSamplePdf buildWelcomeGuide(String lang) {
        SampleScript script = "en".equals(lang) ? englishScript() : italianScript();
        String searchConfig = LanguageAndSearchConfigResolver.toPostgresSearchConfig(lang);

        try (PDDocument doc = new PDDocument();
             ByteArrayOutputStream pdfOut = new ByteArrayOutputStream()) {

            PDDocumentInformation info = doc.getDocumentInformation();
            info.setTitle(script.title());
            info.setAuthor(SAMPLE_AUTHOR);
            info.setSubject(script.subtitle());
            info.setCreator("Ancora Study");

            PDFont sansRegular = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            PDFont sansBold = new PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD);
            PDFont serifRegular = new PDType1Font(Standard14Fonts.FontName.TIMES_ROMAN);
            PDFont serifBold = new PDType1Font(Standard14Fonts.FontName.TIMES_BOLD);
            PDFont serifItalic = new PDType1Font(Standard14Fonts.FontName.TIMES_ITALIC);

            PDDocumentOutline outline = new PDDocumentOutline();
            doc.getDocumentCatalog().setDocumentOutline(outline);

            List<ExamDtos.TocEntryInput> tocItems = new ArrayList<>();
            int totalPages = script.pages().size();

            for (int i = 0; i < totalPages; i++) {
                SamplePageSpec spec = script.pages().get(i);
                int pageNumber = i + 1;

                PDPage page = new PDPage(PDRectangle.A4);
                doc.addPage(page);

                // ADR 0014: pdf.js getOutline() richiede PDPageFitDestination.setPage(PDPage), mai setPageNumber
                PDPageFitDestination dest = new PDPageFitDestination();
                dest.setPage(page);
                PDOutlineItem outlineItem = new PDOutlineItem();
                outlineItem.setTitle(spec.chapterHeading());
                outlineItem.setDestination(dest);
                outline.addLast(outlineItem);
                tocItems.add(new ExamDtos.TocEntryInput(spec.chapterHeading(), pageNumber, null));

                renderPage(
                        doc,
                        page,
                        script,
                        spec,
                        pageNumber,
                        totalPages,
                        sansRegular,
                        sansBold,
                        serifRegular,
                        serifBold,
                        serifItalic
                );
            }
            outline.openNode();

            StringBuilder fullText = new StringBuilder();
            List<DocumentChunkService.ChunkSeed> chunks = new ArrayList<>();
            PDFTextStripper stripper = new PDFTextStripper();
            for (int pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
                stripper.setStartPage(pageNumber);
                stripper.setEndPage(pageNumber);
                String pageText = normalizeWhitespace(stripper.getText(doc));
                if (!fullText.isEmpty()) {
                    fullText.append("\n\n");
                }
                fullText.append(pageText);
                int wc = countWords(pageText);
                if (wc > 0) {
                    chunks.add(new DocumentChunkService.ChunkSeed(
                            pageNumber,
                            "p. " + pageNumber,
                            Map.of("kind", "pdf", "page", pageNumber),
                            pageText,
                            wc
                    ));
                }
            }

            doc.save(pdfOut);
            byte[] pdfBytes = pdfOut.toByteArray();
            byte[] coverWebp = coverWebpGenerator.toWebpCover(null, script.title(), SAMPLE_AUTHOR, "PDF");

            return new GeneratedSamplePdf(
                    WELCOME_SAMPLE_KEY,
                    script.title(),
                    SAMPLE_AUTHOR,
                    lang,
                    searchConfig,
                    totalPages,
                    pdfBytes,
                    coverWebp,
                    fullText.toString(),
                    List.copyOf(tocItems),
                    List.copyOf(chunks)
            );
        } catch (IOException ex) {
            throw new IllegalStateException("Impossibile generare la guida PDF di esempio (" + lang + ")", ex);
        }
    }

    private void renderPage(
            PDDocument doc,
            PDPage page,
            SampleScript script,
            SamplePageSpec spec,
            int pageNumber,
            int totalPages,
            PDFont sansRegular,
            PDFont sansBold,
            PDFont serifRegular,
            PDFont serifBold,
            PDFont serifItalic
    ) throws IOException {
        float pageW = page.getMediaBox().getWidth();
        float pageH = page.getMediaBox().getHeight();
        float contentW = pageW - (2f * PAGE_MARGIN);

        try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
            float y = pageH - PAGE_MARGIN;

            // Intestazione sobria in alto
            cs.setNonStrokingColor(COLOR_MUTED);
            writeSingleLine(cs, sansBold, 9f, PAGE_MARGIN, y, script.runningHeader());
            cs.setNonStrokingColor(COLOR_RULE);
            cs.addRect(PAGE_MARGIN, y - 8f, contentW, 0.8f);
            cs.fill();
            y -= 28f;

            if (pageNumber == 1) {
                // Intestazione editoriale di apertura sulla prima pagina
                cs.setNonStrokingColor(COLOR_INK);
                y = drawWrappedParagraph(cs, serifBold, 24f, 30f, PAGE_MARGIN, y, contentW, script.title());
                y -= 4f;
                cs.setNonStrokingColor(COLOR_MUTED);
                y = drawWrappedParagraph(cs, serifItalic, 12f, 17f, PAGE_MARGIN, y, contentW, script.subtitle());
                y -= 8f;
                cs.setNonStrokingColor(COLOR_AMBER);
                cs.addRect(PAGE_MARGIN, y, 72f, 3.5f);
                cs.fill();
                y -= 26f;
            }

            // Titolo capitolo (coincide con la voce nell'Outline PDF)
            cs.setNonStrokingColor(COLOR_INK);
            y = drawWrappedParagraph(cs, sansBold, 15.5f, 21f, PAGE_MARGIN, y, contentW, spec.chapterHeading());
            y -= 10f;

            // Paragrafi del capitolo
            cs.setNonStrokingColor(COLOR_TEXT);
            for (String paragraph : spec.paragraphs()) {
                y = drawWrappedParagraph(cs, serifRegular, 11.8f, 17.8f, PAGE_MARGIN, y, contentW, paragraph);
                y -= 10f;
            }

            // Elenco di concetti chiave
            if (!spec.bullets().isEmpty()) {
                y -= 2f;
                for (String bullet : spec.bullets()) {
                    cs.setNonStrokingColor(COLOR_AMBER);
                    writeSingleLine(cs, sansBold, 11.5f, PAGE_MARGIN + 4f, y, "-");
                    cs.setNonStrokingColor(COLOR_TEXT);
                    y = drawWrappedParagraph(cs, serifRegular, 11.4f, 17f, PAGE_MARGIN + 18f, y, contentW - 18f, bullet);
                    y -= 6f;
                }
                y -= 6f;
            }

            // Citazione o definizione da sottolineare
            if (spec.calloutQuote() != null && !spec.calloutQuote().isBlank()) {
                List<String> quoteLines = wrapText(serifItalic, 11.8f, contentW - 28f, spec.calloutQuote());
                float quoteH = (quoteLines.size() * 17.5f) + 14f;
                float quoteTop = y;
                cs.setNonStrokingColor(COLOR_INK);
                cs.addRect(PAGE_MARGIN, quoteTop - quoteH + 6f, 3f, quoteH);
                cs.fill();
                cs.setNonStrokingColor(COLOR_INK);
                float qy = quoteTop - 6f;
                for (String line : quoteLines) {
                    writeSingleLine(cs, serifItalic, 11.8f, PAGE_MARGIN + 14f, qy, line);
                    qy -= 17.5f;
                }
                y = quoteTop - quoteH - 16f;
            }

            // Box pratico «Prova subito»
            List<String> boxLines = wrapText(sansRegular, 10.5f, contentW - 34f, spec.tryItBody());
            float boxH = 26f + (boxLines.size() * 15.5f) + 14f;
            float boxTop = Math.max(y, PAGE_MARGIN + 48f + boxH);
            float boxBottom = boxTop - boxH;

            cs.setNonStrokingColor(COLOR_BOX_BG);
            cs.addRect(PAGE_MARGIN, boxBottom, contentW, boxH);
            cs.fill();
            cs.setNonStrokingColor(COLOR_AMBER);
            cs.addRect(PAGE_MARGIN, boxBottom, 4.5f, boxH);
            cs.fill();

            cs.setNonStrokingColor(COLOR_INK);
            writeSingleLine(cs, sansBold, 10.5f, PAGE_MARGIN + 16f, boxTop - 20f, spec.tryItTitle());
            cs.setNonStrokingColor(COLOR_TEXT);
            float by = boxTop - 37f;
            for (String line : boxLines) {
                writeSingleLine(cs, sansRegular, 10.5f, PAGE_MARGIN + 16f, by, line);
                by -= 15.5f;
            }

            // Piè di pagina con numero pagina
            cs.setNonStrokingColor(COLOR_RULE);
            cs.addRect(PAGE_MARGIN, PAGE_MARGIN - 8f, contentW, 0.7f);
            cs.fill();
            cs.setNonStrokingColor(COLOR_MUTED);
            String footerText = script.footerPrefix() + "  -  " + pageNumber + " / " + totalPages;
            writeSingleLine(cs, sansRegular, 9f, PAGE_MARGIN, PAGE_MARGIN - 22f, footerText);
        }
    }

    private static float drawWrappedParagraph(
            PDPageContentStream cs,
            PDFont font,
            float fontSize,
            float leading,
            float x,
            float startY,
            float maxWidth,
            String text
    ) throws IOException {
        List<String> lines = wrapText(font, fontSize, maxWidth, text);
        float y = startY;
        for (String line : lines) {
            writeSingleLine(cs, font, fontSize, x, y, line);
            y -= leading;
        }
        return y;
    }

    private static void writeSingleLine(
            PDPageContentStream cs,
            PDFont font,
            float fontSize,
            float x,
            float y,
            String text
    ) throws IOException {
        cs.beginText();
        cs.setFont(font, fontSize);
        cs.newLineAtOffset(x, y);
        cs.showText(text);
        cs.endText();
    }

    private static List<String> wrapText(PDFont font, float fontSize, float maxWidth, String text) throws IOException {
        String[] words = text.trim().split("\\s+");
        List<String> lines = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        for (String word : words) {
            String candidate = current.isEmpty() ? word : current + " " + word;
            float width = (font.getStringWidth(candidate) / 1000f) * fontSize;
            if (width <= maxWidth || current.isEmpty()) {
                current.setLength(0);
                current.append(candidate);
            } else {
                lines.add(current.toString());
                current.setLength(0);
                current.append(word);
            }
        }
        if (!current.isEmpty()) {
            lines.add(current.toString());
        }
        return lines;
    }

    private static String normalizeWhitespace(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.replace('\u0000', ' ').replaceAll("\\s+", " ").trim();
    }

    private static int countWords(String text) {
        if (text == null || text.isBlank()) {
            return 0;
        }
        return text.trim().split("\\s+").length;
    }

    private static SampleScript italianScript() {
        return new SampleScript(
                "Guida rapida ad Ancora",
                "Tre pagine interattive per provare lettura, sottolineature, flashcard FSRS e AI citata.",
                "ANCORA STUDY  -  GUIDA RAPIDA INTERATTIVA",
                "Guida di esempio (puoi eliminarla dalla Libreria quando vuoi)",
                List.of(
                        new SamplePageSpec(
                                "1. Il documento al centro",
                                List.of(
                                        "Quando si studia materiale impegnativo - manuali universitari, dispense scansionate, articoli scientifici o videolezioni - si finisce spesso per dividere il lavoro fra quattro strumenti separati: un lettore PDF, un blocco note, una chat AI che perde il riferimento della pagina e un mazzo di flashcard scollegato.",
                                        "Ancora ribalta questo approccio e riporta la fonte originale al centro del tavolo di studio. Ogni sottolineatura, nota del Quaderno, risposta dell'assistente AI e flashcard conserva un legame diretto alla pagina esatta del libro o al secondo preciso del video.",
                                        "Quando ripassi una carta o rileggi un riassunto a distanza di settimane, basta un tocco su «Apri nel libro» per tornare subito nel contesto originale, senza perdere il filo del ragionamento."
                                ),
                                List.of(
                                        "Lettura calma su telefono e desktop: tre temi (Chiaro, Seppia, Scuro) e posizione sempre sincronizzata.",
                                        "Indice capitoli a portata di clic: apri il pannello Indice per saltare tra le tre pagine di questa guida.",
                                        "Tutto resta privato nel tuo account e funziona anche offline dopo il salvataggio sul dispositivo."
                                ),
                                "«Una frase sottolineata e rivista nel suo contesto al momento giusto resta in memoria molto più a lungo di una riletta passivamente dieci volte.»",
                                "PROVA SUBITO (1 DI 3) - FAI LA TUA PRIMA SOTTOLINEATURA",
                                "Seleziona una frase qui sopra (sul telefono tieni premuto e trascina): nel menu che compare scegli un colore per evidenziarla oppure tocca Nota per salvarla nel Quaderno legata a pagina 1."
                        ),
                        new SamplePageSpec(
                                "2. Ripasso attivo, FSRS e AI citata",
                                List.of(
                                        "La curva dell'oblio descritta da Hermann Ebbinghaus mostra che dimentichiamo gran parte di ciò che leggiamo già entro 48 ore se ci limitiamo a rileggere. Due tecniche hanno la maggiore evidenza empirica: il richiamo attivo (mettersi alla prova con domande) e la ripetizione spaziata.",
                                        "Ancora usa l'algoritmo FSRS (Free Spaced Repetition Scheduler), che stima per ciascuna carta due grandezze: la stabilità della memoria (quanti giorni passeranno prima che la probabilità di ricordo scenda alla soglia scelta) e la difficoltà del concetto. Dopo ogni risposta (Di nuovo, Difficile, Bene, Facile), l'intervallo si adatta in automatico.",
                                        "Accanto al ripasso, il pannello Studio e Tutor AI lavora sempre su un intervallo esplicito di pagine o capitoli che scegli tu, cita la fonte [p. 2] in ogni passaggio e permette di verificare la propria comprensione con il metodo Feynman inverso: spieghi il concetto con parole tue a libro coperto e controlli le lacune sul testo reale."
                                ),
                                List.of(
                                        "Richiamo attivo: trasformare una sottolineatura in domanda-risposta consolida il recupero della traccia mnemonica.",
                                        "Ripetizione spaziata FSRS: meno ripassi inutili su ciò che sai già, più attenzione sulle carte fragili.",
                                        "AI ancorata al testo: riassunti, mappe concettuali, quiz e tutor mostrano sempre su quale pagina si basano."
                                ),
                                "«Capire davvero un concetto significa saperlo spiegare con parole semplici senza guardare gli appunti, verificando poi i passaggi mancanti sulla fonte originale.»",
                                "PROVA SUBITO (2 DI 3) - CREA UNA FLASHCARD O PROVA STUDIO AI",
                                "Seleziona la definizione di FSRS qui sopra e tocca Flashcard per creare la tua prima carta (la ritroverai nella scheda Studio). Se la tua email è verificata, puoi anche aprire il pannello AI per generare un riassunto o un mini-quiz su questa pagina."
                        ),
                        new SamplePageSpec(
                                "3. PDF, YouTube, offline ed export",
                                List.of(
                                        "Oltre ai PDF nativi fino a 200 MB, Ancora gestisce EPUB, documenti Word, fumetti CBZ, file audio/video e intere playlist YouTube con trascrizione sincronizzata. Sui PDF scansionati privi di testo selezionabile, il riconoscimento ottico OCR integrato rende ricercabile e sottolineabile anche il materiale cartaceo fotografato.",
                                        "Quando studi un esame composto da un manuale, le slide del docente e le videolezioni, puoi riunirli in un unico Progetto di Studio: il Quaderno raccoglie note e carte di tutte le fonti e le citazioni dell'AI saltano direttamente da un documento all'altro.",
                                        "Nessun lock-in: in qualsiasi momento puoi scaricare le tue flashcard in formato Anki (.apkg o .tsv), le note in Markdown o l'intero archivio GDPR in formato ZIP dal Profilo."
                                ),
                                List.of(
                                        "Caricamento rapido: PDF, EPUB, DOCX, ODT, MD, video/audio o link a playlist YouTube.",
                                        "Offline-first: salva libri e audio sul dispositivo per studiare in treno o in biblioteca e sincronizza al rientro.",
                                        "Libertà sui tuoi dati: export aperto verso Anki e Markdown, zero pubblicità e zero tracciamento."
                                ),
                                null,
                                "SEI PRONTO (3 DI 3) - PASSA AI TUOI MATERIALI DI STUDIO",
                                "Torna in Libreria dall'intestazione in alto per caricare il tuo primo libro, dispensa o link YouTube. Questa guida di esempio resta a disposizione finché ti serve e puoi eliminarla in un tocco dalla scheda Dettagli."
                        )
                )
        );
    }

    private static SampleScript englishScript() {
        return new SampleScript(
                "Quick Guide to Ancora",
                "Three interactive pages to try reading, highlights, FSRS flashcards and cited AI.",
                "ANCORA STUDY  -  INTERACTIVE QUICK GUIDE",
                "Sample guide (you can delete it from your Library anytime)",
                List.of(
                        new SamplePageSpec(
                                "1. Keeping the source at the center",
                                List.of(
                                        "When studying demanding material - textbooks, scanned handouts, research papers or video lectures - you usually end up juggling four disconnected apps: a PDF reader, a note-taking tool, an AI chat that loses track of pages, and a separate flashcard deck.",
                                        "Ancora flips that workflow by keeping your original source at the center. Every highlight, Notebook entry, AI answer and flashcard keeps a direct link back to the exact book page or video timestamp.",
                                        "Weeks later, when reviewing a card or rereading a summary, a single tap on «Open in book» jumps straight back to the original passage without losing context."
                                ),
                                List.of(
                                        "Calm reading on phone and desktop: Light, Sepia and Dark themes with synced progress.",
                                        "Chapter table of contents: open the Contents panel to jump across the three pages of this guide.",
                                        "Private by design: your library belongs to your account and stays readable offline once saved locally."
                                ),
                                "«A highlighted sentence reviewed in its original context at the right moment stays in memory far longer than passively rereading it ten times.»",
                                "TRY IT NOW (1 OF 3) - MAKE YOUR FIRST HIGHLIGHT",
                                "Select any sentence above (on mobile, press and drag): pick an amber highlight color from the menu or tap Note to save a thought anchored to page 1 in your Notebook."
                        ),
                        new SamplePageSpec(
                                "2. Active recall, FSRS and cited AI",
                                List.of(
                                        "Hermann Ebbinghaus's forgetting curve shows that most newly read material fades within 48 hours if we only reread it. Two methods consistently outperform passive review: active recall (testing yourself) and spaced repetition.",
                                        "Ancora uses the official FSRS (Free Spaced Repetition Scheduler) algorithm, modeling two variables for every card: memory stability (how many days until recall probability drops to your target retention) and concept difficulty. Each rating (Again, Hard, Good, Easy) adapts the next review interval automatically.",
                                        "Alongside review, the Studio and AI Tutor panel always works on an explicit page or chapter range you choose, cites the source [p. 2], and lets you check real understanding with the reverse Feynman method: explain a concept in your own words with the text veiled, then inspect gaps against the source."
                                ),
                                List.of(
                                        "Active recall: turning a highlight into a question-answer card strengthens memory retrieval.",
                                        "FSRS spaced repetition: fewer wasted reviews on easy material, more focus on fragile concepts.",
                                        "Source-grounded AI: summaries, mind maps, quizzes and tutor replies always disclose the pages used."
                                ),
                                "«Truly understanding an idea means explaining it clearly in your own words without looking at the page, then checking missing pieces against the source.»",
                                "TRY IT NOW (2 OF 3) - CREATE A FLASHCARD OR TRY STUDIO AI",
                                "Select the FSRS explanation above and tap Flashcard to create your first card (it appears in the Study tab). If your email is verified, you can also open the AI panel to summarize or quiz yourself on this page."
                        ),
                        new SamplePageSpec(
                                "3. PDFs, YouTube, offline and export",
                                List.of(
                                        "Beyond native PDFs up to 200 MB, Ancora supports EPUB, Word documents, CBZ archives, uploaded audio/video and full YouTube playlists with synced transcripts. For scanned PDFs without selectable text, built-in OCR makes photographed handouts searchable and highlightable.",
                                        "When preparing for an exam across a textbook, lecture slides and recorded talks, combine them into a Study Project: the unified Notebook gathers notes and cards across sources, and AI citations jump straight from one document to another.",
                                        "Zero lock-in: export your flashcards to Anki (.apkg or .tsv), your notes to Markdown, or a full GDPR ZIP archive anytime from your Profile."
                                ),
                                List.of(
                                        "Flexible library: PDF, EPUB, DOCX, ODT, MD, audio/video files or YouTube playlists.",
                                        "Offline-first PWA: save books and audio locally to study without internet and resync automatically.",
                                        "Your data stays yours: open exports to Anki and Markdown, zero ads and zero tracking."
                                ),
                                null,
                                "YOU ARE READY (3 OF 3) - BRING YOUR OWN MATERIAL",
                                "Head back to your Library from the top bar to upload your first book, handout or YouTube link. Keep this sample guide as long as you like, or delete it anytime from Details."
                        )
                )
        );
    }

    private record SampleScript(
            String title,
            String subtitle,
            String runningHeader,
            String footerPrefix,
            List<SamplePageSpec> pages
    ) {
    }

    private record SamplePageSpec(
            String chapterHeading,
            List<String> paragraphs,
            List<String> bullets,
            String calloutQuote,
            String tryItTitle,
            String tryItBody
    ) {
    }

    public record GeneratedSamplePdf(
            String sampleKey,
            String title,
            String author,
            String language,
            String searchConfig,
            int pageCount,
            byte[] pdfBytes,
            byte[] coverWebpBytes,
            String extractedText,
            List<ExamDtos.TocEntryInput> tocItems,
            List<DocumentChunkService.ChunkSeed> chunks
    ) {
    }
}
