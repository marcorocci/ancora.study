package study.ancora.library;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import study.ancora.ai.StudioDtos;

/**
 * Inserisce in modo deterministico i dati didattici pre-popolati della guida PDF di esempio
 * (2 sottolineature PDF ancorate verbatim al testo reale di {@link SamplePdfGenerator}, 1 nota con
 * citazione {@code [p. 2]}, 1 Riassunto Studio, 1 valutazione Metodo Feynman Inverso con
 * {@code gapCards} e 3 flashcard FSRS subito in scadenza) nella stessa transazione di creazione
 * del documento (F-66, F-67, ADR 0016).
 *
 * <p>Tutte le righe inserite sono marcate {@code is_sample_seed = TRUE} così {@code F-95} continua
 * a misurare solo il reale coinvolgimento dell'utente, e non vengono mai inserite righe in
 * {@code ai_requests} (costo API 0,00 $).
 */
@Service
public class SampleGuideSeedService {

    private static final String SAMPLE_PROVIDER = "sample";
    private static final String SAMPLE_MODEL = "ancora-guide";

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;

    public SampleGuideSeedService(JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
    }

    public void seedForNewSampleDocument(
            UUID userId,
            UUID documentId,
            SamplePdfGenerator.GeneratedSamplePdf generated,
            Instant now
    ) {
        boolean english = "en".equalsIgnoreCase(generated.language());
        String searchConfig = generated.searchConfig();
        SeedContent content = english ? englishSeed() : italianSeed();

        UUID highlight1Id = UUID.randomUUID();
        UUID highlight2Id = UUID.randomUUID();

        insertHighlight(userId, documentId, highlight1Id, content.highlight1(), searchConfig, now);
        insertHighlight(userId, documentId, highlight2Id, content.highlight2(), searchConfig, now.plusMillis(10));

        insertNote(userId, documentId, content.noteBody(), searchConfig, now.plusMillis(20));

        insertStudioArtifact(
                userId,
                documentId,
                "summary",
                content.summaryTitle(),
                content.summaryRangeLabel(),
                1,
                3,
                content.summaryPayload(),
                now.plusMillis(30)
        );
        insertStudioArtifact(
                userId,
                documentId,
                "feynman",
                content.feynmanTitle(),
                content.feynmanRangeLabel(),
                1,
                3,
                content.feynmanPayload(),
                now.plusMillis(40)
        );

        Instant dueImmediately = now.minusSeconds(1);
        insertCard(userId, documentId, highlight1Id, content.card1(), dueImmediately, now.plusMillis(50));
        insertCard(userId, documentId, highlight2Id, content.card2(), dueImmediately, now.plusMillis(60));
        insertCard(userId, documentId, null, content.card3(), dueImmediately, now.plusMillis(70));
    }

    private void insertHighlight(
            UUID userId,
            UUID documentId,
            UUID highlightId,
            HighlightSeed seed,
            String searchConfig,
            Instant createdAt
    ) {
        String locatorJson = toJson(buildPdfLocator(seed.page(), seed.prefix(), seed.exact(), seed.suffix()));
        jdbcTemplate.update(
                """
                INSERT INTO highlights (
                    id, user_id, document_id, color, locator, quote, note,
                    search_config, is_sample_seed, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, TRUE, ?, ?)
                """,
                highlightId,
                userId,
                documentId,
                seed.color(),
                locatorJson,
                seed.exact(),
                seed.note(),
                searchConfig,
                Timestamp.from(createdAt),
                Timestamp.from(createdAt)
        );
    }

    private void insertNote(
            UUID userId,
            UUID documentId,
            String body,
            String searchConfig,
            Instant createdAt
    ) {
        jdbcTemplate.update(
                """
                INSERT INTO notes (
                    id, user_id, document_id, body, search_config, is_sample_seed, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, TRUE, ?, ?)
                """,
                UUID.randomUUID(),
                userId,
                documentId,
                body,
                searchConfig,
                Timestamp.from(createdAt),
                Timestamp.from(createdAt)
        );
    }

