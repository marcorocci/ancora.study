package study.ancora.media;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.containing;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.client.WireMock;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.Container.ExecResult;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import study.ancora.account.OAuthAccountRepository;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.pipeline.DocumentJobWorker;

/**
 * Test d'integrazione completi della Fase 7 — Video e audio (PostgreSQL 17 + Garage S3 + ffmpeg/ffprobe + WireMock):
 * F-70..F-80, F-35 (ricerca trascrizioni), NF-05, NF-12, NF-13, NF-14, NF-24, NF-27, NF-34, NF-45
 * e isolamento 404 tra utenti su tutti gli endpoint media.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
@ExtendWith(OutputCaptureExtension.class)
class MediaPipelineAndYouTubeIntegrationTest {

    private static final String GARAGE_TOML = """
            metadata_dir = "/var/lib/garage/meta"
            data_dir = "/var/lib/garage/data"
            db_engine = "sqlite"
            replication_factor = 1
            rpc_bind_addr = "[::]:3901"
            rpc_public_addr = "127.0.0.1:3901"
            rpc_secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

            [s3_api]
            s3_region = "garage"
            api_bind_addr = "[::]:3900"
            root_domain = ".s3.garage.localhost"

            [admin]
            api_bind_addr = "[::]:3903"
            admin_token = "test-admin-token"
            """;

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    )
            .withDatabaseName("ancora_media_test")
            .withUsername("ancora")
            .withPassword("ancora_test_pw");

    @Container
    @SuppressWarnings("resource")
    static final GenericContainer<?> GARAGE = new GenericContainer<>(
            DockerImageName.parse("dxflrs/garage:v1.0.1")
    )
            .withCopyToContainer(Transferable.of(GARAGE_TOML), "/etc/garage.toml")
            .withExposedPorts(3900, 3903)
            .waitingFor(Wait.forListeningPorts(3900, 3903));

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.wireMockConfig().dynamicPort());

    private static String garageAccessKey;
    private static String garageSecretKey;

    static {
        WIREMOCK.start();
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        initGarageOnce();
        String s3Endpoint = "http://" + GARAGE.getHost() + ":" + GARAGE.getMappedPort(3900);
        String wm = "http://127.0.0.1:" + WIREMOCK.port();

        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("ancora.storage.endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.public-endpoint", () -> s3Endpoint);
        registry.add("ancora.storage.region", () -> "garage");
        registry.add("ancora.storage.bucket", () -> "ancora-media-bucket");
        registry.add("ancora.storage.access-key", () -> garageAccessKey);
        registry.add("ancora.storage.secret-key", () -> garageSecretKey);
        registry.add("ancora.storage.path-style-access", () -> "true");
        registry.add("ancora.google.client-id", () -> "test-google-client-id");
        registry.add("ancora.google.client-secret", () -> "test-google-client-secret");
        registry.add("ancora.google.token-url", () -> wm + "/oauth2/token");
        registry.add("ancora.media.google-revoke-url", () -> wm + "/oauth2/revoke");
        registry.add("ancora.media.youtube-api-base-url", () -> wm + "/youtube/v3");
        registry.add("ancora.media.youtube-oembed-url", () -> wm + "/oembed");
        registry.add("ancora.ai.openai-base-url", () -> wm + "/openai/v1");
        registry.add("ancora.media.transcribe-chunk-seconds", () -> "5");
        registry.add("ancora.media.transcribe-cost-per-minute-usd", () -> "0.0045");
        registry.add("ancora.media.allow-local-media-urls", () -> "true");
        registry.add("ancora.ratelimit.upload-capacity", () -> "200");
        registry.add("ancora.ratelimit.ai-capacity", () -> "200");
        registry.add("ancora.billing.pro-ai.openai-api-key", () -> PRO_MASTER_OPENAI_KEY);
    }

    private static final String PRO_MASTER_OPENAI_KEY = "sk-proj-MasterServerKeyFase15Transcribe7766";

    @AfterAll
    static void tearDownWireMock() {
        WIREMOCK.stop();
    }

    private static final String USER_PASS = "PasswordFase7Sicura!";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UserSettingsRepository settingsRepository;
    @Autowired
    private OAuthAccountRepository oauthRepository;
    @Autowired
    private DocumentRepository documentRepository;
    @Autowired
    private DocumentJobWorker jobWorker;
    @Autowired
    private RateLimitService rateLimitService;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private MediaTranscriptService mediaTranscriptService;
    @Autowired
    private study.ancora.billing.BillingEntitlementService entitlementService;

    private final HttpClient httpClient = HttpClient.newHttpClient();

    @BeforeEach
    void resetState() {
        WIREMOCK.resetAll();
        rateLimitService.resetAll();
        jdbcTemplate.execute("DELETE FROM jobs");
        jdbcTemplate.execute("DELETE FROM documents");
        jdbcTemplate.execute("DELETE FROM users");
    }

    @Test
    void F_72_preUploadLimitsRejectOver2GbOver2HoursAndVideoQuotaExceededBeforeStartingUpload() throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("limiti-video@ancora.study");

        // 1. Oltre 2 GB -> 413 prima dell'avvio
        mockMvc.perform(withSession(auth, post("/api/v1/uploads")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "filename": "lezione-enorme.mp4",
                                  "sizeBytes": 2500000000,
                                  "contentType": "video/mp4"
                                }
                                """)))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value("file-too-large"));

        // 2. Oltre 2 ore (7201 s) -> 400 prima dell'avvio
        mockMvc.perform(withSession(auth, post("/api/v1/uploads")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "filename": "maratona.mp3",
                                  "sizeBytes": 50000000,
                                  "durationSeconds": 7201
                                }
                                """)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("media-too-long"));

        // 3. Quota video Free (5 GB) superata -> 400 prima dell'avvio, mentre la quota documenti resta separata
        UserEntity u = userRepository.findById(auth.userId()).orElseThrow();
        u.setVideoUsedBytes(5L * 1024 * 1024 * 1024 - 1024);
        userRepository.save(u);

        mockMvc.perform(withSession(auth, post("/api/v1/uploads")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "filename": "extra.mp4",
                                  "sizeBytes": 100000
                                }
                                """)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("video-quota-exceeded"));
    }

    @Test
    void F_72_F_77_F_80_NF_27_uploadVideoExtractsOpusFallbackToOriginalUntil480pReadyAndSupportsRangeRequests()
            throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("pipeline-video@ancora.study");
        byte[] mp4Bytes = Files.readAllBytes(resolveTestdataMedia("lezione-campione.mp4"));

        UUID docId = uploadMultipartMedia(auth, "lezione-campione.mp4", "video/mp4", mp4Bytes, null, null);

        // Esegue solo il primo job (PROCESS_MEDIA: ffprobe + Opus 48 kbps + copertina WebP, accoda TRANSCODE_VIDEO_LOW)
        assertThat(jobWorker.processNextAvailableJob()).isTrue();

        MvcResult detailBeforeLow = mockMvc.perform(withSession(auth, get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"))
                .andExpect(jsonPath("$.renderKind").value("media"))
                .andExpect(jsonPath("$.hasAudioTrack").value(true))
                .andExpect(jsonPath("$.hasLowVideo").value(false))
                .andReturn();
        JsonNode docNode = objectMapper.readTree(detailBeforeLow.getResponse().getContentAsString());
        assertThat(docNode.get("durationMs").asLong()).isBetween(9_000L, 11_000L);

        // F-80: Finché la versione 480p non è pronta si riproduce l'originale!
        MvcResult fallbackRes = mockMvc.perform(withSession(auth,
                        get("/api/v1/media/" + docId + "/content")
                                .param("variant", "low")
                                .param("redirect", "false")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resolvedVariant").value("original"))
                .andReturn();

        // Ora il worker esegue TRANSCODE_VIDEO_LOW (480p H.264 +faststart)
        assertThat(jobWorker.processNextAvailableJob()).isTrue();

        MvcResult lowRes = mockMvc.perform(withSession(auth,
                        get("/api/v1/media/" + docId + "/content")
                                .param("variant", "low")
                                .param("redirect", "false")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resolvedVariant").value("low"))
                .andReturn();
        String lowSignedUrl = objectMapper.readTree(lowRes.getResponse().getContentAsString()).get("url").asText();

        // Verifica redirect 302 per variant=audio (Opus ~48 kbps, F-77)
        MvcResult audioRedirect = mockMvc.perform(withSession(auth,
                        get("/api/v1/media/" + docId + "/content").param("variant", "audio")))
                .andExpect(status().isFound())
                .andExpect(header().exists("Location"))
                .andReturn();
        String audioSignedUrl = audioRedirect.getResponse().getHeader("Location");
        assertThat(audioSignedUrl).isNotBlank();

        // NF-27: Range request HTTP 206 Partial Content sia su video 480p sia su traccia Opus
        HttpResponse<byte[]> rangeVideo = httpClient.send(
                HttpRequest.newBuilder(URI.create(lowSignedUrl)).header("Range", "bytes=0-255").GET().build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(rangeVideo.statusCode()).isEqualTo(206);
        assertThat(rangeVideo.body()).hasSize(256);

        HttpResponse<byte[]> rangeAudio = httpClient.send(
                HttpRequest.newBuilder(URI.create(audioSignedUrl)).header("Range", "bytes=0-127").GET().build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertThat(rangeAudio.statusCode()).isEqualTo(206);
        assertThat(rangeAudio.body()).hasSize(128);

        // Eliminazione libera la quota video separata
        assertThat(userRepository.findById(auth.userId()).orElseThrow().getVideoUsedBytes())
                .isEqualTo(mp4Bytes.length);
        mockMvc.perform(withSession(auth, delete("/api/v1/documents/" + docId)))
                .andExpect(status().isNoContent());
        assertThat(userRepository.findById(auth.userId()).orElseThrow().getVideoUsedBytes()).isZero();
    }

    @Test
    void F_73_F_74_F_75_F_35_NF_12_NF_13_subtitlesSkipAiAndGptTranscribeChunkedEstimateConsentSearchAndLogPrivacy(
            CapturedOutput capturedLogs
    ) throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("trascrizione@ancora.study");
        byte[] oggBytes = Files.readAllBytes(resolveTestdataMedia("audio-campione.ogg"));
        String srtContent = Files.readString(resolveTestdataMedia("sottotitoli-lezione.srt"));

        // 1. F-73: Caricamento con sottotitoli .srt abbinati -> trascrizione pronta senza chiamare OpenAI
        UUID withSubsId = uploadMultipartMedia(
                auth,
                "lezione-con-sottotitoli.ogg",
                "audio/ogg",
                oggBytes,
                "sottotitoli-lezione.srt",
                srtContent
        );
        while (jobWorker.processNextAvailableJob()) {
            // Elabora media
        }
        mockMvc.perform(withSession(auth, get("/api/v1/media/" + withSubsId + "/transcript")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andExpect(jsonPath("$.transcriptSource").value("subtitle_file"))
                .andExpect(jsonPath("$.totalSegments").value(3));

        // 2. F-75: Nuovo file senza sottotitoli e senza chiave OpenAI -> dryRun segnala hasOpenAiKey=false e avvio bloccato
        UUID lectureId = uploadMultipartMedia(auth, "lezione-economia.ogg", "audio/ogg", oggBytes, null, null);
        while (jobWorker.processNextAvailableJob()) {
        }

        // Simuliamo anche durata di 1 ora (3.600.000 ms) per verificare la stima costo 0,0045 $/min * 60 = 0,2700 $
        DocumentEntity doc = documentRepository.findById(lectureId).orElseThrow();
        doc.setDurationMs(3_600_000L);
        documentRepository.save(doc);

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + lectureId + "/transcribe")
                        .param("dryRun", "true")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasOpenAiKey").value(false))
                .andExpect(jsonPath("$.consentGranted").value(false))
                .andExpect(jsonPath("$.estimatedCostUsd").value(0.27));

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + lectureId + "/transcribe")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"consentConfirmed\":true}")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("openai-key-required"));

        // Ripristina la durata reale (~10 s -> 2 pezzi da 5 s) e salva una chiave OpenAI verificata
        doc.setDurationMs(10_000L);
        documentRepository.save(doc);

        String secretOpenAiKey = "sk-proj-SegretoOpenAiFase7NonLoggare9988";
        WIREMOCK.stubFor(WireMock.get(urlEqualTo("/openai/v1/models"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":[{\"id\":\"gpt-4o-mini\"}]}")));

        mockMvc.perform(withSession(auth, put("/api/v1/ai/keys/openai")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"apiKey\":\"" + secretOpenAiKey + "\"}")))
                .andExpect(status().isOk());

        // 3. NF-13: Prima trascrizione senza consenso esplicito -> 428 Precondition Required
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + lectureId + "/transcribe")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"consentConfirmed\":false}")))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("transcription-consent-required"));

        // Stub OpenAI /audio/transcriptions per i 2 pezzi da 5 secondi
        String secretPhrase = "Lo studio dell'equilibrio economico richiede attenzione costante";
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/openai/v1/audio/transcriptions"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "segments": [
                                    { "start": 0.0, "end": 2.4, "text": "%s." },
                                    { "start": 2.4, "end": 4.9, "text": "Gli studenti hanno studiato la curva di domanda." }
                                  ]
                                }
                                """.formatted(secretPhrase))));

        // Avvio con consenso esplicito confermato (NF-13 + F-74)
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + lectureId + "/transcribe")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"consentConfirmed\":true}")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.transcriptStatus").value("pending"))
                .andExpect(jsonPath("$.consentGranted").value(true));

        assertThat(jobWorker.processNextAvailableJob()).isTrue();
        WIREMOCK.verify(2, postRequestedFor(urlEqualTo("/openai/v1/audio/transcriptions")));

        // Verifica segmenti riallineati tra il 1° pezzo (0..5s) e il 2° pezzo (5..10s)
        MvcResult transcriptRes = mockMvc.perform(withSession(auth,
                        get("/api/v1/media/" + lectureId + "/transcript")
                                .param("fromMs", "0")
                                .param("toMs", "10000")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andExpect(jsonPath("$.transcriptSource").value("gpt_transcribe"))
                .andExpect(jsonPath("$.totalSegments").value(4))
                .andReturn();
        JsonNode segs = objectMapper.readTree(transcriptRes.getResponse().getContentAsString()).get("segments");
        assertThat(segs.get(0).get("startMs").asLong()).isEqualTo(0L);
        assertThat(segs.get(2).get("startMs").asLong()).isEqualTo(5_000L);

        // F-35 + NF-34: Ricerca globale trova il segmento in italiano tramite stemming ("studiare" -> "studio"/"studiato")
        mockMvc.perform(withSession(auth, get("/api/v1/search").param("q", "studiare")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcripts.length()").value(4));

        // Registro ai_requests con action='transcribe' e audio_seconds=10 senza testo (NF-12)
        Integer loggedAudioSec = jdbcTemplate.queryForObject(
                "SELECT audio_seconds FROM ai_requests WHERE user_id = ? AND action = 'transcribe'",
                Integer.class,
                auth.userId()
        );
        assertThat(loggedAudioSec).isEqualTo(10);

        // NF-04 & NF-12: Né la chiave OpenAI né il testo trascritto compaiono nei log
        assertThat(capturedLogs.getAll()).doesNotContain(secretOpenAiKey);
        assertThat(capturedLogs.getAll()).doesNotContain(secretPhrase);
    }

    @Test
    void Fase15_proUserWithoutOpenAiKeyTranscribesWithIncludedMinutesAndSettlesReservation(
            CapturedOutput capturedLogs
    ) throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("pro-trascrizione@ancora.study");
        byte[] oggBytes = Files.readAllBytes(resolveTestdataMedia("audio-campione.ogg"));
        UUID lectureId = uploadMultipartMedia(auth, "lezione-pro.ogg", "audio/ogg", oggBytes, null, null);
        while (jobWorker.processNextAvailableJob()) {
            // Elabora media
        }
        entitlementService.grantAdminPlan(auth.userId(), null, "Fase 15 trascrizione inclusa");

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + lectureId + "/transcribe").param("dryRun", "true")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasOpenAiKey").value(false))
                .andExpect(jsonPath("$.canUseProCredits").value(true))
                .andExpect(jsonPath("$.billingSource").value("pro_included"))
                .andExpect(jsonPath("$.proMinutesRemaining").value(180));

        // NF-13: il consenso esplicito resta obbligatorio anche con i crediti Pro
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + lectureId + "/transcribe")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"consentConfirmed\":false}")))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("transcription-consent-required"));
        Integer openBeforeConsent = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM pro_ai_reservations WHERE user_id = ?", Integer.class, auth.userId());
        assertThat(openBeforeConsent).isZero();

        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/openai/v1/audio/transcriptions"))
                .withHeader("Authorization", com.github.tomakehurst.wiremock.client.WireMock.equalTo("Bearer " + PRO_MASTER_OPENAI_KEY))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"segments\":[{\"start\":0.0,\"end\":4.5,\"text\":\"Lezione inclusa nel Pro.\"}]}")));

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + lectureId + "/transcribe")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"consentConfirmed\":true}")))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.transcriptStatus").value("pending"))
                .andExpect(jsonPath("$.billingSource").value("pro_included"));

        Integer openWithJob = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM pro_ai_reservations WHERE user_id = ? AND status = 'open' AND job_id IS NOT NULL",
                Integer.class, auth.userId());
        assertThat(openWithJob).isEqualTo(1);

        assertThat(jobWorker.processNextAvailableJob()).isTrue();
        long durationMs = documentRepository.findById(lectureId).orElseThrow().getDurationMs();
        int expectedSeconds = (int) Math.max(1L, Math.round(durationMs / 1000.0));
        int allTranscribeCalls = WIREMOCK.findAll(postRequestedFor(urlEqualTo("/openai/v1/audio/transcriptions"))).size();
        assertThat(allTranscribeCalls).isGreaterThanOrEqualTo(2);
        // Ogni pezzo audio è stato inviato con la chiave master server, mai con chiavi utente
        WIREMOCK.verify(allTranscribeCalls, postRequestedFor(urlEqualTo("/openai/v1/audio/transcriptions"))
                .withHeader("Authorization", com.github.tomakehurst.wiremock.client.WireMock.equalTo("Bearer " + PRO_MASTER_OPENAI_KEY)));

        mockMvc.perform(withSession(auth, get("/api/v1/media/" + lectureId + "/transcript")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andExpect(jsonPath("$.transcriptSource").value("gpt_transcribe"));

        Map<String, Object> logged = jdbcTemplate.queryForMap(
                "SELECT billing_source, estimated_cost_micros, status FROM ai_requests WHERE user_id = ? AND action = 'transcribe'",
                auth.userId());
        assertThat(logged.get("billing_source")).isEqualTo("pro_included");
        assertThat(logged.get("status")).isEqualTo("succeeded");
        assertThat(((Number) logged.get("estimated_cost_micros")).longValue()).isPositive();

        Map<String, Object> cycle = jdbcTemplate.queryForMap(
                "SELECT transcribe_seconds_used, transcribe_seconds_reserved, reserved_micros FROM pro_ai_credit_cycles WHERE user_id = ?",
                auth.userId());
        assertThat(((Number) cycle.get("transcribe_seconds_used")).intValue()).isEqualTo(expectedSeconds);
        assertThat(((Number) cycle.get("transcribe_seconds_reserved")).intValue()).isZero();
        assertThat(((Number) cycle.get("reserved_micros")).longValue()).isZero();
        assertThat(capturedLogs.getAll()).doesNotContain(PRO_MASTER_OPENAI_KEY);
    }

    @Test
    void F_70_F_71_F_78_F_79_NF_14_youtubeOwnCaptionsAiChaptersFlashcardAtSecondAndTokenRevoke() throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("youtube-prof@ancora.study");

        // 1. Avvia collegamento incrementale canale YouTube (POST /integrations/youtube)
        MvcResult startRes = mockMvc.perform(withSession(auth, post("/api/v1/integrations/youtube")))
                .andExpect(status().isOk())
                .andReturn();
        String authUrl = objectMapper.readTree(startRes.getResponse().getContentAsString())
                .get("authorizationUrl").asText();
        String state = extractQueryParam(authUrl, "state");

        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/oauth2/token"))
                .withRequestBody(containing("grant_type=authorization_code"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "access_token": "yt-access-token-1",
                                  "refresh_token": "yt-refresh-secret-token-xyz"
                                }
                                """)));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/channels"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "items": [{
                                    "id": "UC_MARCO_OWN_CH",
                                    "snippet": { "title": "Canale Universitario Marco" }
                                  }]
                                }
                                """)));

        mockMvc.perform(withSession(auth, get("/api/v1/integrations/youtube/callback")
                        .param("code", "google-code-123")
                        .param("state", state)))
                .andExpect(status().isFound());

        mockMvc.perform(withSession(auth, get("/api/v1/me")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.youtubeLinked").value(true))
                .andExpect(jsonPath("$.youtubeChannelTitle").value("Canale Universitario Marco"));

        // 2. Aggiunge un video PROPRIO su YouTube -> scarica capitoli da descrizione + sottotitoli ufficiali (F-70, F-71, F-79)
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/oauth2/token"))
                .withRequestBody(containing("grant_type=refresh_token"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"access_token\":\"yt-refreshed-access\"}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/videos"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "items": [{
                                    "id": "dQw4w9WgXcQ",
                                    "snippet": {
                                      "title": "Lezione 3 · Domanda e offerta",
                                      "channelId": "UC_MARCO_OWN_CH",
                                      "channelTitle": "Canale Universitario Marco",
                                      "description": "00:00 Introduzione\\n13:14 L'equilibrio di mercato"
                                    },
                                    "contentDetails": { "duration": "PT48M12S" }
                                  }]
                                }
                                """)));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[{\"id\":\"cap-it-1\"}]}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions/cap-it-1"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "text/vtt")
                        .withBody("""
                                WEBVTT

                                13:14.000 --> 13:22.000
                                Questo punto, dove la quantità domandata è uguale a quella offerta, si chiama equilibrio di mercato.
                                """)));

        MvcResult addYtRes = mockMvc.perform(withSession(auth, post("/api/v1/media/youtube")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\":\"https://www.youtube.com/watch?v=dQw4w9WgXcQ\"}")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.mediaSource").value("youtube"))
                .andExpect(jsonPath("$.youtubeVideoId").value("dQw4w9WgXcQ"))
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andExpect(jsonPath("$.transcriptSource").value("youtube_oauth"))
                .andReturn();
        String ytDocId = objectMapper.readTree(addYtRes.getResponse().getContentAsString()).get("id").asText();

        mockMvc.perform(withSession(auth, get("/api/v1/media/" + ytDocId + "/chapters")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.chapters.length()").value(2))
                .andExpect(jsonPath("$.chapters[1].title").value("L'equilibrio di mercato"));

        // 3. F-78: Sottolineatura e flashcard ancorate al minutaggio (start_ms = 794000 -> 13:14)
        MvcResult hlRes = mockMvc.perform(withSession(auth, post("/api/v1/highlights")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "documentId": "%s",
                                  "color": "yellow",
                                  "quote": "dove la quantità domandata è uguale a quella offerta, si chiama equilibrio di mercato",
                                  "locator": {
                                    "kind": "media",
                                    "start_ms": 794000,
                                    "end_ms": 802000,
                                    "quote": "dove la quantità domandata è uguale a quella offerta, si chiama equilibrio di mercato"
                                  }
                                }
                                """.formatted(ytDocId))))
                .andExpect(status().isCreated())
                .andReturn();
        String hlId = objectMapper.readTree(hlRes.getResponse().getContentAsString()).get("id").asText();

        MvcResult cardRes = mockMvc.perform(withSession(auth, post("/api/v1/cards")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "documentId": "%s",
                                  "highlightId": "%s",
                                  "type": "qa",
                                  "front": "Che cos'è l'equilibrio di mercato?",
                                  "back": "Il punto in cui quantità domandata e offerta coincidono.",
                                  "originQuote": "dove la quantità domandata è uguale a quella offerta, si chiama equilibrio di mercato",
                                  "locator": {
                                    "kind": "media",
                                    "start_ms": 794000,
                                    "end_ms": 802000
                                  }
                                }
                                """.formatted(ytDocId, hlId))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.locationLabel").value("13:14"))
                .andExpect(jsonPath("$.locator.start_ms").value(794000))
                .andReturn();
        String cardId = objectMapper.readTree(cardRes.getResponse().getContentAsString()).get("id").asText();

        mockMvc.perform(withSession(auth, post("/api/v1/review/" + cardId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"rating\":3,\"durationMs\":4200}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.card.locator.start_ms").value(794000));

        // 4. F-79: Proposta capitoli dall'AI sulla trascrizione
        WIREMOCK.stubFor(WireMock.get(urlEqualTo("/openai/v1/models"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"data\":[{\"id\":\"gpt-4o-mini\"}]}")));
        mockMvc.perform(withSession(auth, put("/api/v1/ai/keys/openai")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"apiKey\":\"sk-proj-capitoli-test-1234\"}")))
                .andExpect(status().isOk());

        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/openai/v1/chat/completions"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "text/event-stream")
                        .withBody("""
                                data: {"choices":[{"delta":{"content":"{\\"chapters\\":[{\\"startMs\\":0,\\"title\\":\\"Domanda\\",\\"summary\\":\\"Concetti base.\\"},{\\"startMs\\":794000,\\"title\\":\\"Equilibrio\\",\\"summary\\":\\"Incontro tra curve.\\"}]}"}}]}

                                data: [DONE]

                                """)));

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/chapters/suggest")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.chapters.length()").value(2))
                .andExpect(jsonPath("$.chapters[1].source").value("ai"))
                .andExpect(jsonPath("$.chapters[1].summary").value("Incontro tra curve."));

        // 5. NF-14: Scollegando il canale YouTube il token viene revocato presso Google e cancellato dal DB
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/oauth2/revoke"))
                .willReturn(aResponse().withStatus(200)));

        mockMvc.perform(withSession(auth, delete("/api/v1/integrations/youtube")))
                .andExpect(status().isNoContent());

        WIREMOCK.verify(postRequestedFor(urlEqualTo("/oauth2/revoke"))
                .withRequestBody(containing("token=yt-refresh-secret-token-xyz")));
        assertThat(oauthRepository.findFirstByUserIdAndProvider(auth.userId(), "google")).isEmpty();
    }

    @Test
    void F_72_importDirectMediaUrlAndRejectCorruptedMedia() throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("url-diretto@ancora.study");
        byte[] oggBytes = Files.readAllBytes(resolveTestdataMedia("audio-campione.ogg"));

        WIREMOCK.stubFor(WireMock.get(urlEqualTo("/files/lezione-remota.ogg"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "audio/ogg")
                        .withHeader("Content-Length", String.valueOf(oggBytes.length))
                        .withBody(oggBytes)));

        String directUrl = "http://127.0.0.1:" + WIREMOCK.port() + "/files/lezione-remota.ogg";
        MvcResult importRes = mockMvc.perform(withSession(auth, post("/api/v1/media/url")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "url": "%s",
                                  "title": "Lezione da URL diretto"
                                }
                                """.formatted(directUrl))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.mediaSource").value("url"))
                .andReturn();
        String docId = objectMapper.readTree(importRes.getResponse().getContentAsString()).get("id").asText();
        while (jobWorker.processNextAvailableJob()) {
        }
        mockMvc.perform(withSession(auth, get("/api/v1/documents/" + docId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ready"));

        // Caricamento di un file corrotto con estensione .mp4 -> marcato failed da ffprobe
        byte[] garbage = "contenuto-non-video-corrotto".getBytes(StandardCharsets.UTF_8);
        UUID badId = uploadMultipartMedia(auth, "falso-video.mp4", "video/mp4", garbage, null, null);
        assertThat(jobWorker.processNextAvailableJob()).isTrue();
        mockMvc.perform(withSession(auth, get("/api/v1/documents/" + badId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("failed"));
    }

    static Stream<Arguments> mediaEndpointsForIsolation() {
        return Stream.of(
                Arguments.of("GET", "/api/v1/media/%s/transcript", null),
                Arguments.of("POST", "/api/v1/media/%s/transcript", "{\"format\":\"pasted\",\"content\":\"00:01 Ciao\"}"),
                Arguments.of("POST", "/api/v1/media/%s/transcript/youtube", "{}"),
                Arguments.of("POST", "/api/v1/media/%s/transcribe?dryRun=true", "{}"),
                Arguments.of("GET", "/api/v1/media/%s/chapters", null),
                Arguments.of("POST", "/api/v1/media/%s/chapters/suggest", "{}"),
                Arguments.of("GET", "/api/v1/media/%s/content?variant=audio", null)
        );
    }

    @ParameterizedTest
    @MethodSource("mediaEndpointsForIsolation")
    void isolation_userBReceives404OnAllUserAMediaEndpoints(
            String method,
            String pathTemplate,
            String jsonBody
    ) throws Exception {
        SessionAuth userA = createAndLoginVerifiedUser("alice-media@ancora.study");
        SessionAuth userB = createAndLoginVerifiedUser("bob-media@ancora.study");

        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/oembed"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"title\":\"Video Privato di Alice\",\"author_name\":\"Alice\"}")));

        MvcResult created = mockMvc.perform(withSession(userA, post("/api/v1/media/youtube")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\":\"https://youtu.be/dQw4w9WgXcQ\"}")))
                .andExpect(status().isCreated())
                .andReturn();
        String aliceDocId = objectMapper.readTree(created.getResponse().getContentAsString()).get("id").asText();

        String path = pathTemplate.formatted(aliceDocId);
        MockHttpServletRequestBuilder req = "POST".equals(method) ? post(path) : get(path);
        if (jsonBody != null) {
            req.contentType(MediaType.APPLICATION_JSON).content(jsonBody);
        }

        mockMvc.perform(withSession(userB, req))
                .andExpect(status().isNotFound());
        WIREMOCK.verify(0, getRequestedFor(urlPathEqualTo("/youtube/v3/captions")));
    }

    @Test
    void ADR0011_F_71_F_79_F_06_F_93_NF_12_NF_14_syncYouTubeCaptionsFallbackChapterPreservationOAuthAndErrors(
            CapturedOutput capturedLogs
    ) throws Exception {
        // 1. Account non verificato -> 403 email-not-verified
        SessionAuth unverified = createAndLoginUser("unverified-yt@ancora.study", false);
        mockMvc.perform(withSession(unverified, post("/api/v1/media/" + UUID.randomUUID() + "/transcript/youtube")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("email-not-verified"));

        SessionAuth auth = createAndLoginVerifiedUser("sync-yt-adr11@ancora.study");

        // 2. Callback OAuth con stato non valido -> redirect 302 pulito (mai JSON grezzo)
        mockMvc.perform(withSession(auth, get("/api/v1/integrations/youtube/callback")
                        .param("code", "bad-code")
                        .param("state", "expired-state")))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", org.hamcrest.Matchers.containsString("/profile?youtube=error&reason=invalid-youtube-oauth-state")));

        // 3. Documento YouTube senza canale collegato -> 422 youtube-not-connected
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/oembed"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"title\":\"Lezione Tango 1\",\"author_name\":\"Marco\"}")));
        MvcResult createdYt = mockMvc.perform(withSession(auth, post("/api/v1/media/youtube")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\":\"https://www.youtube.com/watch?v=vidSync0001\"}")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.transcriptStatus").value("none"))
                .andReturn();
        UUID ytDocId = UUID.fromString(objectMapper.readTree(createdYt.getResponse().getContentAsString()).get("id").asText());

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("youtube-not-connected"));

        // 4. Documento caricato (non YouTube) -> 400 not-a-youtube-video
        byte[] oggBytes = Files.readAllBytes(resolveTestdataMedia("audio-campione.ogg"));
        UUID uploadedId = uploadMultipartMedia(auth, "nota-vocale.ogg", "audio/ogg", oggBytes, null, null);
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + uploadedId + "/transcript/youtube")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("not-a-youtube-video"));

        // 5. Collega YouTube (simulando prima una riga legacy con youtube_channel_id = 'mine' + duplicato OIDC)
        String secretRefresh = "1//0gSecretYouTubeRefreshTokenADR0011XYZ";
        String secretAccess = "ya29.a0SecretYouTubeAccessTokenADR0011XYZ";
        String secretCaptionPhrase = "Sequenza privata di prova sul passo incrociato del tango.";

        MvcResult startRes = mockMvc.perform(withSession(auth, post("/api/v1/integrations/youtube")))
                .andExpect(status().isOk())
                .andReturn();
        String state = extractQueryParam(
                objectMapper.readTree(startRes.getResponse().getContentAsString()).get("authorizationUrl").asText(),
                "state"
        );
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/oauth2/token"))
                .withRequestBody(containing("grant_type=authorization_code"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"access_token\":\"" + secretAccess + "\",\"refresh_token\":\"" + secretRefresh + "\"}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/channels"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[]}")));
        mockMvc.perform(withSession(auth, get("/api/v1/integrations/youtube/callback")
                        .param("code", "code-ok-1")
                        .param("state", state)))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", org.hamcrest.Matchers.containsString("/profile?youtube=connected")));

        // Simula riga legacy 'mine' + riga duplicata OIDC per verificare findBestYouTubeGoogleAccount
        jdbcTemplate.update("UPDATE oauth_accounts SET youtube_channel_id = 'mine' WHERE user_id = ?", auth.userId());
        jdbcTemplate.update(
                """
                INSERT INTO oauth_accounts (id, user_id, provider, subject, email, scopes, created_at, updated_at)
                VALUES (?, ?, 'google', 'oidc-real-sub-999', 'sync-yt-adr11@ancora.study', 'openid email profile', NOW(), NOW() + INTERVAL '5 minutes')
                """,
                UUID.randomUUID(), auth.userId()
        );

        // GET /api/v1/me deve comunque selezionare la riga con YouTube collegato
        mockMvc.perform(withSession(auth, get("/api/v1/me")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.youtubeLinked").value(true));

        // 6. Retry con riparazione 'mine' -> 'UC_MARCO_REAL', fallback 400(vtt) -> 400(srt) -> 200(native .sbv), e salvataggio capitoli
        WIREMOCK.resetRequests();
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/oauth2/token"))
                .withRequestBody(containing("grant_type=refresh_token"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"access_token\":\"" + secretAccess + "\"}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/channels"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[{\"id\":\"UC_MARCO_REAL\",\"snippet\":{\"title\":\"Canale Tango Marco\"}}]}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/videos"))
                .withHeader("Authorization", WireMock.equalTo("Bearer " + secretAccess))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "items": [{
                                    "id": "vidSync0001",
                                    "snippet": {
                                      "title": "Lezione Tango 1",
                                      "channelId": "UC_MARCO_REAL",
                                      "channelTitle": "Canale Tango Marco",
                                      "defaultAudioLanguage": "it",
                                      "description": "00:00 Postura\\n01:30 Passo incrociato"
                                    },
                                    "contentDetails": { "duration": "PT10M0S" }
                                  }]
                                }
                                """)));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "items": [
                                    {"id":"cap-asr-it","snippet":{"language":"it","trackKind":"asr","status":"serving","isDraft":false}}
                                  ]
                                }
                                """)));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions/cap-asr-it"))
                .withQueryParam("tfmt", WireMock.equalTo("vtt"))
                .willReturn(aResponse().withStatus(400).withHeader("Content-Type", "application/json")
                        .withBody("{\"error\":{\"code\":400,\"errors\":[{\"reason\":\"couldNotConvert\"}]}}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions/cap-asr-it"))
                .withQueryParam("tfmt", WireMock.equalTo("srt"))
                .willReturn(aResponse().withStatus(400).withHeader("Content-Type", "application/json")
                        .withBody("{\"error\":{\"code\":400,\"errors\":[{\"reason\":\"couldNotConvert\"}]}}")));
        WIREMOCK.stubFor(WireMock.get(urlEqualTo("/youtube/v3/captions/cap-asr-it"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/plain")
                        .withBody("0:00:01.000,0:00:06.000\n" + secretCaptionPhrase + "\n")));

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transcriptStatus").value("ready"))
                .andExpect(jsonPath("$.transcriptSource").value("youtube_oauth"))
                .andExpect(jsonPath("$.totalSegments").value(1))
                .andExpect(jsonPath("$.segments[0].text").value(secretCaptionPhrase));

        // Verifica riparazione DB 'mine' -> 'UC_MARCO_REAL', cap <= 3 download e capitoli salvati
        String repairedChannel = jdbcTemplate.queryForObject(
                "SELECT youtube_channel_id FROM oauth_accounts WHERE user_id = ? AND youtube_channel_id IS NOT NULL LIMIT 1",
                String.class, auth.userId()
        );
        assertThat(repairedChannel).isEqualTo("UC_MARCO_REAL");
        assertThat(WIREMOCK.findAll(getRequestedFor(WireMock.urlPathMatching("/youtube/v3/captions/.*"))).size())
                .isLessThanOrEqualTo(3);

        mockMvc.perform(withSession(auth, get("/api/v1/media/" + ytDocId + "/chapters")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.chapters.length()").value(2));

        // 7. F-79: capitoli AI esistenti NON devono essere cancellati su un successivo retry
        jdbcTemplate.update(
                "UPDATE media_chapters SET source = 'ai', title = 'Capitolo AI Prezioso' WHERE document_id = ? AND idx = 0",
                ytDocId
        );
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isOk());
        String preservedTitle = jdbcTemplate.queryForObject(
                "SELECT title FROM media_chapters WHERE document_id = ? AND idx = 0",
                String.class, ytDocId
        );
        assertThat(preservedTitle).isEqualTo("Capitolo AI Prezioso");

        // 8. Fallback da 1ª traccia 404 a 2ª traccia (cap <= 2 download)
        WIREMOCK.resetRequests();
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("""
                                {
                                  "items": [
                                    {"id":"cap-miss-1","snippet":{"language":"it","trackKind":"standard","status":"serving","isDraft":false}},
                                    {"id":"cap-ok-2","snippet":{"language":"it","trackKind":"asr","status":"serving","isDraft":false}}
                                  ]
                                }
                                """)));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions/cap-miss-1"))
                .willReturn(aResponse().withStatus(404)
                        .withBody("{\"error\":{\"code\":404,\"errors\":[{\"reason\":\"captionNotFound\"}]}}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions/cap-ok-2"))
                .withQueryParam("tfmt", WireMock.equalTo("vtt"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "text/vtt")
                        .withBody("WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nSeconda traccia recuperata.\n")));

        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.segments[0].text").value("Seconda traccia recuperata."));
        assertThat(WIREMOCK.findAll(getRequestedFor(WireMock.urlPathMatching("/youtube/v3/captions/.*"))).size())
                .isEqualTo(2);

        // 9. Concorrenza: 2 chiamate parallele sullo stesso documento -> 0 duplicati
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<Integer>> futures = List.of(
                    pool.submit(() -> {
                        ready.countDown();
                        go.await(5, TimeUnit.SECONDS);
                        return mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                                .andReturn().getResponse().getStatus();
                    }),
                    pool.submit(() -> {
                        ready.countDown();
                        go.await(5, TimeUnit.SECONDS);
                        return mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                                .andReturn().getResponse().getStatus();
                    })
            );
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            for (Future<Integer> f : futures) {
                assertThat(f.get(20, TimeUnit.SECONDS)).isEqualTo(200);
            }
        } finally {
            pool.shutdownNow();
        }
        Integer segCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM transcript_segments WHERE document_id = ?", Integer.class, ytDocId
        );
        assertThat(segCount).isEqualTo(1);

        // 10. Video di un altro canale -> 422 youtube-video-not-owned con 0 chiamate a /captions
        WIREMOCK.resetRequests();
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/videos"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[{\"id\":\"vidSync0001\",\"snippet\":{\"title\":\"Altro\",\"channelId\":\"UC_OTHER_999\"}}]}")));
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("youtube-video-not-owned"));
        WIREMOCK.verify(0, getRequestedFor(urlPathEqualTo("/youtube/v3/captions")));

        // 11. Quota esaurita -> 503 youtube-quota-exceeded
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/videos"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[{\"id\":\"vidSync0001\",\"snippet\":{\"title\":\"Mio\",\"channelId\":\"UC_MARCO_REAL\"}}]}")));
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions"))
                .willReturn(aResponse().withStatus(403).withHeader("Content-Type", "application/json")
                        .withBody("{\"error\":{\"code\":403,\"errors\":[{\"reason\":\"quotaExceeded\"}]}}")));
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("youtube-quota-exceeded"));

        // 12. Nessun sottotitolo -> 422 youtube-captions-not-found
        WIREMOCK.stubFor(WireMock.get(urlPathEqualTo("/youtube/v3/captions"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"items\":[]}")));
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("youtube-captions-not-found"));

        // 13. Refresh token scaduto (invalid_grant) -> 422 youtube-reconnect-required (MAI 401!)
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/oauth2/token"))
                .withRequestBody(containing("grant_type=refresh_token"))
                .willReturn(aResponse().withStatus(400).withHeader("Content-Type", "application/json")
                        .withBody("{\"error\":\"invalid_grant\"}")));
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("youtube-reconnect-required"));

        // 14. Documento oscurato (hidden_at != null, F-93) -> 404
        jdbcTemplate.update("UPDATE documents SET hidden_at = NOW() WHERE id = ?", ytDocId);
        mockMvc.perform(withSession(auth, post("/api/v1/media/" + ytDocId + "/transcript/youtube")))
                .andExpect(status().isNotFound());

        // 15. NF-14: DELETE /integrations/youtube ripulisce tutte le righe Google (rimuove yt-* e azzera OIDC)
        WIREMOCK.stubFor(WireMock.post(urlEqualTo("/oauth2/revoke")).willReturn(aResponse().withStatus(200)));
        mockMvc.perform(withSession(auth, delete("/api/v1/integrations/youtube")))
                .andExpect(status().isNoContent());
        Integer remainingYtRows = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM oauth_accounts WHERE user_id = ? AND scopes LIKE '%youtube%'",
                Integer.class, auth.userId()
        );
        assertThat(remainingYtRows).isZero();

        // NF-12 & NF-14: zero token e zero testo trascrizioni nei log
        assertThat(capturedLogs.getAll())
                .doesNotContain(secretRefresh)
                .doesNotContain(secretAccess)
                .doesNotContain(secretCaptionPhrase);
    }

    @Test
    void F_71_F_73_F_183_repairExistingRollUpTranscriptsCleansDuplicatedDbRowsAndIsIdempotent() throws Exception {
        SessionAuth auth = createAndLoginVerifiedUser("repair-rollup@ancora.study");

        UUID docId = UUID.randomUUID();
        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(docId);
        doc.setUserId(auth.userId());
        doc.setTitle("Video YouTube con sottotitoli roll-up già importati");
        doc.setAuthor("Marco Rocci");
        doc.setLanguage("it");
        doc.setSearchConfig("italian");
        doc.setOriginalFormat("youtube");
        doc.setRenderKind("media");
        doc.setMediaSource("youtube");
        doc.setYoutubeVideoId("dQw4w9WgXcQ");
        doc.setSourceUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        doc.setDurationMs(191_000L);
        doc.setSizeBytes(0L);
        doc.setStatus("ready");
        doc.setTranscriptStatus("ready");
        doc.setTranscriptSource("youtube_oauth");
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        documentRepository.saveAndFlush(doc);

        // Simula righe roll-up duplicate già presenti in DB prima del fix
        List<TranscriptParser.ParsedSegment> legacyDuplicated = List.of(
                new TranscriptParser.ParsedSegment(1_160L, 1_660L, "stai scorrendo Facebook e a un certo"),
                new TranscriptParser.ParsedSegment(1_170L, 3_190L, "stai scorrendo Facebook e a un certo punto ti compare un video, c'è Giorgia"),
                new TranscriptParser.ParsedSegment(3_190L, 3_690L, "punto ti compare un video, c'è Giorgia"),
                new TranscriptParser.ParsedSegment(3_200L, 5_390L, "punto ti compare un video, c'è Giorgia Meloni e accanto a lei il presidente")
        );
        mediaTranscriptService.saveParsedSegments(doc, legacyDuplicated, "youtube_oauth");

        assertThat(mediaTranscriptService.repairExistingRollUpTranscripts()).isEqualTo(1);

        MvcResult afterRepair = mockMvc.perform(withSession(auth, get("/api/v1/media/" + docId + "/transcript")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalSegments").value(1))
                .andReturn();
        String repairedText = objectMapper.readTree(afterRepair.getResponse().getContentAsString())
                .path("segments").get(0).path("text").asText();
        assertThat(repairedText).isEqualTo(
                "stai scorrendo Facebook e a un certo punto ti compare un video, c'è Giorgia Meloni e accanto a lei il presidente"
        );

        // Seconda esecuzione strettamente idempotente: 0 documenti toccati
        assertThat(mediaTranscriptService.repairExistingRollUpTranscripts()).isZero();
    }

    @Test
    void ADR_0012_transcriptSearchSupportsFtsSubstringSpecialCharsAndMultiUserIsolation() throws Exception {
        SessionAuth owner = createAndLoginVerifiedUser("search-owner-adr12@ancora.study");
        SessionAuth other = createAndLoginVerifiedUser("search-other-adr12@ancora.study");

        UUID docId = UUID.randomUUID();
        Instant now = Instant.now();
        DocumentEntity doc = new DocumentEntity();
        doc.setId(docId);
        doc.setUserId(owner.userId());
        doc.setTitle("Lezione Sicurezza AI e Reti");
        doc.setLanguage("it");
        doc.setSearchConfig("italian");
        doc.setOriginalFormat("youtube");
        doc.setRenderKind("media");
        doc.setMediaSource("youtube");
        doc.setYoutubeVideoId("abc123XYZ00");
        doc.setSourceUrl("https://www.youtube.com/watch?v=abc123XYZ00");
        doc.setDurationMs(3_600_000L);
        doc.setSizeBytes(0L);
        doc.setStatus("ready");
        doc.setTranscriptStatus("ready");
        doc.setTranscriptSource("pasted");
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);
        documentRepository.saveAndFlush(doc);

        mediaTranscriptService.saveParsedSegments(
                doc,
                List.of(
                        new TranscriptParser.ParsedSegment(5_000L, 12_000L, "Oggi studiamo la sicurezza dell'intelligenza artificiale."),
                        new TranscriptParser.ParsedSegment(120_000L, 130_000L, "Percorso Windows C:\\progetti\\100%_test_file"),
                        new TranscriptParser.ParsedSegment(2_400_000L, 2_415_000L, "Al minuto quaranta analizziamo prompt injection e guardrail.")
                ),
                "pasted"
        );

        // 1. Ricerca FTS/flessa in italiano ("studiare" trova "studiamo") e match oltre la finestra 30 min
        mockMvc.perform(withSession(owner, get("/api/v1/media/" + docId + "/transcript/search").param("q", "studiare")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hits.length()").value(1))
                .andExpect(jsonPath("$.hits[0].startMs").value(5000));

        mockMvc.perform(withSession(owner, get("/api/v1/media/" + docId + "/transcript/search").param("q", "injection")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hits.length()").value(1))
                .andExpect(jsonPath("$.hits[0].startMs").value(2400000));

        // 2. Caratteri speciali \, %, _ gestiti senza errore SQL 500
        mockMvc.perform(withSession(owner, get("/api/v1/media/" + docId + "/transcript/search").param("q", "100%_test")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hits.length()").value(1))
                .andExpect(jsonPath("$.hits[0].startMs").value(120000));

        mockMvc.perform(withSession(owner, get("/api/v1/media/" + docId + "/transcript/search").param("q", "C:\\")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hits.length()").value(1));

        // 3. Query < 2 caratteri -> hits vuota; query > 200 caratteri -> 400
        mockMvc.perform(withSession(owner, get("/api/v1/media/" + docId + "/transcript/search").param("q", "a")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hits.length()").value(0));

        mockMvc.perform(withSession(owner, get("/api/v1/media/" + docId + "/transcript/search").param("q", "x".repeat(201))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-search-query"));

        // 4. Isolamento multiutente NF-03 e oscuramento F-93 -> 404
        mockMvc.perform(withSession(other, get("/api/v1/media/" + docId + "/transcript/search").param("q", "injection")))
                .andExpect(status().isNotFound());

        doc.setHiddenAt(Instant.now());
        documentRepository.saveAndFlush(doc);
        mockMvc.perform(withSession(owner, get("/api/v1/media/" + docId + "/transcript/search").param("q", "injection")))
                .andExpect(status().isNotFound());

        // 5. Privacy NF-12: toString() di TranscriptSearchResponse redige query
        MediaDtos.TranscriptSearchResponse dto = new MediaDtos.TranscriptSearchResponse(docId, "testo segreto", List.of());
        assertThat(dto.toString()).contains("query=[REDACTED]").doesNotContain("testo segreto");
    }

    // =========================================================================
    // Helper di test
    // =========================================================================

    private UUID uploadMultipartMedia(
            SessionAuth auth,
            String filename,
            String contentType,
            byte[] bytes,
            String subtitleFilename,
            String subtitleContent
    ) throws Exception {
        MvcResult initRes = mockMvc.perform(withSession(auth, post("/api/v1/uploads")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "filename", filename,
                                "sizeBytes", bytes.length,
                                "contentType", contentType
                        )))))
                .andExpect(status().isCreated())
                .andReturn();

        JsonNode initJson = objectMapper.readTree(initRes.getResponse().getContentAsString());
        UUID uploadId = UUID.fromString(initJson.get("uploadId").asText());
        String partUrl = initJson.get("remainingParts").get(0).get("url").asText();

        HttpResponse<Void> putRes = httpClient.send(
                HttpRequest.newBuilder(URI.create(partUrl))
                        .PUT(HttpRequest.BodyPublishers.ofByteArray(bytes))
                        .build(),
                HttpResponse.BodyHandlers.discarding()
        );
        assertThat(putRes.statusCode()).isBetween(200, 204);
        String etag = putRes.headers().firstValue("ETag").orElseThrow();

        Map<String, Object> completePayload = subtitleContent != null
                ? Map.of(
                        "parts", List.of(Map.of("partNumber", 1, "etag", etag)),
                        "subtitleFilename", subtitleFilename,
                        "subtitleContent", subtitleContent
                )
                : Map.of("parts", List.of(Map.of("partNumber", 1, "etag", etag)));

        MvcResult completeRes = mockMvc.perform(withSession(auth,
                        post("/api/v1/uploads/" + uploadId + "/complete")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(completePayload))))
                .andExpect(status().isOk())
                .andReturn();
        return UUID.fromString(objectMapper.readTree(completeRes.getResponse().getContentAsString()).get("id").asText());
    }

    private SessionAuth createAndLoginVerifiedUser(String email) throws Exception {
        return createAndLoginUser(email, true);
    }

    private SessionAuth createAndLoginUser(String email, boolean verified) throws Exception {
        Instant now = Instant.now();
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setDisplayName("Studente Media");
        user.setPasswordHash(passwordEncoder.encode(USER_PASS));
        user.setEmailVerifiedAt(verified ? now : null);
        user.setLocale("it");
        user.setRole("user");
        user.setStatus("active");
        user.setPlan("free");
        user.setAgeConfirmedAt(now);
        user.setTermsAcceptedAt(now);
        user.setLastActiveAt(now);
        user.setCreatedAt(now);
        user.setUpdatedAt(now);
        userRepository.save(user);

        UserSettingsEntity settings = new UserSettingsEntity();
        settings.setUserId(user.getId());
        settings.setUpdatedAt(now);
        settingsRepository.save(settings);

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf")).andReturn();
        Cookie csrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");

        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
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
        Cookie freshCsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        Cookie activeCsrf = freshCsrf != null ? freshCsrf : csrfCookie;
        return new SessionAuth(user.getId(), sessionCookie, activeCsrf);
    }

    private static MockHttpServletRequestBuilder withSession(SessionAuth s, MockHttpServletRequestBuilder b) {
        return b.cookie(s.sessionCookie(), s.csrfCookie()).header("X-XSRF-TOKEN", s.csrfCookie().getValue());
    }

    private static Path resolveTestdataMedia(String filename) {
        Path p1 = Path.of("..").resolve("testdata").resolve("media").resolve(filename);
        if (Files.exists(p1)) {
            return p1;
        }
        return Path.of("testdata", "media", filename);
    }

    private static String extractQueryParam(String url, String name) {
        URI uri = URI.create(url);
        for (String part : uri.getRawQuery().split("&")) {
            int eq = part.indexOf('=');
            if (eq > 0 && name.equals(part.substring(0, eq))) {
                return part.substring(eq + 1);
            }
        }
        throw new IllegalStateException("Query param non trovato: " + name);
    }

    private static synchronized void initGarageOnce() {
        if (garageAccessKey != null) {
            return;
        }
        try {
            String nodeId = null;
            Pattern nodePattern = Pattern.compile("(?m)^([0-9a-f]{16})\\b");
            for (int attempt = 0; attempt < 20 && nodeId == null; attempt++) {
                ExecResult statusRes = GARAGE.execInContainer("/garage", "status");
                Matcher m = nodePattern.matcher(statusRes.getStdout());
                if (m.find()) {
                    nodeId = m.group(1);
                } else {
                    Thread.sleep(250);
                }
            }
            if (nodeId == null) {
                throw new IllegalStateException("Node ID Garage non trovato");
            }

            execGarage("/garage", "layout", "assign", "-z", "eu1", "-c", "1G", nodeId);
            execGarage("/garage", "layout", "apply", "--version", "1");
            execGarage("/garage", "bucket", "create", "ancora-media-bucket");
            String keyOut = execGarage("/garage", "key", "create", "media-test-key");
            execGarage("/garage", "bucket", "allow", "--read", "--write", "--owner", "ancora-media-bucket", "--key", "media-test-key");

            garageAccessKey = extractRegex(keyOut, "Key ID:\\s+(\\S+)");
            garageSecretKey = extractRegex(keyOut, "Secret key:\\s+(\\S+)");
        } catch (Exception ex) {
            throw new IllegalStateException("Inizializzazione Garage S3 fallita", ex);
        }
    }

    private static String execGarage(String... cmd) throws Exception {
        ExecResult res = GARAGE.execInContainer(cmd);
        if (res.getExitCode() != 0) {
            throw new IllegalStateException("Errore Garage " + Arrays.toString(cmd) + ": " + res.getStderr());
        }
        return res.getStdout();
    }

    private static String extractRegex(String text, String pattern) {
        Matcher m = Pattern.compile(pattern).matcher(text);
        if (!m.find()) {
            throw new IllegalStateException("Pattern non trovato: " + pattern);
        }
        return m.group(1);
    }

    private record SessionAuth(UUID userId, Cookie sessionCookie, Cookie csrfCookie) {
    }
}
