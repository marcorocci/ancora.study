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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.web.client.RestClient;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.logging.LogSanitizer;
import study.ancora.system.AppProperties;

/**
 * Test unitari senza Docker (JUnit 5 + Mockito + WireMock) a copertura della logica P0 (F-09, F-06, F-07, NF-12).
 */
class P0OAuthAndSecurityUnitTest {

    static final WireMockServer WIREMOCK = new WireMockServer(WireMockConfiguration.options().dynamicPort());
    static final Instant NOW = Instant.parse("2026-12-13T10:00:00Z");

    private UserRepository userRepository;
    private UserSettingsRepository settingsRepository;
    private OAuthAccountRepository oauthRepository;
    private SocialAccountLinker socialLinker;
    private GitHubOAuthService service;
    private GitHubOAuthProperties props;

    @BeforeAll
    static void startWireMock() {
        WIREMOCK.start();
    }

    @AfterAll
    static void stopWireMock() {
        WIREMOCK.stop();
    }

    @BeforeEach
    void setUp() {
        WIREMOCK.resetAll();
        userRepository = mock(UserRepository.class);
        settingsRepository = mock(UserSettingsRepository.class);
        oauthRepository = mock(OAuthAccountRepository.class);
        when(userRepository.save(any(UserEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(settingsRepository.save(any(UserSettingsEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(oauthRepository.save(any(OAuthAccountEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        socialLinker = new SocialAccountLinker(userRepository, settingsRepository);
        props = new GitHubOAuthProperties(
                "gh-client-id",
                "gh-client-secret",
                "https://github.com/login/oauth/authorize",
                WIREMOCK.baseUrl() + "/login/oauth/access_token",
                WIREMOCK.baseUrl() + "/api",
                "http://localhost:5173/api/v1/auth/github/callback"
        );
        service = new GitHubOAuthService(
                props,
                userRepository,
                oauthRepository,
                socialLinker,
                new TokenHasher(),
                RestClient.builder(),
                Clock.fixed(NOW, ZoneOffset.UTC)
        );
    }

    @Test
    void F_09_pkceAuthUrl_andCallbackWithVerifiedPrimaryEmail_neverStoresToken() throws Exception {
        stubFixtures("token-ok.json", "user-ok.json", "emails-verified.json");
        when(oauthRepository.findByProviderAndSubject("github", "98765432")).thenReturn(Optional.empty());
        when(userRepository.findByEmailIgnoreCase("elena.github@esempio.it")).thenReturn(Optional.empty());

        MockHttpSession session = new MockHttpSession();
        String url = service.startAuthorization(session, true, true, "it");
        assertThat(url)
                .contains("scope=user:email")
                .contains("code_challenge_method=S256")
                .contains("code_challenge=");
        String state = extractQueryParam(url, "state");

        GitHubOAuthService.CallbackOutcome outcome = service.handleCallback(session, "code-123", state);
        assertThat(outcome.requiresConsentCompletion()).isFalse();
        assertThat(outcome.user().getEmail()).isEqualTo("elena.github@esempio.it");
        assertThat(outcome.user().getDisplayName()).isEqualTo("Elena Bianchi");
        assertThat(outcome.user().getEmailVerifiedAt()).isEqualTo(NOW);

        ArgumentCaptor<OAuthAccountEntity> oauthCap = ArgumentCaptor.forClass(OAuthAccountEntity.class);
        verify(oauthRepository).save(oauthCap.capture());
        assertThat(oauthCap.getValue().getProvider()).isEqualTo("github");
        assertThat(oauthCap.getValue().getSubject()).isEqualTo("98765432");
        assertThat(oauthCap.getValue().getRefreshTokenCiphertext()).isNull();
        assertThat(oauthCap.getValue().getNonce()).isNull();

        WIREMOCK.verify(getRequestedFor(urlPathEqualTo("/api/user/emails"))
                .withQueryParam("per_page", equalTo("100"))
                .withHeader("User-Agent", equalTo("Ancora-Study")));
    }

    @Test
    void F_09_rejectsUnverifiedOrNoreplyOrHttp200TokenError_andBadStateNeverCallsGitHub() throws Exception {
        // 1. Primaria non verificata
        stubFixtures("token-ok.json", "user-ok.json", "emails-unverified.json");
        MockHttpSession s1 = new MockHttpSession();
        String st1 = extractQueryParam(service.startAuthorization(s1, true, true, "it"), "state");
        assertThatThrownBy(() -> service.handleCallback(s1, "c1", st1))
                .isInstanceOf(ApiProblemException.class)
                .extracting("code").isEqualTo("github-email-unverified");

        // 2. Solo @users.noreply.github.com
        WIREMOCK.resetAll();
        stubFixtures("token-ok.json", "user-ok.json", "emails-noreply-only.json");
        MockHttpSession s2 = new MockHttpSession();
        String st2 = extractQueryParam(service.startAuthorization(s2, true, true, "it"), "state");
        assertThatThrownBy(() -> service.handleCallback(s2, "c2", st2))
                .isInstanceOf(ApiProblemException.class)
                .extracting("code").isEqualTo("github-email-unverified");

        // 3. HTTP 200 con campo error
        WIREMOCK.resetAll();
        WIREMOCK.stubFor(post(urlPathEqualTo("/login/oauth/access_token"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture("token-error-200.json"))));
        MockHttpSession s3 = new MockHttpSession();
        String st3 = extractQueryParam(service.startAuthorization(s3, true, true, "it"), "state");
        assertThatThrownBy(() -> service.handleCallback(s3, "c3", st3))
                .isInstanceOf(ApiProblemException.class)
                .extracting("code").isEqualTo("github-token-error");

        // 4. State errato -> 0 chiamate HTTP verso GitHub
        WIREMOCK.resetAll();
        MockHttpSession s4 = new MockHttpSession();
        service.startAuthorization(s4, true, true, "it");
        assertThatThrownBy(() -> service.handleCallback(s4, "c4", "bad-state"))
                .isInstanceOf(ApiProblemException.class)
                .extracting("code").isEqualTo("invalid-oauth-state");
        WIREMOCK.verify(0, postRequestedFor(urlPathEqualTo("/login/oauth/access_token")));
        verify(userRepository, never()).save(any());
    }

    @Test
    void F_09_F_06_completePendingSignupClearsUnverifiedPassword_andControllerRedirectsErrors() throws Exception {
        stubFixtures("token-ok.json", "user-ok.json", "emails-verified.json");
        when(oauthRepository.findByProviderAndSubject("github", "98765432")).thenReturn(Optional.empty());
        when(userRepository.findByEmailIgnoreCase("elena.github@esempio.it")).thenReturn(Optional.empty());

        MockHttpSession session = new MockHttpSession();
        String state = extractQueryParam(service.startAuthorization(session, false, false, "it"), "state");
        GitHubOAuthService.CallbackOutcome pendingOutcome = service.handleCallback(session, "code-p", state);
        assertThat(pendingOutcome.requiresConsentCompletion()).isTrue();

        // Account non verificato creato nel frattempo (pre-account takeover race)
        UserEntity unverified = new UserEntity();
        unverified.setId(UUID.randomUUID());
        unverified.setEmail("elena.github@esempio.it");
        unverified.setPasswordHash("argon2-attacker-hash");
        unverified.setEmailVerifiedAt(null);
        unverified.setStatus("active");
        when(userRepository.findByEmailIgnoreCase("elena.github@esempio.it")).thenReturn(Optional.of(unverified));

        UserEntity linked = service.completePendingSignup(session, new AuthDtos.CompleteGoogleRequest(true, true, "it"));
        assertThat(linked.getPasswordHash()).isNull();
        assertThat(linked.getEmailVerifiedAt()).isEqualTo(NOW);

        // Controller: DataIntegrityViolationException al commit -> redirect pulito /login?oauthError=retry&provider=github
        GitHubOAuthService mockSvc = mock(GitHubOAuthService.class);
        when(mockSvc.handleCallback(any(), any(), any())).thenThrow(new DataIntegrityViolationException("duplicate"));
        GitHubAuthController controller = new GitHubAuthController(
                mockSvc,
                mock(AccountService.class),
                mock(SessionManager.class),
                mock(GuestGuard.class),
                new AppProperties("0.1.0", "test", "http://localhost:5173", "http://localhost:3900", java.util.List.of("it", "en"))
        );
        ResponseEntity<Void> res = controller.processGitHubCallback(
                "c", "s", null, new MockHttpServletRequest(), new MockHttpServletResponse());
        assertThat(res.getStatusCode().value()).isEqualTo(302);
        assertThat(res.getHeaders().getLocation()).hasToString("http://localhost:5173/login?oauthError=retry&provider=github");

        // LogSanitizer + placeholder yt- helper + toString redatti
        assertThat(LogSanitizer.sanitizeText("gho_secretToken12345 github_pat_secret99999 code_verifier=abc123"))
                .doesNotContain("gho_secretToken12345")
                .doesNotContain("github_pat_secret99999")
                .doesNotContain("abc123");
        assertThat(SocialAccountLinker.isYouTubePlaceholderSubject("yt-" + UUID.randomUUID())).isTrue();
        assertThat(SocialAccountLinker.isYouTubePlaceholderSubject("98765432")).isFalse();
        assertThat(props.toString()).doesNotContain("gh-client-secret");
    }

    private void stubFixtures(String tokenFile, String userFile, String emailsFile) throws Exception {
        WIREMOCK.stubFor(post(urlPathEqualTo("/login/oauth/access_token"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture(tokenFile))));
        WIREMOCK.stubFor(get(urlPathEqualTo("/api/user"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture(userFile))));
        WIREMOCK.stubFor(get(urlPathEqualTo("/api/user/emails"))
                .willReturn(aResponse().withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody(readFixture(emailsFile))));
    }

    private static String readFixture(String name) throws Exception {
        return new ClassPathResource("fixtures/github/" + name).getContentAsString(StandardCharsets.UTF_8);
    }

    private static String extractQueryParam(String url, String key) {
        for (String pair : URI.create(url).getRawQuery().split("&")) {
            int idx = pair.indexOf('=');
            if (idx > 0 && pair.substring(0, idx).equals(key)) {
                return URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8);
            }
        }
        throw new AssertionError("Missing param " + key);
    }
}