    private void insertStudioArtifact(
            UUID userId,
            UUID documentId,
            String kind,
            String title,
            String rangeLabel,
            int rangeStart,
            int rangeEnd,
            Object payload,
            Instant createdAt
    ) {
        String payloadJson = toJson(payload);
        jdbcTemplate.update(
                """
                INSERT INTO study_artifacts (
                    id, user_id, document_id, kind, title, range_mode, range_label,
                    range_start, range_end, payload, provider, model, word_count,
                    input_tokens, output_tokens, is_sample_seed, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, 'range', ?, ?, ?, CAST(? AS jsonb), ?, ?, 450, 0, 0, TRUE, ?, ?)
                """,
                UUID.randomUUID(),
                userId,
                documentId,
                kind,
                title,
                rangeLabel,
                rangeStart,
                rangeEnd,
                payloadJson,
                SAMPLE_PROVIDER,
                SAMPLE_MODEL,
                Timestamp.from(createdAt),
                Timestamp.from(createdAt)
        );
    }

    private void insertCard(
            UUID userId,
            UUID documentId,
            UUID highlightId,
            CardSeed seed,
            Instant due,
            Instant createdAt
    ) {
        String locatorJson = toJson(buildPdfLocator(seed.page(), seed.prefix(), seed.exact(), seed.suffix()));
        jdbcTemplate.update(
                """
                INSERT INTO cards (
                    id, user_id, document_id, highlight_id, type, front, back, origin_quote,
                    locator, due, stability, difficulty, step, elapsed_days, scheduled_days,
                    reps, lapses, state, last_review, is_sample_seed, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, NULL, NULL, 0, 0, 0, 0, 0, 'new', NULL, TRUE, ?, ?)
                """,
                UUID.randomUUID(),
                userId,
                documentId,
                highlightId,
                seed.type(),
                seed.front(),
                seed.back(),
                seed.exact(),
                locatorJson,
                Timestamp.from(due),
                Timestamp.from(createdAt),
                Timestamp.from(createdAt)
        );
    }

