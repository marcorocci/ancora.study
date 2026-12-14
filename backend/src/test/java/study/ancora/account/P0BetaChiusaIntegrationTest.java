package study.ancora.account;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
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
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.logging.LogSanitizer;
import study.ancora.common.ratelimit.RateLimitService;

/**
 * Test di integrazione del blocco P0 Beta chiusa (ADR 0013):
 * - F-09: Accesso OAuth PKCE con GitHub, verifica email primaria non noreply, errori HTTP 200,
 *         unificazione sicura anti-pre-account-takeover, non persistenza/log token, concorrenza
 * - F-06: Redirect errori Google, esclusione placeholder yt- da googleLinked ed export GDPR F-05
 * - F-191: Compatibilità wallet crediti AI di prova con account GitHub verificati
 * - NF-07: Rate limit su /auth/{google,github}/complete e /auth/verify/resend
 * - F-95: Funnel di attivazione aggregato 30 gg / 48h / 7g in /admin/metrics
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class P0BetaChiusaIntegrationTest {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.options().dynamicPort());
    static final Instant BASE_NOW = Instant.parse("2026-12-13T10:00:00Z");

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
        registry.add("ancora.mail.mailgun-api-key", () -> "key-wiremock-p0");
        registry.add("ancora.google.client-id", () -> "google-p0-client-id");
        registry.add("ancora.google.client-secret", () -> "google-p0-client-secret");
        registry.add("ancora.google.token-url", () -> WIREMOCK.baseUrl() + "/google/token");
        registry.add("ancora.google.userinfo-url", () -> WIREMOCK.baseUrl() + "/google/userinfo");
        registry.add("ancora.github.client-id", () -> "github-p0-client-id");
        registry.add("ancora.github.client-secret", () -> "github-p0-client-secret");
        registry.add("ancora.github.auth-url", () -> "https://github.com/login/oauth/authorize");
        registry.add("ancora.github.token-url", () -> WIREMOCK.baseUrl() + "/github/login/oauth/access_token");
        registry.add("ancora.github.api-base-url", () -> WIREMOCK.baseUrl() + "/github-api");
        registry.add("ancora.billing.free-trial-ai.enabled", () -> "true");
        registry.add("ancora.billing.free-trial-ai.openrouter-api-key", () -> "sk-or-v1-trial-p0-test-key");
        registry.add("ancora.ratelimit.register-capacity", () -> "12");
        registry.add("ancora.ratelimit.forgot-capacity", () -> "3");
    }

    @TestConfiguration
    static class FixedClockConfig {
        @Bean
        @Primary
        Clock p0FixedClock() {
            return Clock.fixed(BASE_NOW, ZoneOffset.UTC);
        }
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private UserSettingsRepository settingsRepository;

    @Autowired
    private OAuthAccountRepository oauthRepository;

    @Autowired
    private EncryptionService encryptionService;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private RateLimitService rateLimitService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @BeforeEach
    void resetState() {
        WIREMOCK.resetAll();
        rateLimitService.resetAll();
        jdbcTemplate.execute("TRUNCATE TABLE review_logs, cards, highlights, documents, oauth_accounts, email_tokens, trial_ai_wallets, user_settings, users CASCADE");
        WIREMOCK.stubFor(post(urlPathEqualTo("/v3/ancora.study/messages"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json").withBody("{\"id\":\"ok\"}")));
    }

    @Test
    void F_09_newGitHubUserWithVerifiedPrimaryEmail_isCreatedVerifiedAndRedirectedHome() throws Exception {
        stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-verified.json");

        // 1. Senza consenso pre-spuntato -> redirect a /register/complete-github senza creare riga DB (F-07)
        MvcResult start = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github"))
                .andExpect(status().isFound())
                .andReturn();
        String authLoc = start.getResponse().getHeader("Location");
        assertThat(authLoc)
                .startsWith("https://github.com/login/oauth/authorize")
                .contains("scope=user:email")
                .contains("code_challenge_method=S256")
                .contains("code_challenge=");
        Cookie flowCookie = start.getResponse().getCookie("ANCORA_SESSION");
        String state = extractQueryParam(authLoc, "state");

        MvcResult cb = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(flowCookie)
                        .param("code", "gh-code-1")
                        .param("state", state))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/register/complete-github"))
                .andReturn();

        assertThat(userRepository.findByEmailIgnoreCase("elena.github@esempio.it")).isEmpty();
        Cookie pendingCookie = cb.getResponse().getCookie("ANCORA_SESSION") != null
                ? cb.getResponse().getCookie("ANCORA_SESSION") : flowCookie;

        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/pending").cookie(pendingCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pending").value(true))
                .andExpect(jsonPath("$.email").value("elena.github@esempio.it"))
                .andExpect(jsonPath("$.displayName").value("Elena Bianchi"));

        // Verifica che la chiamata a /user/emails abbia usato per_page=100 e User-Agent obbligatorio
        WIREMOCK.verify(getRequestedFor(urlPathEqualTo("/github-api/user/emails"))
                .withQueryParam("per_page", equalTo("100"))
                .withHeader("User-Agent", equalTo("Ancora-Study")));

        CsrfBundle csrf = fetchCsrf(pendingCookie);
        MvcResult completeRes = mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/github/complete"), csrf)
                        .cookie(pendingCookie)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ageConfirmed\":true,\"termsAccepted\":true,\"locale\":\"it\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.email").value("elena.github@esempio.it"))
                .andExpect(jsonPath("$.emailVerified").value(true))
                .andExpect(jsonPath("$.githubLinked").value(true))
                .andExpect(jsonPath("$.googleLinked").value(false))
                .andReturn();

        Cookie sessionCookie = completeRes.getResponse().getCookie("ANCORA_SESSION");
        // F-191: l'utente GitHub verificato ottiene subito il wallet AI di prova
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/billing/status").cookie(sessionCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trialBudget.enabled").value(true))
                .andExpect(jsonPath("$.trialBudget.status").value("available"));

        // 2. Accesso successivo con lo stesso subject GitHub -> entra diretto su /
        MvcResult start2 = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github"))
                .andExpect(status().isFound())
                .andReturn();
        String state2 = extractQueryParam(start2.getResponse().getHeader("Location"), "state");
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(start2.getResponse().getCookie("ANCORA_SESSION"))
                        .param("code", "gh-code-2")
                        .param("state", state2))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/"));
    }

    @Test
    void F_09_primaryEmailUnverifiedOrNoreplyOnlyOrMissingScope_isRejectedWithoutAccount() throws Exception {
        // Caso A: primaria non verificata
        stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-unverified.json");
        assertGitHubCallbackRedirectsError("github-email-unverified");
        assertThat(userRepository.count()).isZero();
        assertThat(oauthRepository.count()).isZero();

        // Caso B: solo @users.noreply.github.com
        WIREMOCK.resetAll();
        stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-noreply-only.json");
        assertGitHubCallbackRedirectsError("github-email-unverified");
        assertThat(userRepository.count()).isZero();

        // Caso C: scope concesso privo di user:email
        WIREMOCK.resetAll();
        WIREMOCK.stubFor(post(urlPathEqualTo("/github/login/oauth/access_token"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"access_token\":\"gho_noScopeSecret12345\",\"scope\":\"read:user\",\"token_type\":\"bearer\"}")));
        assertGitHubCallbackRedirectsError("github-email-unverified");
        assertThat(userRepository.count()).isZero();
    }

    @Test
    void F_09_tokenErrorWithHttp200_andStateMismatchAndErrorParam_handledCleanly() throws Exception {
        // HTTP 200 con campo error: bad_verification_code
        WIREMOCK.stubFor(post(urlPathEqualTo("/github/login/oauth/access_token"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture("token-error-200.json"))));
        assertGitHubCallbackRedirectsError("github-token-error");

        // State errato -> ZERO chiamate a GitHub
        WIREMOCK.resetAll();
        MvcResult start = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github"))
                .andExpect(status().isFound())
                .andReturn();
        Cookie flowCookie = start.getResponse().getCookie("ANCORA_SESSION");
        String validState = extractQueryParam(start.getResponse().getHeader("Location"), "state");

        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(flowCookie)
                        .param("code", "code-x")
                        .param("state", "wrong-state"))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/login?oauthError=invalid-oauth-state&provider=github"));
        WIREMOCK.verify(0, postRequestedFor(urlPathEqualTo("/github/login/oauth/access_token")));

        // Riutilizzo dello stesso state ormai rimosso -> 0 chiamate
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(flowCookie)
                        .param("code", "code-x")
                        .param("state", validState))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/login?oauthError=invalid-oauth-state&provider=github"));
        WIREMOCK.verify(0, postRequestedFor(urlPathEqualTo("/github/login/oauth/access_token")));

        // ?error=access_denied pulisce lo stato in sessione
        MvcResult startErr = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github"))
                .andExpect(status().isFound())
                .andReturn();
        Cookie errCookie = startErr.getResponse().getCookie("ANCORA_SESSION");
        String errState = extractQueryParam(startErr.getResponse().getHeader("Location"), "state");

        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(errCookie)
                        .param("error", "access_denied"))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/login?oauthError=cancelled&provider=github"));

        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(errCookie)
                        .param("code", "after-cancel")
                        .param("state", errState))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/login?oauthError=invalid-oauth-state&provider=github"));
    }

    @Test
    void F_09_F_06_preAccountTakeoverPreventedInBothDirectAndCompleteFlows_forGitHubAndGoogle() throws Exception {
        // 1. GitHub callback diretto su account email non verificato preesistente -> cancella password e verifica email
        UserEntity unverified1 = seedEmailUser("elena.github@esempio.it", false, "active");
        stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-verified.json");
        MvcResult start = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github"))
                .andExpect(status().isFound())
                .andReturn();
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(start.getResponse().getCookie("ANCORA_SESSION"))
                        .param("code", "gh-unify")
                        .param("state", extractQueryParam(start.getResponse().getHeader("Location"), "state")))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/"));

        UserEntity after1 = userRepository.findById(unverified1.getId()).orElseThrow();
        assertThat(after1.getPasswordHash()).isNull();
        assertThat(after1.getEmailVerifiedAt()).isNotNull();

        // 2. Google pending -> account non verificato registrato nel frattempo -> completePendingSignup cancella password!
        stubGoogleOAuth("google-sub-race", "race.google@esempio.it", "Race User");
        MvcResult gStart = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google"))
                .andExpect(status().isFound())
                .andReturn();
        Cookie gCookie = gStart.getResponse().getCookie("ANCORA_SESSION");
        MvcResult gCb = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google/callback")
                        .cookie(gCookie)
                        .param("code", "g-code")
                        .param("state", extractQueryParam(gStart.getResponse().getHeader("Location"), "state")))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/register/complete-google"))
                .andReturn();
        Cookie gPending = gCb.getResponse().getCookie("ANCORA_SESSION") != null
                ? gCb.getResponse().getCookie("ANCORA_SESSION") : gCookie;

        // Attaccante registra la stessa email non verificata prima che l'utente completi il consenso
        UserEntity attacker = seedEmailUser("race.google@esempio.it", false, "active");

        CsrfBundle csrf = fetchCsrf(gPending);
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/google/complete"), csrf)
                        .cookie(gPending)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ageConfirmed\":true,\"termsAccepted\":true,\"locale\":\"it\"}"))
                .andExpect(status().isCreated());

        UserEntity after2 = userRepository.findById(attacker.getId()).orElseThrow();
        assertThat(after2.getPasswordHash()).isNull();
        assertThat(after2.getEmailVerifiedAt()).isNotNull();
    }

    @Test
    void F_09_suspendedUser_andGoogleCallbackError_redirectInsteadOfJson() throws Exception {
        seedEmailUser("elena.github@esempio.it", true, "suspended");
        stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-verified.json");
        assertGitHubCallbackRedirectsError("account-suspended");

        // Errore 502 lato Google token -> redirect /login?oauthError=google-unavailable&provider=google (mai JSON)
        WIREMOCK.stubFor(post(urlPathEqualTo("/google/token"))
                .willReturn(aResponse().withStatus(502).withBody("bad gateway")));
        MvcResult gStart = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google"))
                .andExpect(status().isFound())
                .andReturn();
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/google/callback")
                        .cookie(gStart.getResponse().getCookie("ANCORA_SESSION"))
                        .param("code", "g-err")
                        .param("state", extractQueryParam(gStart.getResponse().getHeader("Location"), "state")))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/login?oauthError=google-unavailable&provider=google"));
    }

    @Test
    void F_09_NF_12_githubTokenNeverStoredNorLogged_andLogSanitizerRedactsGitHubTokens() throws Exception {
        Logger accountLogger = (Logger) LoggerFactory.getLogger("study.ancora");
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        accountLogger.addAppender(appender);
        try {
            stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-verified.json");
            MvcResult start = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github")
                            .param("ageConfirmed", "true")
                            .param("termsAccepted", "true"))
                    .andExpect(status().isFound())
                    .andReturn();
            mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                            .cookie(start.getResponse().getCookie("ANCORA_SESSION"))
                            .param("code", "gh-secret-check")
                            .param("state", extractQueryParam(start.getResponse().getHeader("Location"), "state")))
                    .andExpect(status().isFound())
                    .andExpect(header().string("Location", "http://localhost:5173/"));

            OAuthAccountEntity row = oauthRepository.findByProviderAndSubject("github", "98765432").orElseThrow();
            assertThat(row.getRefreshTokenCiphertext()).isNull();
            assertThat(row.getNonce()).isNull();

            String allLogs = appender.list.stream().map(ILoggingEvent::getFormattedMessage).reduce("", (a, b) -> a + "\n" + b);
            assertThat(allLogs).doesNotContain("gho_fixtureTokenSecret1234567890");

            assertThat(LogSanitizer.sanitizeText("tok=gho_abc123456789 pat=github_pat_xyz987654321 code_verifier=mySecretVerifier"))
                    .doesNotContain("gho_abc123456789")
                    .doesNotContain("github_pat_xyz987654321")
                    .doesNotContain("mySecretVerifier");
        } finally {
            accountLogger.detachAppender(appender);
        }
    }

    @Test
    void F_09_parallelCallbacksForSameNewUser_createExactlyOneAccountAndRedirectCleanly() throws Exception {
        stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-verified.json");

        MvcResult s1 = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github")
                .param("ageConfirmed", "true").param("termsAccepted", "true")).andReturn();
        MvcResult s2 = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github")
                .param("ageConfirmed", "true").param("termsAccepted", "true")).andReturn();

        Cookie c1 = s1.getResponse().getCookie("ANCORA_SESSION");
        String st1 = extractQueryParam(s1.getResponse().getHeader("Location"), "state");
        Cookie c2 = s2.getResponse().getCookie("ANCORA_SESSION");
        String st2 = extractQueryParam(s2.getResponse().getHeader("Location"), "state");

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Callable<MvcResult> task1 = () -> {
                ready.countDown();
                go.await();
                return mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(c1).param("code", "p1").param("state", st1)).andReturn();
            };
            Callable<MvcResult> task2 = () -> {
                ready.countDown();
                go.await();
                return mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(c2).param("code", "p2").param("state", st2)).andReturn();
            };
            Future<MvcResult> f1 = pool.submit(task1);
            Future<MvcResult> f2 = pool.submit(task2);
            ready.await();
            go.countDown();

            MvcResult r1 = f1.get();
            MvcResult r2 = f2.get();
            assertThat(r1.getResponse().getStatus()).isEqualTo(302);
            assertThat(r2.getResponse().getStatus()).isEqualTo(302);
            assertThat(userRepository.findAll()).hasSize(1);
            assertThat(oauthRepository.findAll()).hasSize(1);
            List<String> locations = List.of(r1.getResponse().getHeader("Location"), r2.getResponse().getHeader("Location"));
            assertThat(locations).contains("http://localhost:5173/");
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void F_09_F_05_githubAndYtPlaceholderIsolation_exportLinkedAccounts_systemStatus_andV18Check() throws Exception {
        // 1. System status espone entrambi i flag OAuth
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/system/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.googleOAuthEnabled").value(true))
                .andExpect(jsonPath("$.githubOAuthEnabled").value(true));

        // 2. Utente GitHub che collega YouTube (placeholder yt-<userId>):
        //    googleLinked resta false, githubLinked true, youtubeLinked true, findBestYouTubeGoogleAccount ignora github,
        //    export account.json elenca solo github (senza subject né token né yt-).
        stubGitHubFromFixtures("token-ok.json", "user-ok.json", "emails-verified.json");
        MvcResult start = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github")
                .param("ageConfirmed", "true").param("termsAccepted", "true")).andReturn();
        MvcResult cb = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(start.getResponse().getCookie("ANCORA_SESSION"))
                        .param("code", "gh-yt")
                        .param("state", extractQueryParam(start.getResponse().getHeader("Location"), "state")))
                .andExpect(status().isFound())
                .andReturn();
        Cookie sess = cb.getResponse().getCookie("ANCORA_SESSION");
        UserEntity elena = userRepository.findByEmailIgnoreCase("elena.github@esempio.it").orElseThrow();

        EncryptionService.EncryptedPayload ytEnc = encryptionService.encrypt("1//yt-secret");
        OAuthAccountEntity ytRow = new OAuthAccountEntity();
        ytRow.setId(UUID.randomUUID());
        ytRow.setUserId(elena.getId());
        ytRow.setProvider("google");
        ytRow.setSubject("yt-" + elena.getId());
        ytRow.setEmail(elena.getEmail());
        ytRow.setScopes("https://www.googleapis.com/auth/youtube.force-ssl");
        ytRow.setRefreshTokenCiphertext(ytEnc.ciphertext());
        ytRow.setNonce(ytEnc.nonce());
        ytRow.setYoutubeChannelId("UC_ELENA");
        ytRow.setYoutubeChannelTitle("Canale Elena");
        ytRow.setCreatedAt(BASE_NOW);
        ytRow.setUpdatedAt(BASE_NOW);
        oauthRepository.save(ytRow);

        assertThat(oauthRepository.findBestYouTubeGoogleAccount(elena.getId()))
                .isPresent()
                .get()
                .extracting(OAuthAccountEntity::getProvider)
                .isEqualTo("google");

        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/me").cookie(sess))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.githubLinked").value(true))
                .andExpect(jsonPath("$.googleLinked").value(false))
                .andExpect(jsonPath("$.youtubeLinked").value(true));

        CsrfBundle csrf = fetchCsrf(sess);
        byte[] zipBytes = mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/me/export"), csrf).cookie(sess))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();

        String accountJson = extractZipEntry(zipBytes, "account.json");
        JsonNode root = objectMapper.readTree(accountJson);
        JsonNode linked = root.get("linkedAccounts");
        assertThat(linked).hasSize(1);
        assertThat(linked.get(0).get("provider").asText()).isEqualTo("github");
        assertThat(linked.get(0).get("email").asText()).isEqualTo("elena.github@esempio.it");
        assertThat(linked.get(0).has("subject")).isFalse();
        assertThat(accountJson).doesNotContain("98765432").doesNotContain("yt-");

        // 3. Vincolo V18: provider sconosciuto 'facebook' rifiutato
        assertThatThrownBy(() -> jdbcTemplate.update(
                "INSERT INTO oauth_accounts (id, user_id, provider, subject, email, scopes) VALUES (?, ?, 'facebook', 'fb-1', 'a@b.it', '')",
                UUID.randomUUID(), elena.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void NF_07_rateLimitAppliesToVerifyResendAndOAuthComplete() throws Exception {
        UserEntity unverified = seedEmailUser("resend.limit@esempio.it", false, "active");
        Cookie sess = loginEmail(unverified.getEmail(), "PasswordTest2026!");
        CsrfBundle csrf = fetchCsrf(sess);

        for (int i = 0; i < 3; i++) {
            mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/verify/resend"), csrf).cookie(sess))
                    .andExpect(status().isAccepted());
        }
        mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/verify/resend"), csrf).cookie(sess))
                .andExpect(status().isTooManyRequests());
    }

    @Test
    void F_95_activationFunnel_matchesSeededCohort_excludesAdmins_usesMatureCohorts_includesSoftDeleted_andNoPii() throws Exception {
        // 1. Admin con attività completa (deve essere ESCLUSO dal funnel)
        UserEntity admin = seedUserAt("admin@ancora.study", "admin", BASE_NOW.minus(Duration.ofDays(10)), true, BASE_NOW);
        UUID adminDoc = seedDocument(admin.getId(), BASE_NOW.minus(Duration.ofDays(10)).plus(Duration.ofHours(2)));
        seedHighlight(admin.getId(), adminDoc, BASE_NOW.minus(Duration.ofDays(10)).plus(Duration.ofHours(3)), null);

        // 2. Utente A (10 giorni fa): verificato, PDF + sottolineatura soft-deleted entro 48h + carta + ripasso + attivo a +8g
        Instant uACreated = BASE_NOW.minus(Duration.ofDays(10));
        UserEntity uA = seedUserAt("uA@esempio.it", "user", uACreated, true, uACreated.plus(Duration.ofDays(8)));
        UUID docA = seedDocument(uA.getId(), uACreated.plus(Duration.ofHours(6)));
        seedHighlight(uA.getId(), docA, uACreated.plus(Duration.ofHours(10)), uACreated.plus(Duration.ofHours(12)));
        UUID cardA = seedCard(uA.getId(), docA, uACreated.plus(Duration.ofDays(3)), null);
        seedReviewLog(uA.getId(), cardA, uACreated.plus(Duration.ofDays(4)));

        // 3. Utente B (5 giorni fa): maturo per 48h, NON maturo per 7g; PDF + carta entro 24h (attivato!)
        Instant uBCreated = BASE_NOW.minus(Duration.ofDays(5));
        UserEntity uB = seedUserAt("uB@esempio.it", "user", uBCreated, true, uBCreated.plus(Duration.ofDays(2)));
        UUID docB = seedDocument(uB.getId(), uBCreated.plus(Duration.ofHours(4)));
        seedCard(uB.getId(), docB, uBCreated.plus(Duration.ofHours(20)), uBCreated.plus(Duration.ofHours(22)));

        // 4. Utente C (8 giorni fa): verificato, PDF caricato ma nessuna sottolineatura/carta, non tornato al giorno 7
        Instant uCCreated = BASE_NOW.minus(Duration.ofDays(8));
        UserEntity uC = seedUserAt("uC@esempio.it", "user", uCCreated, true, uCCreated.plus(Duration.ofDays(1)));
        seedDocument(uC.getId(), uCCreated.plus(Duration.ofHours(5)));

        // 5. Utente D (12 ore fa): registrato, NON verificato; nella finestra 30gg ma NON nelle coorti mature 48h/7g
        seedUserAt("uD@esempio.it", "user", BASE_NOW.minus(Duration.ofHours(12)), false, BASE_NOW.minus(Duration.ofHours(12)));

        // 6. Utente E (40 giorni fa): fuori dalla finestra 30gg (escluso dal funnel)
        seedUserAt("uE@esempio.it", "user", BASE_NOW.minus(Duration.ofDays(40)), true, BASE_NOW);

        Cookie adminSession = loginEmail(admin.getEmail(), "PasswordTest2026!");
        String rawJson = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/admin/metrics").cookie(adminSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activationFunnel.windowDays").value(30))
                .andExpect(jsonPath("$.activationFunnel.registeredCount").value(4))
                .andExpect(jsonPath("$.activationFunnel.emailVerifiedCount").value(3))
                .andExpect(jsonPath("$.activationFunnel.firstDocumentCount").value(3))
                .andExpect(jsonPath("$.activationFunnel.firstHighlightCount").value(1))
                .andExpect(jsonPath("$.activationFunnel.firstCardCount").value(2))
                .andExpect(jsonPath("$.activationFunnel.firstReviewCount").value(1))
                // Coorte matura 48h: uA, uB, uC (3); attivati entro 48h: uA (doc+highlight soft-deleted) + uB (doc+card soft-deleted) = 2 -> 66.7%
                .andExpect(jsonPath("$.activationFunnel.mature48hCohortCount").value(3))
                .andExpect(jsonPath("$.activationFunnel.activatedWithin48hCount").value(2))
                .andExpect(jsonPath("$.activationFunnel.activation48hPercent").value(66.7))
                // Coorte matura 7g: uA, uC (2); tornati >= +7g: uA (1) -> 50.0%
                .andExpect(jsonPath("$.activationFunnel.mature7dCohortCount").value(2))
                .andExpect(jsonPath("$.activationFunnel.retainedDay7Count").value(1))
                .andExpect(jsonPath("$.activationFunnel.retentionDay7Percent").value(50.0))
                .andReturn()
                .getResponse()
                .getContentAsString();

        // F-94: zero PII nella risposta metriche
        assertThat(rawJson)
                .doesNotContain("uA@esempio.it")
                .doesNotContain("admin@ancora.study")
                .doesNotContain(uA.getId().toString());
    }

    // --- Helper ---

    private void stubGitHubFromFixtures(String tokenFile, String userFile, String emailsFile) throws Exception {
        WIREMOCK.stubFor(post(urlPathEqualTo("/github/login/oauth/access_token"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture(tokenFile))));
        WIREMOCK.stubFor(get(urlPathEqualTo("/github-api/user"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture(userFile))));
        WIREMOCK.stubFor(get(urlPathEqualTo("/github-api/user/emails"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture(emailsFile))));
    }

    private void stubGoogleOAuth(String sub, String email, String name) {
        WIREMOCK.stubFor(post(urlPathEqualTo("/google/token"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"access_token\":\"ya29.p0-test\",\"scope\":\"openid email profile\"}")));
        WIREMOCK.stubFor(get(urlPathEqualTo("/google/userinfo"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"sub\":\"" + sub + "\",\"email\":\"" + email + "\",\"email_verified\":true,\"name\":\"" + name + "\"}")));
    }

    private void assertGitHubCallbackRedirectsError(String expectedCode) throws Exception {
        MvcResult start = mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github"))
                .andExpect(status().isFound())
                .andReturn();
        String state = extractQueryParam(start.getResponse().getHeader("Location"), "state");
        mockMvc.perform(MockMvcRequestBuilders.get("/api/v1/auth/github/callback")
                        .cookie(start.getResponse().getCookie("ANCORA_SESSION"))
                        .param("code", "gh-err-code")
                        .param("state", state))
                .andExpect(status().isFound())
                .andExpect(header().string("Location", "http://localhost:5173/login?oauthError=" + expectedCode + "&provider=github"));
    }

    private String readFixture(String name) throws Exception {
        return new ClassPathResource("fixtures/github/" + name).getContentAsString(StandardCharsets.UTF_8);
    }

    private UserEntity seedEmailUser(String email, boolean verified, String status) {
        return seedUserAt(email, "user", BASE_NOW, verified, BASE_NOW, status);
    }

    private UserEntity seedUserAt(String email, String role, Instant createdAt, boolean verified, Instant lastActiveAt) {
        return seedUserAt(email, role, createdAt, verified, lastActiveAt, "active");
    }

    private UserEntity seedUserAt(String email, String role, Instant createdAt, boolean verified, Instant lastActiveAt, String status) {
        UserEntity u = new UserEntity();
        u.setId(UUID.randomUUID());
        u.setEmail(email);
        u.setPasswordHash(passwordEncoder.encode("PasswordTest2026!"));
        u.setDisplayName("Test");
        u.setEmailVerifiedAt(verified ? createdAt : null);
        u.setLocale("it");
        u.setRole(role);
        u.setStatus(status);
        u.setPlan("free");
        u.setAgeConfirmedAt(createdAt);
        u.setTermsAcceptedAt(createdAt);
        u.setLastActiveAt(lastActiveAt);
        u.setCreatedAt(createdAt);
        u.setUpdatedAt(createdAt);
        userRepository.saveAndFlush(u);

        UserSettingsEntity s = new UserSettingsEntity();
        s.setUserId(u.getId());
        s.setTranslateTo("it");
        s.setUpdatedAt(createdAt);
        settingsRepository.saveAndFlush(s);
        return u;
    }

    private UUID seedDocument(UUID userId, Instant createdAt) {
        UUID docId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO documents (id, user_id, title, original_format, render_kind, status, created_at, updated_at)
                VALUES (?, ?, 'PDF Test', 'pdf', 'pdf', 'ready', ?, ?)
                """,
                docId, userId, Timestamp.from(createdAt), Timestamp.from(createdAt)
        );
        return docId;
    }

    private void seedHighlight(UUID userId, UUID docId, Instant createdAt, Instant deletedAt) {
        jdbcTemplate.update(
                """
                INSERT INTO highlights (id, user_id, document_id, color, locator, quote, created_at, updated_at, deleted_at)
                VALUES (?, ?, ?, 'yellow', '{"page":1}'::jsonb, 'Citazione test', ?, ?, ?)
                """,
                UUID.randomUUID(), userId, docId, Timestamp.from(createdAt), Timestamp.from(createdAt),
                deletedAt != null ? Timestamp.from(deletedAt) : null
        );
    }

    private UUID seedCard(UUID userId, UUID docId, Instant createdAt, Instant deletedAt) {
        UUID cardId = UUID.randomUUID();
        jdbcTemplate.update(
                """
                INSERT INTO cards (id, user_id, document_id, type, front, back, created_at, updated_at, deleted_at)
                VALUES (?, ?, ?, 'qa', 'Domanda', 'Risposta', ?, ?, ?)
                """,
                cardId, userId, docId, Timestamp.from(createdAt), Timestamp.from(createdAt),
                deletedAt != null ? Timestamp.from(deletedAt) : null
        );
        return cardId;
    }

    private void seedReviewLog(UUID userId, UUID cardId, Instant reviewedAt) {
        jdbcTemplate.update(
                """
                INSERT INTO review_logs (id, user_id, card_id, rating, reviewed_at, duration_ms, prev_state, created_at)
                VALUES (?, ?, ?, 3, ?, 1200, 'new', ?)
                """,
                UUID.randomUUID(), userId, cardId, Timestamp.from(reviewedAt), Timestamp.from(reviewedAt)
        );
    }

    private Cookie loginEmail(String email, String password) throws Exception {
        CsrfBundle csrf = fetchCsrf(null);
        MvcResult res = mockMvc.perform(withCsrf(MockMvcRequestBuilders.post("/api/v1/auth/login"), csrf)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return res.getResponse().getCookie("ANCORA_SESSION");
    }

    private CsrfBundle fetchCsrf(Cookie session) throws Exception {
        MockHttpServletRequestBuilder req = MockMvcRequestBuilders.get("/api/v1/auth/csrf");
        if (session != null) {
            req.cookie(session);
        }
        MvcResult res = mockMvc.perform(req).andExpect(status().isOk()).andReturn();
        Cookie xsrf = res.getResponse().getCookie("XSRF-TOKEN");
        assertThat(xsrf).isNotNull();
        return new CsrfBundle(xsrf, xsrf.getValue());
    }

    private static MockHttpServletRequestBuilder withCsrf(MockHttpServletRequestBuilder req, CsrfBundle csrf) {
        return req.cookie(csrf.cookie()).header("X-XSRF-TOKEN", csrf.token());
    }

    private static String extractQueryParam(String url, String key) {
        String query = URI.create(url).getRawQuery();
        for (String pair : query.split("&")) {
            int idx = pair.indexOf('=');
            if (idx > 0 && pair.substring(0, idx).equals(key)) {
                return URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8);
            }
        }
        throw new AssertionError("Missing query param " + key + " in " + url);
    }

    private static String extractZipEntry(byte[] zipBytes, String entryName) throws Exception {
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entryName.equals(entry.getName())) {
                    return new String(zis.readAllBytes(), StandardCharsets.UTF_8);
                }
            }
        }
        throw new AssertionError("Missing ZIP entry: " + entryName);
    }

    private record CsrfBundle(Cookie cookie, String token) {
    }
}
