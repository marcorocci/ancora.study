package study.ancora.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.SampleDocumentService;
import study.ancora.library.SampleGuideSeedService;
import study.ancora.library.SamplePdfGenerator;
import study.ancora.library.pipeline.CoverWebpGenerator;

/**
 * Unit test della sandbox ospite (F-67, ADR 0016):
 * - kill-switch disabled -> 503 guest-demo-disabled
 * - errore S3 prima della TX DB -> zero righe DB e zero stats
 * - cap max-active / rollback DB dopo upload S3 -> cleanup chiavi S3 senza orfani
 * - sicurezza cleanup worker su errore S3 (non elimina riga DB) e su deleted==0 (non incrementa stats)
 * - percorso veloce request-attribute + fallback DB di GuestGuard
 * - corrispondenza verbatim tra quote pre-popolate IT/EN e testo estratto dal vero PDF generato
 */
class GuestSandboxUnitTest {

    private static final Instant NOW = Instant.parse("2026-12-18T12:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    @AfterEach
    void cleanupContext() {
        SecurityContextHolder.clearContext();
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void launchOrResumeGuest_whenDisabled_throws503BeforeAnyS3OrDbWork() {
        GuestSandboxProperties disabledProps = new GuestSandboxProperties(false, 24, 500, "0 37 * * * *");
        SamplePdfGenerator pdfGen = mock(SamplePdfGenerator.class);
        SampleDocumentService sampleDocs = mock(SampleDocumentService.class);
        AccountService accountService = mock(AccountService.class);
        UserRepository userRepo = mock(UserRepository.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        PlatformTransactionManager txMgr = stubTxManager();

        GuestSandboxService service = new GuestSandboxService(
                disabledProps, pdfGen, sampleDocs, accountService, userRepo, jdbc, txMgr, FIXED_CLOCK
        );

        assertThatThrownBy(() -> service.launchOrResumeGuest("it"))
                .isInstanceOf(ApiProblemException.class)
                .satisfies(ex -> {
                    ApiProblemException ape = (ApiProblemException) ex;
                    assertThat(ape.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(ape.getCode()).isEqualTo("guest-demo-disabled");
                });

        verify(pdfGen, never()).getWelcomeGuide(anyString());
        verify(sampleDocs, never()).uploadSampleAssetsToS3(any(), any(), any());
        verify(userRepo, never()).saveAndFlush(any());
    }

    @Test
    void launchOrResumeGuest_whenS3UploadFails_leavesZeroUsersAndZeroStats() {
        GuestSandboxProperties props = new GuestSandboxProperties(true, 24, 500, "0 37 * * * *");
        SamplePdfGenerator pdfGen = new SamplePdfGenerator(new CoverWebpGenerator());
        SampleDocumentService sampleDocs = mock(SampleDocumentService.class);
        AccountService accountService = mock(AccountService.class);
        UserRepository userRepo = mock(UserRepository.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        PlatformTransactionManager txMgr = stubTxManager();

        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Timestamp.class))).thenReturn(0L);
        doThrow(new RuntimeException("Simulated Garage S3 outage"))
                .when(sampleDocs)
                .uploadSampleAssetsToS3(anyString(), anyString(), any(SamplePdfGenerator.GeneratedSamplePdf.class));

        GuestSandboxService service = new GuestSandboxService(
                props, pdfGen, sampleDocs, accountService, userRepo, jdbc, txMgr, FIXED_CLOCK
        );

        assertThatThrownBy(() -> service.launchOrResumeGuest("en"))
                .isInstanceOf(RuntimeException.class)
                .hasMessageContaining("Simulated Garage S3 outage");

        verify(userRepo, never()).saveAndFlush(any());
        verify(jdbc, never()).update(anyString(), any(), any());
    }

    @Test
    void launchOrResumeGuest_whenDbTransactionFailsAfterS3Upload_cleansUpUploadedS3Objects() {
        GuestSandboxProperties props = new GuestSandboxProperties(true, 24, 2, "0 37 * * * *");
        SamplePdfGenerator pdfGen = new SamplePdfGenerator(new CoverWebpGenerator());
        SampleDocumentService sampleDocs = mock(SampleDocumentService.class);
        AccountService accountService = mock(AccountService.class);
        UserRepository userRepo = mock(UserRepository.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        PlatformTransactionManager txMgr = stubTxManager();

        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Timestamp.class)))
                .thenReturn(0L) // pre-check outside TX
                .thenReturn(2L); // re-check inside TX hits maxActive=2!

        GuestSandboxService service = new GuestSandboxService(
                props, pdfGen, sampleDocs, accountService, userRepo, jdbc, txMgr, FIXED_CLOCK
        );

        assertThatThrownBy(() -> service.launchOrResumeGuest("it"))
                .isInstanceOf(ApiProblemException.class)
                .satisfies(ex -> {
                    ApiProblemException ape = (ApiProblemException) ex;
                    assertThat(ape.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(ape.getCode()).isEqualTo("guest-demo-capacity-reached");
                });

        verify(sampleDocs).deleteS3ObjectsQuietly(anyList(), any(UUID.class));
        verify(userRepo, never()).saveAndFlush(any());
    }

    @Test
    @SuppressWarnings("unchecked")
    void cleanupService_defersDbDeleteWhenS3PurgeFails_andSkipsStatsWhenDeletedZero() {
        AccountService accountService = mock(AccountService.class);
        SessionManager sessionManager = mock(SessionManager.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        PlatformTransactionManager txMgr = stubTxManager();

        UUID guestS3Fail = UUID.randomUUID();
        UUID guestAlreadyGone = UUID.randomUUID();

        when(jdbc.query(anyString(), any(RowMapper.class), any(Timestamp.class), anyInt()))
                .thenAnswer(inv -> {
                    RowMapper<?> mapper = inv.getArgument(1);
                    java.sql.ResultSet rs1 = mock(java.sql.ResultSet.class);
                    when(rs1.getObject("id", UUID.class)).thenReturn(guestS3Fail);
                    when(rs1.getTimestamp("created_at")).thenReturn(Timestamp.from(NOW.minusSeconds(90_000)));
                    java.sql.ResultSet rs2 = mock(java.sql.ResultSet.class);
                    when(rs2.getObject("id", UUID.class)).thenReturn(guestAlreadyGone);
                    when(rs2.getTimestamp("created_at")).thenReturn(Timestamp.from(NOW.minusSeconds(90_000)));
                    return List.of(mapper.mapRow(rs1, 0), mapper.mapRow(rs2, 1));
                });

        when(accountService.tryPurgeUserStoragePrefix(guestS3Fail)).thenReturn(false);
        when(accountService.tryPurgeUserStoragePrefix(guestAlreadyGone)).thenReturn(true);
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), eq(guestAlreadyGone), eq(guestAlreadyGone), eq(guestAlreadyGone), eq(guestAlreadyGone)))
                .thenReturn(true);
        when(jdbc.update(eq("DELETE FROM users WHERE id = ? AND is_guest = TRUE"), eq(guestAlreadyGone)))
                .thenReturn(0);