    private static Map<String, Object> buildPdfLocator(int page, String prefix, String exact, String suffix) {
        Map<String, Object> quote = new LinkedHashMap<>();
        quote.put("prefix", prefix);
        quote.put("exact", exact);
        quote.put("suffix", suffix);

        Map<String, Object> locator = new LinkedHashMap<>();
        locator.put("kind", "pdf");
        locator.put("page", page);
        locator.put("quote", quote);
        return locator;
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Impossibile serializzare i dati pre-popolati della guida di esempio", ex);
        }
    }

    private static SeedContent italianSeed() {
        HighlightSeed hl1 = new HighlightSeed(
                1,
                "yellow",
                "la fonte originale al centro del tavolo di studio. ",
                "Ogni sottolineatura, nota del Quaderno, risposta dell'assistente AI e flashcard conserva un legame diretto alla pagina esatta del libro o al secondo preciso del video.",
                " Quando ripassi una carta",
                "Principio chiave: nessuna nota o flashcard perde mai il legame alla fonte."
        );

        HighlightSeed hl2 = new HighlightSeed(
                2,
                "green",
                "e la ripetizione spaziata. ",
                "Ancora usa l'algoritmo FSRS (Free Spaced Repetition Scheduler), che stima per ciascuna carta due grandezze: la stabilità della memoria (quanti giorni passeranno prima che la probabilità di ricordo scenda alla soglia scelta) e la difficoltà del concetto.",
                " Dopo ogni risposta",
                "Le due variabili FSRS: stabilità e difficoltà."
        );

        String noteBody = "[p. 2] Sintesi operativa del ciclo Ancora: leggi sul PDF reale [p. 1], trasforma i concetti critici in carte FSRS o verifica la tua comprensione con il Metodo Feynman Inverso [p. 2], e mantieni sempre i tuoi dati portabili con export Anki e Markdown [p. 3].";

        StudioDtos.SummaryPayloadDto summary = new StudioDtos.SummaryPayloadDto(
                "Riassunto della guida (esempio pre-generato)",
                "Ancora riunisce lettura, annotazioni, Studio AI citato e ripasso FSRS attorno alla fonte primaria [p. 1], favorendo il richiamo attivo rispetto alla rilettura passiva [p. 2] senza alcun lock-in sui dati [p. 3].",
                List.of(
                        new StudioDtos.SummaryKeyPointDto(
                                "La fonte resta sempre al centro",
                                "Ogni sottolineatura, nota, risposta dell'AI e flashcard mantiene un collegamento diretto alla pagina esatta del documento o al minuto del video, riapribile con un tocco.",
                                "[p. 1]"
                        ),
                        new StudioDtos.SummaryKeyPointDto(
                                "Richiamo attivo, FSRS e Metodo Feynman Inverso",
                                "Per contrastare la curva dell'oblio di Ebbinghaus, Ancora combina flashcard pianificate con FSRS (stabilità e difficoltà) e verifica Feynman a libro coperto con riscontro citato.",
                                "[p. 2]"
                        ),
                        new StudioDtos.SummaryKeyPointDto(
                                "Formati pesanti, offline vero e zero lock-in",
                                "Supporta PDF fino a 200 MB con OCR integrato, EPUB, playlist YouTube e Progetti multi-sorgente, con export libero in Anki (.apkg/.tsv), Markdown e ZIP GDPR.",
                                "[p. 3]"
                        )
                ),
                List.of(
                        new StudioDtos.SummaryTermDto(
                                "FSRS (Free Spaced Repetition Scheduler)",
                                "Algoritmo di ripetizione spaziata che modella stabilità della memoria e difficoltà di ciascuna carta adattando gli intervalli dopo ogni risposta.",
                                "[p. 2]"
                        ),
                        new StudioDtos.SummaryTermDto(
                                "Metodo Feynman Inverso",
                                "Verifica della comprensione in cui spieghi un concetto con parole tue a libro coperto e confronti imprecisioni ed omissioni direttamente sul testo reale.",
                                "[p. 2]"
                        )
                )
        );

        StudioDtos.FeynmanPayloadDto feynman = new StudioDtos.FeynmanPayloadDto(
                "Verifica Feynman (esempio pre-generato)",
                "Con Ancora posso leggere un PDF e creare flashcard che si ripassano con l'algoritmo FSRS, il quale usa solo la difficoltà per decidere quando rivedere la carta. Posso anche fare riassunti con l'AI.",
                "Hai centrato bene il ruolo del richiamo attivo con FSRS e dell'AI, ma manca la seconda variabile chiave di FSRS (la stabilità della memoria) e due pilastri pratici: le citazioni cliccabili alla fonte e l'export aperto senza lock-in.",
                List.of(
                        new StudioDtos.FeynmanPointDto(
                                "Ripasso attivo con FSRS su PDF reali",
                                "Hai collegato correttamente la lettura del documento alla creazione di flashcard pianificate tramite FSRS.",
                                "[p. 2]"
                        )
                ),
                List.of(
                        new StudioDtos.FeynmanImprecisionDto(
                                "FSRS usa solo la difficoltà per decidere il prossimo ripasso.",
                                "FSRS stima due grandezze per ciascuna carta: la stabilità della memoria (giorni prima che la probabilità di ricordo scenda alla soglia scelta) e la difficoltà del concetto.",
                                "[p. 2]"
                        )
                ),
                List.of(
                        new StudioDtos.FeynmanPointDto(
                                "Ancoraggio diretto alla pagina o al secondo del video",
                                "Non hai citato che ogni sottolineatura, nota, risposta AI e flashcard resta legata al punto esatto della fonte con «Apri nel libro».",
                                "[p. 1]"
                        ),
                        new StudioDtos.FeynmanPointDto(
                                "Portabilità totale dei dati (zero lock-in)",
                                "Manca il riferimento all'esportazione libera in Anki (.apkg/.tsv), Markdown e archivio GDPR ZIP.",
                                "[p. 3]"
                        )
                ),
                List.of(
                        new StudioDtos.StudioProposedCardDto(
                                "qa",
                                "Quali due grandezze stima FSRS per ciascuna flashcard?",
                                "La stabilità della memoria (giorni prima di scendere sotto la ritenzione scelta) e la difficoltà del concetto.",
                                "[p. 2]"
                        ),
                        new StudioDtos.StudioProposedCardDto(
                                "qa",
                                "In quali formati aperti puoi esportare i tuoi dati da Ancora senza lock-in?",
                                "Flashcard in Anki (.apkg o .tsv), note e sottolineature in Markdown (.md) e archivio completo GDPR in ZIP.",
                                "[p. 3]"
                        )
                )
        );

        CardSeed card1 = new CardSeed(
                1,
                "qa",
                "Qual è il principio centrale del flusso di studio in Ancora?",
                "Mantenere la fonte originale al centro: ogni sottolineatura, nota, risposta AI e flashcard conserva un link diretto alla pagina esatta o al secondo del video.",
                "la fonte originale al centro del tavolo di studio. ",
                "Ogni sottolineatura, nota del Quaderno, risposta dell'assistente AI e flashcard conserva un legame diretto alla pagina esatta del libro o al secondo preciso del video.",
                " Quando ripassi una carta"
        );

        CardSeed card2 = new CardSeed(
                2,
                "qa",
                "Quali sono le due variabili che l'algoritmo FSRS stima per ogni carta?",
                "1) La stabilità della memoria (giorni prima che la probabilità di ricordo scenda alla soglia scelta) e 2) la difficoltà del concetto.",
                "e la ripetizione spaziata. ",
                "Ancora usa l'algoritmo FSRS (Free Spaced Repetition Scheduler), che stima per ciascuna carta due grandezze: la stabilità della memoria (quanti giorni passeranno prima che la probabilità di ricordo scenda alla soglia scelta) e la difficoltà del concetto.",
                " Dopo ogni risposta"
        );

        CardSeed card3 = new CardSeed(
                3,
                "cloze",
                "Per evitare il lock-in, Ancora permette di esportare le flashcard in formato {{c1::Anki (.apkg o .tsv)}} e le note in {{c1::Markdown}}.",
                "Anki (.apkg o .tsv) e Markdown (oltre all'archivio GDPR completo in ZIP).",
                "Nessun lock-in: ",
                "in qualsiasi momento puoi scaricare le tue flashcard in formato Anki (.apkg o .tsv), le note in Markdown o l'intero archivio GDPR in formato ZIP dal Profilo.",
                ""
        );

        return new SeedContent(
                hl1,
                hl2,
                noteBody,
                "Riassunto della guida (esempio)",
                "Pagine 1–3 · Esempio",
                summary,
                "Verifica Feynman (esempio)",
                "Pagine 1–3 · Esempio",
                feynman,
                card1,
                card2,
                card3
        );
    }

    private static SeedContent englishSeed() {
        HighlightSeed hl1 = new HighlightSeed(
                1,
                "yellow",
                "keeping your original source at the center. ",
                "Every highlight, Notebook entry, AI answer and flashcard keeps a direct link back to the exact book page or video timestamp.",
                " Weeks later, when reviewing",
                "Core principle: every note and flashcard stays anchored to its exact source passage."
        );

        HighlightSeed hl2 = new HighlightSeed(
                2,
                "green",
                "and spaced repetition. ",
                "Ancora uses the official FSRS (Free Spaced Repetition Scheduler) algorithm, modeling two variables for every card: memory stability (how many days until recall probability drops to your target retention) and concept difficulty.",
                " Each rating",
                "The two FSRS variables: memory stability and concept difficulty."
        );

        String noteBody = "[p. 2] Quick workflow recap: read directly on the source PDF [p. 1], turn key ideas into FSRS cards or test recall with Reverse Feynman [p. 2], and keep full data portability via Anki & Markdown exports [p. 3].";

        StudioDtos.SummaryPayloadDto summary = new StudioDtos.SummaryPayloadDto(
                "Guide Summary (pre-generated example)",
                "Ancora unifies reading, annotations, page-cited Studio AI, and FSRS spaced repetition around the original source [p. 1], favoring active recall over passive rereading [p. 2] with zero data lock-in [p. 3].",
                List.of(
                        new StudioDtos.SummaryKeyPointDto(
                                "The source stays at the center",
                                "Every highlight, note, AI answer, and flashcard links directly back to the exact page or video timestamp via one-click «Open in book».",
                                "[p. 1]"
                        ),
                        new StudioDtos.SummaryKeyPointDto(
                                "Active recall, FSRS, and Reverse Feynman",
                                "To counter Ebbinghaus's forgetting curve, Ancora pairs FSRS spaced repetition (stability + difficulty) with Reverse Feynman active recall against the real text.",
                                "[p. 2]"
                        ),
                        new StudioDtos.SummaryKeyPointDto(
                                "Heavy formats, real offline, and zero lock-in",
                                "Handles 200 MB PDFs with built-in OCR, EPUBs, YouTube playlists, and multi-source Study Projects, with open Anki (.apkg/.tsv), Markdown, and GDPR ZIP exports.",
                                "[p. 3]"
                        )
                ),
                List.of(
                        new StudioDtos.SummaryTermDto(
                                "FSRS (Free Spaced Repetition Scheduler)",
                                "Spaced-repetition algorithm modeling memory stability and concept difficulty for every card, adapting intervals automatically after each rating.",
                                "[p. 2]"
                        ),
                        new StudioDtos.SummaryTermDto(
                                "Reverse Feynman Method",
                                "Active-recall check where you explain a concept in your own words with the page veiled, then inspect imprecisions and omissions against the real source.",
                                "[p. 2]"
                        )
                )
        );

        StudioDtos.FeynmanPayloadDto feynman = new StudioDtos.FeynmanPayloadDto(
                "Reverse Feynman Check (pre-generated example)",
                "With Ancora I can read a PDF and schedule flashcards with FSRS, which only tracks difficulty to pick the next review date. I can also generate AI summaries.",
                "You accurately captured FSRS active recall on real PDFs, but missed FSRS's second core variable (memory stability) plus two key pillars: clickable source links and open exports without lock-in.",
                List.of(
                        new StudioDtos.FeynmanPointDto(
                                "Active recall with FSRS directly on PDFs",
                                "You accurately connected reading source documents with FSRS-scheduled flashcard review.",
                                "[p. 2]"
                        )
                ),
                List.of(
                        new StudioDtos.FeynmanImprecisionDto(
                                "FSRS only tracks difficulty to schedule the next review.",
                                "FSRS models two variables for every card: memory stability (days until recall probability drops to your target retention) and concept difficulty.",
                                "[p. 2]"
                        )
                ),
                List.of(
                        new StudioDtos.FeynmanPointDto(
                                "Direct page & timestamp anchoring",
                                "You omitted that every highlight, note, AI reply, and card keeps a direct clickable jump back to the exact book page or video second.",
                                "[p. 1]"
                        ),
                        new StudioDtos.FeynmanPointDto(
                                "Zero lock-in open exports",
                                "You did not mention exporting flashcards to Anki (.apkg/.tsv), notes to Markdown, or a full GDPR ZIP archive.",
                                "[p. 3]"
                        )
                ),
                List.of(
                        new StudioDtos.StudioProposedCardDto(
                                "qa",
                                "Which two variables does FSRS model for every flashcard?",
                                "Memory stability (days until recall probability drops to target retention) and concept difficulty.",
                                "[p. 2]"
                        ),
                        new StudioDtos.StudioProposedCardDto(
                                "qa",
                                "Which open export formats prevent lock-in in Ancora?",
                                "Anki (.apkg or .tsv) for flashcards, Markdown (.md) for notes/highlights, and a full GDPR ZIP archive.",
                                "[p. 3]"
                        )
                )
        );

        CardSeed card1 = new CardSeed(
                1,
                "qa",
                "What is the core design principle of Ancora's study workflow?",
                "Keep the original source at the center: every highlight, note, AI answer, and flashcard links directly back to the exact book page or video timestamp.",
                "keeping your original source at the center. ",
                "Every highlight, Notebook entry, AI answer and flashcard keeps a direct link back to the exact book page or video timestamp.",
                " Weeks later, when reviewing"
        );

        CardSeed card2 = new CardSeed(
                2,
                "qa",
                "Which two variables does the FSRS algorithm model for each card?",
                "1) Memory stability (days until recall probability drops to your target retention) and 2) concept difficulty.",
                "and spaced repetition. ",
                "Ancora uses the official FSRS (Free Spaced Repetition Scheduler) algorithm, modeling two variables for every card: memory stability (how many days until recall probability drops to your target retention) and concept difficulty.",
                " Each rating"
        );

        CardSeed card3 = new CardSeed(
                3,
                "cloze",
                "To guarantee zero lock-in, Ancora exports flashcards to {{c1::Anki (.apkg or .tsv)}} and notes to {{c1::Markdown}}.",
                "Anki (.apkg or .tsv) and Markdown (plus a full GDPR ZIP archive).",
                "Zero lock-in: ",
                "export your flashcards to Anki (.apkg or .tsv), your notes to Markdown, or a full GDPR ZIP archive anytime from your Profile.",
                ""
        );

        return new SeedContent(
                hl1,
                hl2,
                noteBody,
                "Guide Summary (example)",
                "Pages 1–3 · Example",
                summary,
                "Reverse Feynman Check (example)",
                "Pages 1–3 · Example",
                feynman,
                card1,
                card2,
                card3
        );
    }

    private record HighlightSeed(
            int page,
            String color,
            String prefix,
            String exact,
            String suffix,
            String note
    ) {
    }

    private record CardSeed(
            int page,
            String type,
            String front,
            String back,
            String prefix,
            String exact,
            String suffix
    ) {
    }

    private record SeedContent(
            HighlightSeed highlight1,
            HighlightSeed highlight2,
            String noteBody,
            String summaryTitle,
            String summaryRangeLabel,
            StudioDtos.SummaryPayloadDto summaryPayload,
            String feynmanTitle,
            String feynmanRangeLabel,
            StudioDtos.FeynmanPayloadDto feynmanPayload,
            CardSeed card1,
            CardSeed card2,
            CardSeed card3
    ) {
    }
}
