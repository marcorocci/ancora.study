package study.ancora.account;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import com.github.tomakehurst.wiremock.verification.LoggedRequest;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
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
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.ratelimit.RateLimitService;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class AccountLifecycleIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.options().dynamicPort());
    static final MutableClock TEST_CLOCK = new MutableClock(Instant.parse("2026-11-18T10:00:00Z"));

    @BeforeAll
    static void startWireMock() {
        WIREMOCK.start();
    }

    @AfterAll
    static void stopWireMock() {
        WIREMOCK.stop();
    }

    @DynamicPropertySource
    static void overrideExternalEndpoints(DynamicPropertyRegistry registry) {
        registry.add("ancora.mail.mailgun-base-url", WIREMOCK::baseUrl);
        registry.add("ancora.mail.mailgun-domain", () -> "ancora.study");
        registry.add("ancora.mail.mailgun-api-key", () -> "key-wiremock-test");
        registry.add("ancora.google.client-id", () -> "google-test-client-id");
        registry.add("ancora.google.client-secret", () -> "google-test-client-secret");
        registry.add("ancora.google.token-url", () -> WIREMOCK.baseUrl() + "/oauth2/token");
        registry.add("ancora.google.userinfo-url", () -> WIREMOCK.baseUrl() + "/oauth2/userinfo");
        registry.add("ancora.ratelimit.login-capacity", () -> "4");
    }

    @TestConfiguration
    static class ClockOverrideConfig {
        @Bean
        @Primary
        Clock testClock() {
            return TEST_CLOCK;
        }
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private OAuthAccountRepository oauthRepository;

    @Autowired
    private InactiveAccountService inactiveAccountService;

    @Autowired
    private RateLimitService rateLimitService;

    @Autowired
    private EncryptionService encryptionService;

    @BeforeEach
    void resetState() {
        userRepository.deleteAll();
        TEST_CLOCK.setInstant(Instant.parse("2026-11-18T10:00:00Z"));
        rateLimitService.resetAll();
        WIREMOCK.resetAll();
        WIREMOCK.stubFor(post(urlPathEqualTo("/v3/ancora.study/messages"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"id\":\"<msg@ancora.study>\",\"message\":\"Queued.\"}")));
    }

    @Test
    void F_07_NF_10_registrationFailsWithoutAgeOrTermsConsent() throws Exception {
        CsrfBundle csrf = fetchCsrf();

        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/register"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"minore@esempio.it","password":"PasswordValida123","ageConfirmed":false,"termsAccepted":true}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("age-confirmation-required"));

        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/register"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"noterms@esempio.it","password":"PasswordValida123","ageConfirmed":true,"termsAccepted":false}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("terms-acceptance-required"));

        assertThat(userRepository.findByEmailIgnoreCase("minore@esempio.it")).isEmpty();
        assertThat(userRepository.findByEmailIgnoreCase("noterms@esempio.it")).isEmpty();
    }

    @Test
    void F_01_F_02_NF_02_NF_03_registerVerifyLoginLogoutAndUploadGuard() throws Exception {
        // NF-03: POST senza token CSRF viene rifiutato con 403
        mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"anna@esempio.it","password":"PasswordValida123","ageConfirmed":true,"termsAccepted":true}
                                """))
                .andExpect(status().isForbidden());

        SessionClient anna = registerUser("anna@esempio.it", "PasswordValida123", "it");

        // NF-02: hash Argon2id salvato, mai la password in chiaro
        UserEntity stored = userRepository.findByEmailIgnoreCase("anna@esempio.it").orElseThrow();
        assertThat(stored.getPasswordHash()).startsWith("$argon2id$").doesNotContain("PasswordValida123");
        assertThat(stored.getAgeConfirmedAt()).isNotNull();

        // F-01: senza email verificata non si può caricare nessun file
        mockMvc.perform(anna.withSessionAndCsrf(MockMvcRequestBuilders.post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"filename\":\"appunti.txt\",\"sizeBytes\":128}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("email-not-verified"));

        // Estrae il token dall'email inviata a Mailgun UE (WireMock)
        String verifyToken = extractTokenFromLastMailgunCall("verify-email\\?token=([A-Za-z0-9_\\-]+)");

        mockMvc.perform(anna.withSessionAndCsrf(MockMvcRequestBuilders.post("/api/v1/auth/verify"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + verifyToken + "\"}"))
                .andExpect(status().isNoContent());

        // Ora emailVerified è true e la guardia F-01 lascia passare (con estensione non valida risponde 400 unsupported-format invece di 403 email-not-verified)
        mockMvc.perform(anna.withSession(MockMvcRequestBuilders.get("/api/v1/me")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.emailVerified").value(true));

        mockMvc.perform(anna.withSessionAndCsrf(MockMvcRequestBuilders.post("/api/v1/uploads"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"filename\":\"eseguibile.exe\",\"sizeBytes\":128}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("unsupported-format"));

        // F-02: Logout invalida la sessione
        mockMvc.perform(anna.withSessionAndCsrf(MockMvcRequestBuilders.post("/api/v1/auth/logout")))
                .andExpect(status().isNoContent());

        mockMvc.perform(anna.withSession(MockMvcRequestBuilders.get("/api/v1/me")))
                .andExpect(status().isUnauthorized());

        // F-02: Login crea una nuova sessione persistente (30 giorni = 2.592.000 s)
        CsrfBundle loginCsrf = fetchCsrf();
        MvcResult loginRes = mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/login"), loginCsrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"anna@esempio.it\",\"password\":\"PasswordValida123\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Set-Cookie", org.hamcrest.Matchers.containsString("HttpOnly")))
                .andExpect(header().string("Set-Cookie", org.hamcrest.Matchers.containsString("SameSite=Lax")))
                .andReturn();

        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        assertThat(sessionCookie).isNotNull();
    }

    @Test
    void F_03_passwordResetExpiresAfterOneHourAndWorksOnlyOnce() throws Exception {
        registerUser("luca@esempio.it", "VecchiaPassword123", "en");
        WIREMOCK.resetRequests();

        CsrfBundle csrf = fetchCsrf();
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/password/forgot"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"luca@esempio.it\"}"))
                .andExpect(status().isAccepted());

        String resetToken = extractTokenFromLastMailgunCall("reset-password\\?token=([A-Za-z0-9_\\-]+)");

        // Avanza di 61 minuti -> scaduto (F-03: scade dopo 1 ora)
        TEST_CLOCK.advance(Duration.ofMinutes(61));

        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/password/reset"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + resetToken + "\",\"newPassword\":\"NuovaPassword456!\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-or-expired-token"));

        // Richiede un nuovo token valido e lo usa entro 1 ora
        WIREMOCK.resetRequests();
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/password/forgot"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"luca@esempio.it\"}"))
                .andExpect(status().isAccepted());

        String secondToken = extractTokenFromLastMailgunCall("reset-password\\?token=([A-Za-z0-9_\\-]+)");

        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/password/reset"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + secondToken + "\",\"newPassword\":\"NuovaPassword456!\"}"))
                .andExpect(status().isNoContent());

        // F-03: funziona una sola volta -> un secondo tentativo con lo stesso token fallisce
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/password/reset"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + secondToken + "\",\"newPassword\":\"AltraPassword789!\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-or-expired-token"));

        // Login funziona con la nuova password
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/login"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"luca@esempio.it\",\"password\":\"NuovaPassword456!\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void F_04_F_05_exportZipAndDeleteAccountCompletely() throws Exception {
        SessionClient sara = registerUser("sara@esempio.it", "PasswordSara2026!", "it");

        // F-05: Esportazione ZIP valida con account.json, notes/README.md e flashcards.csv
        MvcResult exportRes = mockMvc.perform(sara.withSessionAndCsrf(MockMvcRequestBuilders.post("/api/v1/me/export")))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "application/zip"))
                .andReturn();

        Map<String, String> zipFiles = readZipEntries(exportRes.getResponse().getContentAsByteArray());
        assertThat(zipFiles).containsKeys("account.json", "notes/README.md", "flashcards.csv");
        assertThat(zipFiles.get("account.json")).contains("sara@esempio.it");
        assertThat(zipFiles.get("flashcards.csv")).startsWith("document_title,type,front,back,due,state");

        // F-04: Eliminazione dell'account cancella dati e impedisce nuovi accessi
        mockMvc.perform(sara.withSessionAndCsrf(delete("/api/v1/me")))
                .andExpect(status().isNoContent());

        assertThat(userRepository.findByEmailIgnoreCase("sara@esempio.it")).isEmpty();

        mockMvc.perform(sara.withSession(MockMvcRequestBuilders.get("/api/v1/me")))
                .andExpect(status().isUnauthorized());

        CsrfBundle csrf = fetchCsrf();
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/login"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"sara@esempio.it\",\"password\":\"PasswordSara2026!\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void F_06_F_07_NF_14_googleOAuthEnforcesAgeConsentUnifiesVerifiedEmailAndEncryptsRefreshToken() throws Exception {
        // 1. Nuovo utente Google SENZA conferma età preliminare -> reindirizza a /register/complete-google senza creare riga DB
        stubGoogleOAuth("google-sub-new-1", "giulia.google@esempio.it", "Giulia R.", "1//refresh-secret-giulia");

        MvcResult startRes = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google"))
                .andExpect(status().isFound())
                .andReturn();

        Cookie oauthSessionCookie = startRes.getResponse().getCookie("ANCORA_SESSION");
        String redirectLocation = startRes.getResponse().getHeader("Location");
        assertThat(redirectLocation).contains("scope=openid%20email%20profile").doesNotContain("youtube");
        String state = extractQueryParam(redirectLocation, "state");

        MvcResult callbackRes = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google/callback")
                        .cookie(oauthSessionCookie)
                        .param("code", "auth-code-123")
                        .param("state", state))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/register/complete-google"))
                .andReturn();

        // F-07: senza la dichiarazione l'account non è ancora stato creato nel DB!
        assertThat(userRepository.findByEmailIgnoreCase("giulia.google@esempio.it")).isEmpty();

        Cookie pendingCookie = callbackRes.getResponse().getCookie("ANCORA_SESSION") != null
                ? callbackRes.getResponse().getCookie("ANCORA_SESSION")
                : oauthSessionCookie;

        CsrfBundle csrf = fetchCsrfWithSession(pendingCookie);
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/google/complete"), csrf)
                        .cookie(pendingCookie)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ageConfirmed\":true,\"termsAccepted\":true,\"locale\":\"it\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.email").value("giulia.google@esempio.it"))
                .andExpect(jsonPath("$.googleLinked").value(true));

        UserEntity giulia = userRepository.findByEmailIgnoreCase("giulia.google@esempio.it").orElseThrow();
        assertThat(giulia.getAgeConfirmedAt()).isNotNull();

        // NF-14: refresh token cifrato AES-256-GCM nel database
        OAuthAccountEntity oauthRow = oauthRepository.findByProviderAndSubject("google", "google-sub-new-1").orElseThrow();
        assertThat(new String(oauthRow.getRefreshTokenCiphertext(), StandardCharsets.ISO_8859_1))
                .doesNotContain("1//refresh-secret-giulia");
        assertThat(encryptionService.decrypt(oauthRow.getRefreshTokenCiphertext(), oauthRow.getNonce()))
                .isEqualTo("1//refresh-secret-giulia");

        // 2. F-06: Account email verificato esistente + accesso Google con stessa email -> un solo account!
        SessionClient matteo = registerAndVerify("matteo.unificato@esempio.it", "PasswordMatteo99!", "it");
        UUID matteoOriginalId = userRepository.findByEmailIgnoreCase("matteo.unificato@esempio.it").orElseThrow().getId();

        stubGoogleOAuth("google-sub-matteo", "matteo.unificato@esempio.it", "Matteo", null);
        MvcResult matteoStart = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google"))
                .andExpect(status().isFound())
                .andReturn();
        Cookie matteoOAuthSession = matteoStart.getResponse().getCookie("ANCORA_SESSION");
        String matteoState = extractQueryParam(matteoStart.getResponse().getHeader("Location"), "state");

        MvcResult matteoCallback = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google/callback")
                        .cookie(matteoOAuthSession)
                        .param("code", "code-matteo")
                        .param("state", matteoState))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/library"))
                .andReturn();

        Cookie unifiedSession = matteoCallback.getResponse().getCookie("ANCORA_SESSION");
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/me").cookie(unifiedSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(matteoOriginalId.toString()))
                .andExpect(jsonPath("$.googleLinked").value(true));
        assertThat(matteo).isNotNull();

        // 3. ADR 0011: utente email che ha collegato prima YouTube (subject="yt-<id>") e poi fa login Google OIDC:
        //    unifica la riga (1 sola riga DB) preservando scope, refresh token YouTube e channelId anche su login successivi!
        registerAndVerify("marco.yt.first@esempio.it", "PasswordMarco99!", "it");
        UUID marcoId = userRepository.findByEmailIgnoreCase("marco.yt.first@esempio.it").orElseThrow().getId();
        EncryptionService.EncryptedPayload ytEnc = encryptionService.encrypt("1//yt-refresh-must-survive");
        OAuthAccountEntity ytPlaceholder = new OAuthAccountEntity();
        ytPlaceholder.setId(UUID.randomUUID());
        ytPlaceholder.setUserId(marcoId);
        ytPlaceholder.setProvider("google");
        ytPlaceholder.setSubject("yt-" + marcoId);
        ytPlaceholder.setEmail("marco.yt.first@esempio.it");
        ytPlaceholder.setScopes("openid email profile https://www.googleapis.com/auth/youtube.force-ssl");
        ytPlaceholder.setRefreshTokenCiphertext(ytEnc.ciphertext());
        ytPlaceholder.setNonce(ytEnc.nonce());
        ytPlaceholder.setYoutubeChannelId("UC_MARCO_SURVIVE");
        ytPlaceholder.setYoutubeChannelTitle("Canale Marco");
        ytPlaceholder.setCreatedAt(TEST_CLOCK.instant());
        ytPlaceholder.setUpdatedAt(TEST_CLOCK.instant());
        oauthRepository.save(ytPlaceholder);

        // Primo login Google OIDC con la stessa email -> aggiorna subject sulla riga yt-* senza creare duplicati
        stubGoogleOAuth("google-sub-marco-real", "marco.yt.first@esempio.it", "Marco", "1//oidc-only-refresh-ignored");
        MvcResult marcoStart1 = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google"))
                .andExpect(status().isFound())
                .andReturn();
        Cookie marcoOAuthCookie1 = marcoStart1.getResponse().getCookie("ANCORA_SESSION");
        String marcoState1 = extractQueryParam(marcoStart1.getResponse().getHeader("Location"), "state");
        MvcResult marcoCb1 = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google/callback")
                        .cookie(marcoOAuthCookie1)
                        .param("code", "code-marco-1")
                        .param("state", marcoState1))
                .andExpect(status().isFound())
                .andReturn();
        Cookie marcoSess1 = marcoCb1.getResponse().getCookie("ANCORA_SESSION");

        assertThat(oauthRepository.findAllByUserIdAndProviderOrderByUpdatedAtDesc(marcoId, "google")).hasSize(1);
        OAuthAccountEntity unifiedRow = oauthRepository.findByProviderAndSubject("google", "google-sub-marco-real").orElseThrow();
        assertThat(unifiedRow.getYoutubeChannelId()).isEqualTo("UC_MARCO_SURVIVE");
        assertThat(encryptionService.decrypt(unifiedRow.getRefreshTokenCiphertext(), unifiedRow.getNonce()))
                .isEqualTo("1//yt-refresh-must-survive");

        // Secondo login Google OIDC (con refresh token OIDC privo di scope youtube) -> NON sovrascrive il token YouTube!
        MvcResult marcoStart2 = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google"))
                .andExpect(status().isFound())
                .andReturn();
        Cookie marcoOAuthCookie2 = marcoStart2.getResponse().getCookie("ANCORA_SESSION");
        String marcoState2 = extractQueryParam(marcoStart2.getResponse().getHeader("Location"), "state");
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google/callback")
                        .cookie(marcoOAuthCookie2)
                        .param("code", "code-marco-2")
                        .param("state", marcoState2))
                .andExpect(status().isFound());

        OAuthAccountEntity afterSecondLogin = oauthRepository.findByProviderAndSubject("google", "google-sub-marco-real").orElseThrow();
        assertThat(encryptionService.decrypt(afterSecondLogin.getRefreshTokenCiphertext(), afterSecondLogin.getNonce()))
                .isEqualTo("1//yt-refresh-must-survive");
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/me").cookie(marcoSess1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.youtubeLinked").value(true))
                .andExpect(jsonPath("$.youtubeChannelTitle").value("Canale Marco"));
    }

    @Test
    void F_08_inactivityJobWarnsAt12MonthsPurgesAt13MonthsAndAccessResetsCounter() throws Exception {
        registerUser("inattivo@esempio.it", "PasswordInattivo1", "it");
        registerUser("attivo@esempio.it", "PasswordAttivo123", "it");

        UserEntity inattivo = userRepository.findByEmailIgnoreCase("inattivo@esempio.it").orElseThrow();
        inattivo.setStorageUsedBytes(50_000_000L);
        inattivo.setVideoUsedBytes(120_000_000L);
        userRepository.save(inattivo);

        WIREMOCK.resetRequests();

        // Avanza di 366 giorni (oltre 12 mesi)
        TEST_CLOCK.advance(Duration.ofDays(366));
        InactiveAccountService.MaintenanceSummary warnRun = inactiveAccountService.runDailyMaintenance();
        assertThat(warnRun.warnedUsers()).isGreaterThanOrEqualTo(2);

        inattivo = userRepository.findByEmailIgnoreCase("inattivo@esempio.it").orElseThrow();
        assertThat(inattivo.getInactivityWarnedAt()).isNotNull();
        assertThat(inattivo.getStorageUsedBytes()).isEqualTo(50_000_000L);

        // L'utente "attivo@esempio.it" effettua il login prima del 13° mese -> azzera il conteggio!
        CsrfBundle csrf = fetchCsrf();
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/login"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"attivo@esempio.it\",\"password\":\"PasswordAttivo123\"}"))
                .andExpect(status().isOk());

        UserEntity attivo = userRepository.findByEmailIgnoreCase("attivo@esempio.it").orElseThrow();
        assertThat(attivo.getInactivityWarnedAt()).isNull();

        // Avanza di altri 30 giorni (totale 396 giorni > 13 mesi per "inattivo")
        TEST_CLOCK.advance(Duration.ofDays(30));
        InactiveAccountService.MaintenanceSummary purgeRun = inactiveAccountService.runDailyMaintenance();
        assertThat(purgeRun.purgedUsers()).isEqualTo(1);

        inattivo = userRepository.findByEmailIgnoreCase("inattivo@esempio.it").orElseThrow();
        assertThat(inattivo.getStorageUsedBytes()).isZero();
        assertThat(inattivo.getVideoUsedBytes()).isZero();
        assertThat(inattivo.getInactivityFilesPurgedAt()).isNotNull();
    }

    @Test
    void NF_07_loginRateLimitReturns429BeyondConfiguredCapacity() throws Exception {
        CsrfBundle csrf = fetchCsrf();
        String clientIp = "198.51.100.77";

        for (int i = 0; i < 4; i++) {
            mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/login"), csrf)
                            .header("X-Forwarded-For", clientIp)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"email\":\"nessuno@esempio.it\",\"password\":\"Errata12345\"}"))
                    .andExpect(status().isUnauthorized());
        }

        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/login"), csrf)
                        .header("X-Forwarded-For", clientIp)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"nessuno@esempio.it\",\"password\":\"Errata12345\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.code").value("rate-limit-exceeded"));
    }

    @Test
    void MultiUserIsolation_userBCannotAccessModifyExportOrRevokeUserAResources() throws Exception {
        SessionClient userA = registerAndVerify("utente.a@esempio.it", "PasswordUtenteA1!", "it");
        SessionClient userB = registerAndVerify("utente.b@esempio.it", "PasswordUtenteB1!", "en");

        // Utente A imposta preferenze personali specifiche
        mockMvc.perform(userA.withSessionAndCsrf(put("/api/v1/settings"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"timezone":"Europe/Rome","desiredRetention":0.93,"defaultModel":"anthropic/claude-sonnet"}
                                """))
                .andExpect(status().isOk());

        // Utente A legge la propria sessione ID
        MvcResult sessionsARes = mockMvc.perform(userA.withSession(MockMvcRequestBuilders.get("/api/v1/auth/sessions")))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode sessionsA = objectMapper.readTree(sessionsARes.getResponse().getContentAsString());
        String sessionIdA = sessionsA.get(0).get("sessionId").asText();

        // ISOLAMENTO 1: Utente B riceve 404 provando a revocare la sessione di Utente A
        mockMvc.perform(userB.withSessionAndCsrf(delete("/api/v1/auth/sessions/" + sessionIdA)))
                .andExpect(status().isNotFound());

        // ISOLAMENTO 2: Utente B vede solo il proprio profilo e le proprie impostazioni, mai quelle di A
        mockMvc.perform(userB.withSession(MockMvcRequestBuilders.get("/api/v1/me")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("utente.b@esempio.it"));

        mockMvc.perform(userB.withSession(MockMvcRequestBuilders.get("/api/v1/settings")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultModel").isEmpty())
                .andExpect(jsonPath("$.desiredRetention").value(0.9));

        // ISOLAMENTO 3: L'esportazione ZIP di Utente B non contiene alcun riferimento a Utente A
        MvcResult exportB = mockMvc.perform(userB.withSessionAndCsrf(MockMvcRequestBuilders.post("/api/v1/me/export")))
                .andExpect(status().isOk())
                .andReturn();
        Map<String, String> zipB = readZipEntries(exportB.getResponse().getContentAsByteArray());
        assertThat(zipB.get("account.json"))
                .contains("utente.b@esempio.it")
                .doesNotContain("utente.a@esempio.it")
                .doesNotContain("claude-sonnet");

        // ISOLAMENTO 4: Se Utente B elimina il proprio account, l'account e la sessione di Utente A restano intatti
        mockMvc.perform(userB.withSessionAndCsrf(delete("/api/v1/me")))
                .andExpect(status().isNoContent());

        mockMvc.perform(userA.withSession(MockMvcRequestBuilders.get("/api/v1/me")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("utente.a@esempio.it"));
    }

    // --- Helpers ---

    private SessionClient registerAndVerify(String email, String password, String locale) throws Exception {
        WIREMOCK.resetRequests();
        SessionClient client = registerUser(email, password, locale);
        String token = extractTokenFromLastMailgunCall("verify-email\\?token=([A-Za-z0-9_\\-]+)");
        mockMvc.perform(client.withSessionAndCsrf(MockMvcRequestBuilders.post("/api/v1/auth/verify"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + token + "\"}"))
                .andExpect(status().isNoContent());
        return client;
    }

    private SessionClient registerUser(String email, String password, String locale) throws Exception {
        CsrfBundle csrf = fetchCsrf();
        MvcResult res = mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/register"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"%s","password":"%s","ageConfirmed":true,"termsAccepted":true,"locale":"%s"}
                                """.formatted(email, password, locale)))
                .andExpect(status().isCreated())
                .andReturn();

        Cookie sessionCookie = res.getResponse().getCookie("ANCORA_SESSION");
        assertThat(sessionCookie).isNotNull();
        CsrfBundle sessionCsrf = fetchCsrfWithSession(sessionCookie);
        return new SessionClient(sessionCookie, sessionCsrf);
    }

    private CsrfBundle fetchCsrf() throws Exception {
        MvcResult res = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrf = res.getResponse().getCookie("XSRF-TOKEN");
        assertThat(xsrf).isNotNull();
        return new CsrfBundle(xsrf);
    }

    private CsrfBundle fetchCsrfWithSession(Cookie sessionCookie) throws Exception {
        MvcResult res = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/csrf").cookie(sessionCookie))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrf = res.getResponse().getCookie("XSRF-TOKEN");
        assertThat(xsrf).isNotNull();
        return new CsrfBundle(xsrf);
    }

    private static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder builder, CsrfBundle csrf) {
        return builder.cookie(csrf.xsrfCookie()).header("X-XSRF-TOKEN", csrf.xsrfCookie().getValue());
    }

    private static String extractTokenFromLastMailgunCall(String regex) {
        List<LoggedRequest> requests = WIREMOCK.findAll(
                com.github.tomakehurst.wiremock.matching.RequestPatternBuilder.newRequestPattern()
                        .withUrl("/v3/ancora.study/messages")
        );
        assertThat(requests).isNotEmpty();
        String decodedBody = URLDecoder.decode(
                requests.get(requests.size() - 1).getBodyAsString(),
                StandardCharsets.UTF_8
        );
        Matcher matcher = Pattern.compile(regex).matcher(decodedBody);
        assertThat(matcher.find()).isTrue();
        return matcher.group(1);
    }

    private static void stubGoogleOAuth(String sub, String email, String name, String refreshToken) {
        String tokenJson = refreshToken != null
                ? """
                  {"access_token":"ya29.mock-access","refresh_token":"%s","scope":"openid email profile"}
                  """.formatted(refreshToken)
                : """
                  {"access_token":"ya29.mock-access","scope":"openid email profile"}
                  """;

        WIREMOCK.stubFor(post(urlPathEqualTo("/oauth2/token"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(tokenJson)));

        WIREMOCK.stubFor(get(urlPathEqualTo("/oauth2/userinfo"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"sub":"%s","email":"%s","email_verified":true,"name":"%s"}
                                """.formatted(sub, email, name))));
    }

    private static String extractQueryParam(String url, String param) {
        String query = URI.create(url).getQuery();
        for (String pair : query.split("&")) {
            String[] kv = pair.split("=", 2);
            if (kv.length == 2 && kv[0].equals(param)) {
                return URLDecoder.decode(kv[1], StandardCharsets.UTF_8);
            }
        }
        throw new IllegalArgumentException("Parametro non trovato: " + param);
    }

    private static Map<String, String> readZipEntries(byte[] zipBytes) throws Exception {
        Map<String, String> entries = new HashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entries.put(entry.getName(), new String(zis.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        return entries;
    }

    record CsrfBundle(Cookie xsrfCookie) {
    }

    record SessionClient(Cookie sessionCookie, CsrfBundle csrf) {
        MockHttpServletRequestBuilder withSession(MockHttpServletRequestBuilder builder) {
            return builder.cookie(sessionCookie);
        }

        MockHttpServletRequestBuilder withSessionAndCsrf(MockHttpServletRequestBuilder builder) {
            return builder
                    .cookie(sessionCookie, csrf.xsrfCookie())
                    .header("X-XSRF-TOKEN", csrf.xsrfCookie().getValue());
        }
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current;

        MutableClock(Instant initial) {
            this.current = new AtomicReference<>(initial);
        }

        void setInstant(Instant instant) {
            this.current.set(instant);
        }

        void advance(Duration delta) {
            this.current.updateAndGet(prev -> prev.plus(delta));
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }
}
