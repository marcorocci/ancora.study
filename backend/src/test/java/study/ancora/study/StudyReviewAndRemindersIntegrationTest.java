package study.ancora.study;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.containing;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import io.github.openspacedrepetition.Card;
import io.github.openspacedrepetition.Rating;
import io.github.openspacedrepetition.Scheduler;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import study.ancora.account.InactiveAccountService;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class StudyReviewAndRemindersIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());

    static {
        WIREMOCK.start();
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        String base = "http://127.0.0.1:" + WIREMOCK.port();
        registry.add("ancora.mail.mailgun-base-url", () -> base);
        registry.add("ancora.mail.mailgun-domain", () -> "ancora.study");
    }

    @AfterAll
    static void stopWireMock() {
        WIREMOCK.stop();
    }

    private static final String USER_PASS = "PasswordFase6Sicura!";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
    @Autowired
    private DocumentRepository documentRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private RateLimitService rateLimitService;
    @Autowired
    private PushAndReminderService pushAndReminderService;
    @Autowired
    private InactiveAccountService inactiveAccountService;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private ObjectMapper objectMapper;

    @BeforeEach
    void resetState() {
        WIREMOCK.resetAll();
        rateLimitService.resetAll();
    }

    @Test
    void F_50_F_51_F_52_F_53_twentyCardsFromTwoBooksWithSameTagInterleaveAndMatchJavaFsrsDates() throws Exception {
        TestSession user = createAuthenticatedUser("interleave@ancora.study");
        UUID bookA = insertReadyBook(user.userId(), "I promessi sposi", "epub", "ebook");
        UUID bookB = insertReadyBook(user.userId(), "Pride and Prejudice", "pdf", "pdf");

        // Crea il tag condiviso e lo assegna a entrambi i libri
        MvcResult tagRes = mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/tags"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Esame Letteratura\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        UUID tagId = UUID.fromString(objectMapper.readTree(tagRes.getResponse().getContentAsString()).get("id").asText());

        for (UUID docId : List.of(bookA, bookB)) {
            mockMvc.perform(withCsrf(user, put("/api/v1/documents/" + docId + "/tags"))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"tagIds\":[\"" + tagId + "\"]}"))
                    .andExpect(status().isOk());
        }

        // Crea 10 carte QA sul Libro A e 10 carte Cloze sul Libro B (20 carte in tutto)
        for (int i = 1; i <= 10; i++) {
            Map<String, Object> bodyA = Map.of(
                    "documentId", bookA,
                    "type", "qa",
                    "front", "Domanda Manzoni #" + i,
                    "back", "Risposta Manzoni #" + i,
                    "originQuote", "Quel ramo del lago di Como #" + i,
                    "locator", Map.of("kind", "ebook", "cfi", "epubcfi(/6/14!/4/2/" + (i * 2) + ")", "chapterTitle", "Capitolo I")
            );
            mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/cards"))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(bodyA)))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.documentTitle").value("I promessi sposi"))
                    .andExpect(jsonPath("$.locationLabel").value("Capitolo I"));
        }
        for (int i = 1; i <= 10; i++) {
            Map<String, Object> bodyB = Map.of(
                    "documentId", bookB,
                    "type", "cloze",
                    "front", "It is a truth {{c1::universally}} acknowledged #" + i,
                    "back", "universally #" + i,
                    "originQuote", "It is a truth universally acknowledged #" + i,
                    "locator", Map.of("kind", "pdf", "page", i)
            );
            mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/cards"))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(bodyB)))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.documentTitle").value("Pride and Prejudice"))
                    .andExpect(jsonPath("$.locationLabel").value("Pagina " + i));
        }

        // Verifica F-53 ("Fatto quando"): la coda filtrata per tag alterna rigorosamente Libro A e Libro B per tutte le 20 carte
        MvcResult queueRes = mockMvc.perform(get("/api/v1/review/queue")
                        .param("tag", tagId.toString())
                        .param("limit", "50")
                        .cookie(user.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dueTotal").value(20))
                .andExpect(jsonPath("$.documentCount").value(2))
                .andReturn();

        JsonNode items = objectMapper.readTree(queueRes.getResponse().getContentAsString()).get("items");
        assertThat(items).hasSize(20);

        Scheduler referenceScheduler = Scheduler.builder()
                .desiredRetention(0.90)
                .enableFuzzing(false)
                .build();

        for (int i = 0; i < 20; i++) {
            JsonNode cardNode = items.get(i).get("card");
            UUID expectedBook = (i % 2 == 0) ? bookA : bookB;
            assertThat(UUID.fromString(cardNode.get("documentId").asText())).isEqualTo(expectedBook);

            // Ripassa ogni carta con rating ciclico 1..4 e confronta la data con java-fsrs di riferimento (F-52)
            UUID cardId = UUID.fromString(cardNode.get("id").asText());
            int ratingVal = (i % 4) + 1;
            Instant fixedReviewAt = Instant.now().minusSeconds(5).truncatedTo(java.time.temporal.ChronoUnit.MICROS);

            MvcResult revRes = mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/review/" + cardId))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "rating", ratingVal,
                                    "durationMs", 3500,
                                    "reviewedAt", fixedReviewAt.toString()
                            ))))
                    .andExpect(status().isOk())
                    .andReturn();

            JsonNode revJson = objectMapper.readTree(revRes.getResponse().getContentAsString()).get("card");
            Instant actualDue = Instant.parse(revJson.get("due").asText());

            Card refInitial = Card.builder()
                    .cardId(cardId.hashCode())
                    .due(Instant.parse(cardNode.get("due").asText()))
                    .build();
            Rating refRating = FsrsEngine.toFsrsRating(ratingVal);
            Card refAfter = referenceScheduler.reviewCard(refInitial, refRating, fixedReviewAt, 3500).card();

            assertThat(actualDue).isEqualTo(refAfter.getDue());
            assertThat(revJson.get("stability").asDouble()).isEqualTo(refAfter.getStability());
            assertThat(revJson.get("difficulty").asDouble()).isEqualTo(refAfter.getDifficulty());
        }
    }

    @Test
    void F_55_F_05_NF_24_NF_25_reviewStatsOfflineSyncIdlePayloadUnder1KbAndCsvExport() throws Exception {
        TestSession user = createAuthenticatedUser("syncstats@ancora.study");
        UUID docId = insertReadyBook(user.userId(), "Manuale di Economia", "pdf", "pdf");

        UUID offlineCardId = UUID.randomUUID();
        UUID offlineReviewLogId = UUID.randomUUID();
        Instant clientTs = Instant.now().minusSeconds(20);

        // Coda offline NF-25: creazione carta + risposta FSRS inviate in blocco a POST /api/v1/sync
        Map<String, Object> syncBody = Map.of(
                "operations", List.of(
                        Map.of(
                                "opId", "op-card-1",
                                "entity", "card",
                                "action", "upsert",
                                "entityId", offlineCardId,
                                "documentId", docId,
                                "clientUpdatedAt", clientTs.toString(),
                                "payload", Map.of(
                                        "type", "qa",
                                        "front", "Che cos'è l'elasticità della domanda?",
                                        "back", "La variazione percentuale della quantità rispetto al prezzo.",
                                        "originQuote", "L'elasticità misura la sensibilità della domanda.",
                                        "locator", Map.of("kind", "pdf", "page", 12)
                                )
                        ),
                        Map.of(
                                "opId", "op-rev-1",
                                "entity", "review",
                                "action", "submit",
                                "entityId", offlineCardId,
                                "clientUpdatedAt", clientTs.plusSeconds(5).toString(),
                                "payload", Map.of(
                                        "reviewLogId", offlineReviewLogId.toString(),
                                        "rating", 3,
                                        "durationMs", 4100
                                )
                        )
                )
        );

        MvcResult pushRes = mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/sync"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(syncBody)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.appliedOpIds.length()").value(2))
                .andReturn();

        String serverTime = objectMapper.readTree(pushRes.getResponse().getContentAsString())
                .get("serverTime").asText();

        // NF-24: una sincronizzazione incrementale senza novità pesa meno di 1 KB
        MvcResult idleDelta = mockMvc.perform(get("/api/v1/sync")
                        .param("since", Instant.parse(serverTime).plusSeconds(1).toString())
                        .cookie(user.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cards.length()").value(0))
                .andReturn();
        assertThat(idleDelta.getResponse().getContentAsByteArray().length).isLessThan(1024);

        // Statistiche F-55: 30 barre giornaliere e conteggio carte ripassate
        mockMvc.perform(get("/api/v1/review/stats").cookie(user.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCardsCount").value(1))
                .andExpect(jsonPath("$.reviewedLast30Days").value(1))
                .andExpect(jsonPath("$.last30Days.length()").value(30))
                .andExpect(jsonPath("$.byDocument[0].totalCards").value(1));

        // Modifica carta (PATCH) e verifica conteggio cardCount sul dettaglio documento
        mockMvc.perform(withCsrf(user, patch("/api/v1/cards/" + offlineCardId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"back\":\"Rapporto tra variazione % quantità e variazione % prezzo.\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.back").value("Rapporto tra variazione % quantità e variazione % prezzo."));

        mockMvc.perform(get("/api/v1/documents/" + docId).cookie(user.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cardCount").value(1));

        // F-05: esportazione ZIP contiene flashcards.csv popolato
        MvcResult exportRes = mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/me/export")))
                .andExpect(status().isOk())
                .andReturn();
        Map<String, String> zipFiles = readZipEntries(exportRes.getResponse().getContentAsByteArray());
        assertThat(zipFiles.get("flashcards.csv"))
                .contains("Manuale di Economia")
                .contains("Che cos'è l'elasticità della domanda?");

        // Eliminazione logica e pulizia definitiva > 30 giorni (SPEC.md riga 308)
        mockMvc.perform(withCsrf(user, delete("/api/v1/cards/" + offlineCardId)))
                .andExpect(status().isNoContent());

        jdbcTemplate.update(
                "UPDATE cards SET deleted_at = ? WHERE id = ?",
                Timestamp.from(Instant.now().minus(Duration.ofDays(35))),
                offlineCardId
        );
        inactiveAccountService.runDailyMaintenance();
        Long remaining = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM cards WHERE id = ?",
                Long.class,
                offlineCardId
        );
        assertThat(remaining).isZero();
    }

    @Test
    void F_56_F_57_webPushVapidDelivery410CleanupAndOneTapEmailUnsubscribe() throws Exception {
        WIREMOCK.stubFor(post(urlEqualTo("/push/ok")).willReturn(aResponse().withStatus(201)));
        WIREMOCK.stubFor(post(urlEqualTo("/push/gone")).willReturn(aResponse().withStatus(410)));
        WIREMOCK.stubFor(post(urlEqualTo("/v3/ancora.study/messages"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json").withBody("{\"id\":\"msg-1\"}")));

        TestSession user = createAuthenticatedUser("reminders@ancora.study");
        UUID docId = insertReadyBook(user.userId(), "Storia Contemporanea", "pdf", "pdf");

        mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/cards"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", docId,
                                "type", "qa",
                                "front", "Data Congresso di Vienna?",
                                "back", "1814-1815",
                                "locator", Map.of("kind", "pdf", "page", 4)
                        ))))
                .andExpect(status().isCreated());

        mockMvc.perform(get("/api/v1/push/vapid-public-key").cookie(user.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publicKey").isNotEmpty());

        BrowserPushKeys keys1 = generateBrowserPushKeys();
        BrowserPushKeys keys2 = generateBrowserPushKeys();
        String pushBase = "http://127.0.0.1:" + WIREMOCK.port();

        mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/push/subscriptions"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "endpoint", pushBase + "/push/ok",
                                "p256dh", keys1.p256dh(),
                                "auth", keys1.auth(),
                                "userAgent", "Mozilla/5.0 iPhone PWA"
                        ))))
                .andExpect(status().isCreated());

        MvcResult goneSubRes = mockMvc.perform(withCsrf(user, MockMvcRequestBuilders.post("/api/v1/push/subscriptions"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "endpoint", pushBase + "/push/gone",
                                "p256dh", keys2.p256dh(),
                                "auth", keys2.auth()
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID goneSubId = UUID.fromString(objectMapper.readTree(goneSubRes.getResponse().getContentAsString()).get("id").asText());

        // Attiva sia Web Push sia Email con orario 00:00 (già trascorso oggi nel fuso utente)
        mockMvc.perform(withCsrf(user, put("/api/v1/settings"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "timezone", "UTC",
                                "reminderTime", "00:00:00",
                                "reminderPush", true,
                                "reminderEmail", true
                        ))))
                .andExpect(status().isOk());

        int dispatched = pushAndReminderService.dispatchDueReminders();
        assertThat(dispatched).isEqualTo(1);
        // Una seconda esecuzione nello stesso giorno non invia duplicati
        assertThat(pushAndReminderService.dispatchDueReminders()).isZero();

        WIREMOCK.verify(1, postRequestedFor(urlEqualTo("/push/ok"))
                .withHeader("Content-Encoding", equalTo("aes128gcm"))
                .withHeader("Authorization", containing("vapid t=")));
        WIREMOCK.verify(1, postRequestedFor(urlEqualTo("/push/gone")));
        WIREMOCK.verify(1, postRequestedFor(urlEqualTo("/v3/ancora.study/messages")));

        // Il dispositivo che ha risposto 410 Gone è stato rimosso automaticamente (SPEC.md riga 380)
        Long goneRemaining = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM push_subscriptions WHERE id = ?",
                Long.class,
                goneSubId
        );
        assertThat(goneRemaining).isZero();

        // F-57: estrae il token dal corpo dell'email inviata e verifica disattivazione in 1 tocco SENZA login
        String mailBody = WIREMOCK.findAll(postRequestedFor(urlEqualTo("/v3/ancora.study/messages")))
                .getFirst().getBodyAsString();
        String decodedForm = java.net.URLDecoder.decode(mailBody, StandardCharsets.UTF_8);
        Matcher m = Pattern.compile("unsubscribe-reminders\\?token=([A-Za-z0-9\\-_\\.]+)").matcher(decodedForm);
        assertThat(m.find()).isTrue();
        String unsubToken = m.group(1);

        mockMvc.perform(get("/api/v1/reminders/unsubscribe").param("token", unsubToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unsubscribed").value(true));

        UserSettingsEntity updatedSettings = settingsRepository.findById(user.userId()).orElseThrow();
        assertThat(updatedSettings.isReminderEmail()).isFalse();
    }

    static Stream<Arguments> studyIsolationCases() {
        return Stream.of(
                Arguments.of("GET_CARDS_BY_DOC"),
                Arguments.of("GET_CARDS_BY_TAG"),
                Arguments.of("PATCH_CARD"),
                Arguments.of("DELETE_CARD"),
                Arguments.of("REVIEW_CARD"),
                Arguments.of("QUEUE_BY_DOC"),
                Arguments.of("QUEUE_BY_TAG"),
                Arguments.of("STATS_BY_TAG"),
                Arguments.of("DELETE_PUSH_SUB")
        );
    }

    @ParameterizedTest
    @MethodSource("studyIsolationCases")
    void multiUserIsolationReturns404OnAllStudyEndpoints(String scenario) throws Exception {
        TestSession userA = createAuthenticatedUser("owner-" + scenario.toLowerCase() + "@ancora.study");
        TestSession userB = createAuthenticatedUser("intruder-" + scenario.toLowerCase() + "@ancora.study");

        UUID docA = insertReadyBook(userA.userId(), "Libro Privato A", "pdf", "pdf");

        MvcResult tagRes = mockMvc.perform(withCsrf(userA, MockMvcRequestBuilders.post("/api/v1/tags"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"TagPrivato\"}"))
                .andExpect(status().isCreated())
                .andReturn();
        UUID tagA = UUID.fromString(objectMapper.readTree(tagRes.getResponse().getContentAsString()).get("id").asText());

        MvcResult cardRes = mockMvc.perform(withCsrf(userA, MockMvcRequestBuilders.post("/api/v1/cards"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "documentId", docA,
                                "type", "qa",
                                "front", "Domanda segreta?",
                                "back", "Risposta segreta",
                                "locator", Map.of("kind", "pdf", "page", 1)
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID cardA = UUID.fromString(objectMapper.readTree(cardRes.getResponse().getContentAsString()).get("id").asText());

        BrowserPushKeys pushKeys = generateBrowserPushKeys();
        MvcResult subRes = mockMvc.perform(withCsrf(userA, MockMvcRequestBuilders.post("/api/v1/push/subscriptions"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "endpoint", "https://push.example.com/sub/" + UUID.randomUUID(),
                                "p256dh", pushKeys.p256dh(),
                                "auth", pushKeys.auth()
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        UUID subA = UUID.fromString(objectMapper.readTree(subRes.getResponse().getContentAsString()).get("id").asText());

        switch (scenario) {
            case "GET_CARDS_BY_DOC" -> mockMvc.perform(get("/api/v1/cards")
                            .param("document", docA.toString())
                            .cookie(userB.sessionCookie()))
                    .andExpect(status().isNotFound());
            case "GET_CARDS_BY_TAG" -> mockMvc.perform(get("/api/v1/cards")
                            .param("tag", tagA.toString())
                            .cookie(userB.sessionCookie()))
                    .andExpect(status().isNotFound());
            case "PATCH_CARD" -> mockMvc.perform(withCsrf(userB, patch("/api/v1/cards/" + cardA))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"front\":\"Manomissione\"}"))
                    .andExpect(status().isNotFound());
            case "DELETE_CARD" -> mockMvc.perform(withCsrf(userB, delete("/api/v1/cards/" + cardA)))
                    .andExpect(status().isNotFound());
            case "REVIEW_CARD" -> mockMvc.perform(withCsrf(userB, MockMvcRequestBuilders.post("/api/v1/review/" + cardA))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"rating\":3,\"durationMs\":1000}"))
                    .andExpect(status().isNotFound());
            case "QUEUE_BY_DOC" -> mockMvc.perform(get("/api/v1/review/queue")
                            .param("document", docA.toString())
                            .cookie(userB.sessionCookie()))
                    .andExpect(status().isNotFound());
            case "QUEUE_BY_TAG" -> mockMvc.perform(get("/api/v1/review/queue")
                            .param("tag", tagA.toString())
                            .cookie(userB.sessionCookie()))
                    .andExpect(status().isNotFound());
            case "STATS_BY_TAG" -> mockMvc.perform(get("/api/v1/review/stats")
                            .param("tag", tagA.toString())
                            .cookie(userB.sessionCookie()))
                    .andExpect(status().isNotFound());
            case "DELETE_PUSH_SUB" -> mockMvc.perform(withCsrf(userB, delete("/api/v1/push/subscriptions/" + subA)))
                    .andExpect(status().isNotFound());
            default -> throw new IllegalArgumentException(scenario);
        }
    }

    // --- Helpers ---

    private record TestSession(UUID userId, Cookie sessionCookie, Cookie csrfCookie) {
    }

    private record BrowserPushKeys(String p256dh, String auth) {
    }

    private TestSession createAuthenticatedUser(String email) throws Exception {
        Instant now = Instant.now();
        UserEntity u = new UserEntity();
        u.setId(UUID.randomUUID());
        u.setEmail(email);
        u.setPasswordHash(passwordEncoder.encode(USER_PASS));
        u.setEmailVerifiedAt(now);
        u.setAgeConfirmedAt(now);
        u.setTermsAcceptedAt(now);
        u.setLocale("it");
        u.setRole("user");
        u.setStatus("active");
        u.setPlan("free");
        u.setLastActiveAt(now);
        u.setCreatedAt(now);
        u.setUpdatedAt(now);
        userRepository.save(u);

        UserSettingsEntity s = new UserSettingsEntity();
        s.setUserId(u.getId());
        s.setReminderTime(LocalTime.of(20, 30));
        s.setUpdatedAt(now);
        settingsRepository.save(s);

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie csrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(csrfCookie).isNotNull();

        MvcResult loginRes = mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/auth/login")
                        .cookie(csrfCookie)
                        .header("X-XSRF-TOKEN", csrfCookie.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "email", email,
                                "password", USER_PASS
                        ))))
                .andExpect(status().isOk())
                .andReturn();

        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        assertThat(sessionCookie).isNotNull();
        Cookie updatedCsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        return new TestSession(u.getId(), sessionCookie, updatedCsrf != null ? updatedCsrf : csrfCookie);
    }

    private MockHttpServletRequestBuilder withCsrf(TestSession s, MockHttpServletRequestBuilder builder) {
        return builder
                .cookie(s.sessionCookie(), s.csrfCookie())
                .header("X-XSRF-TOKEN", s.csrfCookie().getValue());
    }

    private UUID insertReadyBook(UUID userId, String title, String origFmt, String renderKind) {
        Instant now = Instant.now();
        DocumentEntity d = new DocumentEntity();
        d.setId(UUID.randomUUID());
        d.setUserId(userId);
        d.setTitle(title);
        d.setAuthor("Autore Test");
        d.setLanguage("it");
        d.setSearchConfig("italian");
        d.setOriginalFormat(origFmt);
        d.setRenderKind(renderKind);
        d.setOriginalKey("users/" + userId + "/orig/" + UUID.randomUUID());
        d.setRenderKey("users/" + userId + "/render/" + UUID.randomUUID());
        d.setSizeBytes(4096L);
        d.setPageCount(20);
        d.setStatus("ready");
        d.setTranscriptStatus("none");
        d.setCreatedAt(now);
        d.setUpdatedAt(now);
        documentRepository.save(d);
        return d.getId();
    }

    private static BrowserPushKeys generateBrowserPushKeys() throws Exception {
        AlgorithmParameters params = AlgorithmParameters.getInstance("EC");
        params.init(new ECGenParameterSpec("secp256r1"));
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(params.getParameterSpec(ECParameterSpec.class));
        KeyPair kp = kpg.generateKeyPair();
        ECPublicKey pub = (ECPublicKey) kp.getPublic();
        byte[] x = toFixed32(pub.getW().getAffineX().toByteArray());
        byte[] y = toFixed32(pub.getW().getAffineY().toByteArray());
        byte[] raw65 = new byte[65];
        raw65[0] = 0x04;
        System.arraycopy(x, 0, raw65, 1, 32);
        System.arraycopy(y, 0, raw65, 33, 32);

        byte[] auth = new byte[16];
        new SecureRandom().nextBytes(auth);
        return new BrowserPushKeys(
                Base64.getUrlEncoder().withoutPadding().encodeToString(raw65),
                Base64.getUrlEncoder().withoutPadding().encodeToString(auth)
        );
    }

    private static byte[] toFixed32(byte[] raw) {
        if (raw.length == 32) {
            return raw;
        }
        if (raw.length > 32) {
            return Arrays.copyOfRange(raw, raw.length - 32, raw.length);
        }
        byte[] out = new byte[32];
        System.arraycopy(raw, 0, out, 32 - raw.length, raw.length);
        return out;
    }

    private static Map<String, String> readZipEntries(byte[] zipBytes) throws Exception {
        Map<String, String> map = new HashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                map.put(entry.getName(), new String(zis.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        return map;
    }
}