        GuestCleanupService cleanup = new GuestCleanupService(accountService, sessionManager, jdbc, txMgr, FIXED_CLOCK);
        int purged = cleanup.purgeExpiredGuests();

        assertThat(purged).isZero();
        verify(sessionManager, never()).deleteAllUserSessions(guestS3Fail);
        verify(jdbc, never()).update(eq("DELETE FROM users WHERE id = ? AND is_guest = TRUE"), eq(guestS3Fail));
        verify(sessionManager).deleteAllUserSessions(guestAlreadyGone);
        // Poiché DELETE ha restituito 0, guest_demo_daily_stats NON viene incrementata
        verify(jdbc, never()).update(anyString(), any(java.sql.Date.class), any(Timestamp.class));
    }

    @Test
    void guestGuard_usesRequestAttributeCacheAndFallsBackToJdbc() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        GuestGuard guard = new GuestGuard(jdbc, FIXED_CLOCK);
        UUID guestId = UUID.randomUUID();
        UUID realId = UUID.randomUUID();

        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(GuestGuard.ATTR_USER_ID, guestId);
        req.setAttribute(GuestGuard.ATTR_IS_GUEST, Boolean.TRUE);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));

        assertThat(guard.isGuest(guestId)).isTrue();
        assertThatThrownBy(() -> guard.requireNonGuest(guestId))
                .isInstanceOf(ApiProblemException.class)
                .satisfies(ex -> {
                    ApiProblemException ape = (ApiProblemException) ex;
                    assertThat(ape.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(ape.getCode()).isEqualTo("guest-action-not-allowed");
                });
        verify(jdbc, never()).query(anyString(), any(RowMapper.class), any());

        // Fallback quando l'ID non coincide con l'attributo di richiesta
        when(jdbc.query(anyString(), any(RowMapper.class), eq(realId))).thenReturn(List.of(Boolean.FALSE));
        assertThat(guard.isGuest(realId)).isFalse();
        guard.requireNonGuest(realId);
    }

    @Test
    void sampleGuideSeed_verbatimQuotesExistOnExpectedPdfPagesForItAndEn() throws Exception {
        SamplePdfGenerator pdfGen = new SamplePdfGenerator(new CoverWebpGenerator());
        ObjectMapper mapper = new ObjectMapper();

        for (String lang : List.of("it", "en")) {
            SamplePdfGenerator.GeneratedSamplePdf generated = pdfGen.getWelcomeGuide(lang);
            List<String> capturedQuotes = new java.util.ArrayList<>();
            List<Integer> capturedPages = new java.util.ArrayList<>();

            JdbcTemplate jdbc = mock(JdbcTemplate.class);
            when(jdbc.update(anyString(), any(Object[].class))).thenAnswer(inv -> {
                String sql = inv.getArgument(0);
                if (sql.contains("INSERT INTO highlights")) {
                    String locatorJson = inv.getArgument(5);
                    String quote = inv.getArgument(6);
                    capturedPages.add(mapper.readTree(locatorJson).get("page").asInt());
                    capturedQuotes.add(quote);
                }
                return 1;
            });

            SampleGuideSeedService seedService = new SampleGuideSeedService(jdbc, mapper);
            seedService.seedForNewSampleDocument(UUID.randomUUID(), UUID.randomUUID(), generated, NOW);

            assertThat(capturedQuotes).hasSize(2);
            assertThat(capturedPages).containsExactly(1, 2);

            try (PDDocument pdDoc = Loader.loadPDF(generated.pdfBytes())) {
                for (int i = 0; i < capturedQuotes.size(); i++) {
                    int pageNum = capturedPages.get(i);
                    PDFTextStripper stripper = new PDFTextStripper();
                    stripper.setStartPage(pageNum);
                    stripper.setEndPage(pageNum);
                    String pageText = normalizeWhitespace(stripper.getText(pdDoc));
                    assertThat(pageText)
                            .as("Verbatim highlight %d on page %d (%s)", i + 1, pageNum, lang)
                            .contains(normalizeWhitespace(capturedQuotes.get(i)));
                }
            }
        }
    }

    private static String normalizeWhitespace(String raw) {
        return raw.replaceAll("\\s+", " ").trim();
    }

    private static PlatformTransactionManager stubTxManager() {
        PlatformTransactionManager txMgr = mock(PlatformTransactionManager.class);
        when(txMgr.getTransaction(any(TransactionDefinition.class))).thenReturn(new SimpleTransactionStatus());
        return txMgr;
    }
}
