package study.ancora.exam;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsEntity;
import study.ancora.account.UserSettingsRepository;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.billing.BillingPlans;
import study.ancora.common.ratelimit.RateLimitService;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Test di integrazione completi per la Fase 16 — Modalità Esame (F-160..F-165, F-05, F-93, NF-03, ADR 0007).
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"api", "test"})
@Testcontainers(disabledWithoutDocker = true)
class ExamModeIntegrationTest {

    private static final String USER_PASS = "PasswordFase16Sicura!";
    private static final Instant BASE_TIME = Instant.parse("2026-12-01T10:00:00Z");

    @Container
    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("pgvector/pgvector:pg17").asCompatibleSubstituteFor("postgres")
    );

    static final MutableTestClock TEST_CLOCK = new MutableTestClock(BASE_TIME);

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
    private UserSettingsRepository settingsRepository;
    @Autowired
    private DocumentRepository documentRepository;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private BillingEntitlementService entitlementService;
    @Autowired
    private RateLimitService rateLimitService;

    @BeforeEach
    void resetState() {
        TEST_CLOCK.setInstant(BASE_TIME);
        rateLimitService.resetAll();
    }

    @Test
    void F_160_F_165_crudValidationsProPassGatingDowngradeZeroLockInAndGdprExport() throws Exception {
        AuthUser freeUser = createAuthenticatedUser("free-f16-" + UUID.randomUUID() + "@ancora.study", "Europe/Rome");
        UUID pdfId = insertReadyDocument(freeUser.userId(), "Manuale Algoritmi", "pdf", 300, null);
        UUID projectId = createProject(freeUser, "Esame Algoritmi", List.of(pdfId));

        // 1. Utente Free riceve 402 pro-plan-required su PUT /exam, GET /overview, GET /queue
        mockMvc.perform(withCsrf(freeUser, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Appello Gennaio",
                                "examDate", "2026-12-20",
                                "reviewOnlyDays", 3
                        ))))
                .andExpect(status().isPaymentRequired())
                .andExpect(jsonPath("$.code").value("pro-plan-required"));

        mockMvc.perform(withSession(freeUser, get("/api/v1/projects/{id}/exam/overview", projectId)))
                .andExpect(status().isPaymentRequired())
                .andExpect(jsonPath("$.code").value("pro-plan-required"));

        mockMvc.perform(withSession(freeUser, get("/api/v1/projects/{id}/exam/queue", projectId)))
                .andExpect(status().isPaymentRequired())
                .andExpect(jsonPath("$.code").value("pro-plan-required"));

        // GET /exams restituisce sempre 200 [] anche per Free
        mockMvc.perform(withSession(freeUser, get("/api/v1/exams")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));

        // 2. Attiva Pass Sessione d'Esame 90 giorni (F-152) dalla tabella sorgente billing_subscriptions
        grantSessionPass(freeUser.userId(), BASE_TIME.plus(90, ChronoUnit.DAYS));

        // Validazioni 400: data nel passato, > +365 gg, reviewOnlyDays = 15, titolo > 200 char
        mockMvc.perform(withCsrf(freeUser, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("examDate", "2026-11-30"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("exam-date-invalid"));

        mockMvc.perform(withCsrf(freeUser, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("examDate", "2027-12-05"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("exam-date-invalid"));

        mockMvc.perform(withCsrf(freeUser, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "examDate", "2026-12-20",
                                "reviewOnlyDays", 15
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("exam-review-days-invalid"));

        mockMvc.perform(withCsrf(freeUser, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "A".repeat(201),
                                "examDate", "2026-12-20"
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("exam-title-too-long"));

        // 3. Creazione esame + secondo PUT idempotente che preserva id e createdAt senza duplicati
        MvcResult firstPut = mockMvc.perform(withCsrf(freeUser, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Appello Invernale",
                                "examDate", "2026-12-11",
                                "reviewOnlyDays", 2
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.daysLeft").value(10))
                .andExpect(jsonPath("$.phase").value("READING"))
                .andReturn();
        JsonNode created = objectMapper.readTree(firstPut.getResponse().getContentAsString());
        String examId = created.get("id").asText();
        String createdAt = created.get("createdAt").asText();

        TEST_CLOCK.advance(ChronoUnit.HOURS, 2);
        mockMvc.perform(withCsrf(freeUser, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", "Appello Aggiornato",
                                "examDate", "2026-12-11",
                                "reviewOnlyDays", 2
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(examId))
                .andExpect(jsonPath("$.createdAt").value(createdAt))
                .andExpect(jsonPath("$.title").value("Appello Aggiornato"));

        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM study_exams WHERE project_id = ?", Integer.class, projectId
        );
        assertThat(count).isEqualTo(1);

        // Salva anche un TOC sul PDF
        mockMvc.perform(withCsrf(freeUser, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "items", List.of(
                                        Map.of("label", "Capitolo 1", "pageNumber", 1),
                                        Map.of("label", "Capitolo 2", "pageNumber", 100)
                                )
                        ))))
                .andExpect(status().isNoContent());

        // 4. Downgrade a Free: i dati restano intatti; GET /exam, GET /exams, export GDPR e DELETE restano permessi
        expireAllPlans(freeUser.userId());

        mockMvc.perform(withSession(freeUser, get("/api/v1/projects/{id}/exam", projectId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(examId))
                .andExpect(jsonPath("$.title").value("Appello Aggiornato"));

        mockMvc.perform(withSession(freeUser, get("/api/v1/exams")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));

        mockMvc.perform(withSession(freeUser, get("/api/v1/projects/{id}/exam/overview", projectId)))
                .andExpect(status().isPaymentRequired());

        // Export GDPR include exams.json e document_tocs.json anche da Free
        MvcResult exportRes = mockMvc.perform(withCsrf(freeUser, post("/api/v1/me/export")))
                .andExpect(status().isOk())
                .andReturn();
        Map<String, String> zipEntries = unzipToMap(exportRes.getResponse().getContentAsByteArray());
        assertThat(zipEntries).containsKeys("exams.json", "document_tocs.json");
        assertThat(zipEntries.get("exams.json")).contains("Appello Aggiornato");
        assertThat(zipEntries.get("document_tocs.json")).contains("Capitolo 1");

        // DELETE esame permesso anche da Free (zero lock-in)
        mockMvc.perform(withCsrf(freeUser, delete("/api/v1/projects/{id}/exam", projectId)))
                .andExpect(status().isNoContent());

        mockMvc.perform(withSession(freeUser, get("/api/v1/projects/{id}/exam", projectId)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("exam-not-found"));
    }

    @Test
    void NF_03_B6_multiUserIsolationReturns404Before402OnAllExamAndProjectStudyEndpoints() throws Exception {
        AuthUser ownerPro = createAuthenticatedUser("owner-f16-" + UUID.randomUUID() + "@ancora.study", "Europe/Rome");
        AuthUser otherFree = createAuthenticatedUser("other-free-" + UUID.randomUUID() + "@ancora.study", "Europe/Rome");
        AuthUser otherPro = createAuthenticatedUser("other-pro-" + UUID.randomUUID() + "@ancora.study", "Europe/Rome");
        entitlementService.grantAdminPlan(ownerPro.userId(), null, "owner-test");
        entitlementService.grantAdminPlan(otherPro.userId(), null, "other-pro-test");

        UUID docId = insertReadyDocument(ownerPro.userId(), "Libro Riservato", "pdf", 120, null);
        UUID projectId = createProject(ownerPro, "Progetto Riservato", List.of(docId));
        mockMvc.perform(withCsrf(ownerPro, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("examDate", "2026-12-20"))))
                .andExpect(status().isOk());

        // B6: SIA utente B Free SIA utente B Pro ricevono SEMPRE 404 (mai 402!)
        for (AuthUser intruder : List.of(otherFree, otherPro)) {
            mockMvc.perform(withSession(intruder, get("/api/v1/projects/{id}/exam", projectId)))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("project-not-found"));

            mockMvc.perform(withCsrf(intruder, put("/api/v1/projects/{id}/exam", projectId))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("examDate", "2026-12-25"))))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("project-not-found"));

            mockMvc.perform(withCsrf(intruder, delete("/api/v1/projects/{id}/exam", projectId)))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("project-not-found"));

            mockMvc.perform(withSession(intruder, get("/api/v1/projects/{id}/exam/overview", projectId)))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("project-not-found"));

            mockMvc.perform(withSession(intruder, get("/api/v1/projects/{id}/exam/queue", projectId)))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("project-not-found"));

            mockMvc.perform(withCsrf(intruder, put("/api/v1/documents/{id}/toc", docId))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "items", List.of(Map.of("label", "Cap 1", "pageNumber", 1))
                            ))))
                    .andExpect(status().isNotFound());

            // Colma la lacuna esistente sui filtri ?project= di /review/queue e /review/stats
            mockMvc.perform(withSession(intruder, get("/api/v1/review/queue").param("project", projectId.toString())))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("project-not-found"));

            mockMvc.perform(withSession(intruder, get("/api/v1/review/stats").param("project", projectId.toString())))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("project-not-found"));
        }
    }

    @Test
    void F_161_F_162_F_163_F_93_overviewMasteryHiddenDocsPureReadsEmptyProjectAndCascade() throws Exception {
        AuthUser user = createAuthenticatedUser("overview-f16-" + UUID.randomUUID() + "@ancora.study", "Europe/Rome");
        entitlementService.grantAdminPlan(user.userId(), null, "pro");

        // 1. Progetto vuoto (0 sorgenti) + progetto con sorgente processing e metadati null -> 200 pulito
        UUID emptyProject = createProject(user, "Progetto Vuoto", List.of());
        mockMvc.perform(withCsrf(user, put("/api/v1/projects/{id}/exam", emptyProject))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("examDate", "2026-12-11", "reviewOnlyDays", 2))))
                .andExpect(status().isOk());

        mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/overview", emptyProject)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.overallMastery.level").value("EMPTY"))
                .andExpect(jsonPath("$.sources.length()").value(0));

        // 2. Progetto reale con PDF (300 pag al 40%), Media con capitoli e PDF oscurato (F-93)
        UUID pdfId = insertReadyDocument(user.userId(), "Manuale Fisica", "pdf", 300, null);
        UUID hiddenPdfId = insertReadyDocument(user.userId(), "Dispensa Oscurata", "pdf", 100, null);
        UUID mediaId = insertReadyDocument(user.userId(), "Lezione 01", "media", null, 3_600_000L);
        UUID processingId = insertDocument(user.userId(), "Slide In Coda", "pdf", null, null, "processing");

        // Salva posizione 40% sul PDF (180 pag rimanenti su 8 giorni di lettura = 23 pag/giorno)
        jdbcTemplate.update(
                "INSERT INTO reading_positions (user_id, document_id, locator, progress, updated_at) VALUES (?, ?, ?::jsonb, ?, ?)",
                user.userId(), pdfId, "{\"kind\":\"pdf\",\"page\":120}", 0.40, Timestamp.from(BASE_TIME)
        );

        // Inserisce capitoli media
        jdbcTemplate.update(
                "INSERT INTO media_chapters (id, user_id, document_id, idx, start_ms, end_ms, title, source) VALUES (?, ?, ?, 0, 0, 1800000, 'Introduzione', 'manual')",
                UUID.randomUUID(), user.userId(), mediaId
        );

        // Inserisce carte: 1 solida e 1 unstudied sul PDF, 1 sul media, 2 sul documento oscurato
        insertCard(user.userId(), pdfId, "{\"kind\":\"pdf\",\"page\":12}", "review", 120.0, 4.0,
                BASE_TIME.minus(1, ChronoUnit.DAYS), BASE_TIME.plus(30, ChronoUnit.DAYS));
        insertCard(user.userId(), pdfId, "{\"kind\":\"pdf\",\"page\":150}", "new", null, null,
                null, BASE_TIME.minus(1, ChronoUnit.HOURS));
        insertCard(user.userId(), mediaId, "{\"kind\":\"media\",\"start_ms\":5000}", "review", 120.0, 4.0,
                BASE_TIME.minus(1, ChronoUnit.DAYS), BASE_TIME.plus(30, ChronoUnit.DAYS));
        insertCard(user.userId(), hiddenPdfId, "{\"kind\":\"pdf\",\"page\":5}", "new", null, null,
                null, BASE_TIME.minus(2, ChronoUnit.HOURS));
        insertCard(user.userId(), hiddenPdfId, "{\"kind\":\"pdf\",\"page\":6}", "review", 1.0, 5.0,
                BASE_TIME.minus(1, ChronoUnit.DAYS), BASE_TIME.plus(2, ChronoUnit.DAYS));

        UUID projectId = createProject(user, "Esame Fisica", List.of(pdfId, hiddenPdfId, mediaId, processingId));
        mockMvc.perform(withCsrf(user, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("examDate", "2026-12-11", "reviewOnlyDays", 2))))
                .andExpect(status().isOk());

        // Salva TOC sul PDF
        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "items", List.of(
                                        Map.of("label", "Cinematica", "pageNumber", 1),
                                        Map.of("label", "Dinamica", "pageNumber", 100)
                                )
                        ))))
                .andExpect(status().isNoContent());

        // Oscura hiddenPdfId (F-93)
        jdbcTemplate.update("UPDATE documents SET hidden_at = ? WHERE id = ?", Timestamp.from(BASE_TIME), hiddenPdfId);

        // Verifica che PUT /toc su documento oscurato restituisca 404
        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", hiddenPdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "items", List.of(Map.of("label", "Cap 1", "pageNumber", 1))
                        ))))
                .andExpect(status().isNotFound());

        // Salva timestamp prima delle letture per verificare Invariante 5 (letture pure)
        Instant lastOpenedBefore = jdbcTemplate.queryForObject(
                "SELECT last_opened_at FROM documents WHERE id = ?", Instant.class, pdfId
        );
        Instant projectUpdatedBefore = jdbcTemplate.queryForObject(
                "SELECT updated_at FROM study_projects WHERE id = ?", Instant.class, projectId
        );

        // Overview: 3 sorgenti visibili (hiddenPdfId escluso), 3 carte totali (le 2 di hiddenPdfId escluse!)
        mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/overview", projectId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.readingDaysLeft").value(8))
                .andExpect(jsonPath("$.dueCardsCount").value(1))
                .andExpect(jsonPath("$.overallMastery.totalCards").value(3))
                .andExpect(jsonPath("$.overallMastery.studiedCount").value(2))
                .andExpect(jsonPath("$.sources.length()").value(3))
                .andExpect(jsonPath("$.sources[0].planUnit").value("pages"))
                .andExpect(jsonPath("$.sources[0].remainingUnits").value(180))
                .andExpect(jsonPath("$.sources[0].dailyTargetUnits").value(23))
                .andExpect(jsonPath("$.sources[0].tocAvailable").value(true))
                .andExpect(jsonPath("$.sources[0].chapters.length()").value(2))
                .andExpect(jsonPath("$.sources[0].chapters[0].label").value("Cinematica"))
                .andExpect(jsonPath("$.sources[0].chapters[0].level").value("SOLID"))
                .andExpect(jsonPath("$.sources[0].chapters[1].label").value("Dinamica"))
                .andExpect(jsonPath("$.sources[0].chapters[1].level").value("UNSTUDIED"))
                .andExpect(jsonPath("$.sources[1].planUnit").value("minutes"))
                .andExpect(jsonPath("$.sources[1].chapters[0].label").value("Introduzione"))
                .andExpect(jsonPath("$.sources[2].planUnit").value("none"));

        // Anche la coda esclude hiddenPdfId
        mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/queue", projectId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dueTotal").value(1))
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].card.documentId").value(pdfId.toString()));

        // Letture pure: nessun timestamp alterato
        Instant lastOpenedAfter = jdbcTemplate.queryForObject(
                "SELECT last_opened_at FROM documents WHERE id = ?", Instant.class, pdfId
        );
        Instant projectUpdatedAfter = jdbcTemplate.queryForObject(
                "SELECT updated_at FROM study_projects WHERE id = ?", Instant.class, projectId
        );
        assertThat(lastOpenedAfter).isEqualTo(lastOpenedBefore);
        assertThat(projectUpdatedAfter).isEqualTo(projectUpdatedBefore);

        // Cascata: eliminare il progetto elimina study_exams lasciando intatto il libro
        mockMvc.perform(withCsrf(user, delete("/api/v1/projects/{id}", projectId)))
                .andExpect(status().isNoContent());
        Integer examsLeft = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM study_exams WHERE project_id = ?", Integer.class, projectId
        );
        assertThat(examsLeft).isEqualTo(0);
        assertThat(documentRepository.findByIdAndUserId(pdfId, user.userId())).isPresent();

        // Eliminare il documento elimina document_tocs in cascata
        jdbcTemplate.update("DELETE FROM documents WHERE id = ?", pdfId);
        Integer tocsLeft = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_tocs WHERE document_id = ?", Integer.class, pdfId
        );
        assertThat(tocsLeft).isEqualTo(0);
    }

    @Test
    void F_164_I1_examQueueOrderCap20PrevDueSyncClockSkewTimezoneAndPhases() throws Exception {
        // Utente con fuso America/New_York per verificare anche fuso diverso da Europe/Rome
        AuthUser user = createAuthenticatedUser("queue-f16-" + UUID.randomUUID() + "@ancora.study", "America/New_York");
        entitlementService.grantAdminPlan(user.userId(), null, "pro");

        // Alle 03:00Z del 1 dic a New York (UTC-5) sono le 22:00 del 30 nov!
        TEST_CLOCK.setInstant(Instant.parse("2026-12-01T03:00:00Z"));
        LocalDate nyToday = LocalDate.of(2026, 11, 30);

        UUID docA = insertReadyDocument(user.userId(), "Libro A", "pdf", 100, null);
        UUID docB = insertReadyDocument(user.userId(), "Libro B", "pdf", 100, null);
        UUID projectId = createProject(user, "Esame Queue", List.of(docA, docB));

        // Data valida nel fuso NY (oggi = 30 nov -> 10 dic è tra 10 giorni; 29 nov rifiutata)
        mockMvc.perform(withCsrf(user, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "examDate", nyToday.minusDays(1).toString()
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("exam-date-invalid"));

        mockMvc.perform(withCsrf(user, put("/api/v1/projects/{id}/exam", projectId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "examDate", nyToday.plusDays(10).toString(),
                                "reviewOnlyDays", 3
                        ))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.daysLeft").value(10))
                .andExpect(jsonPath("$.phase").value("READING"));

        Instant now = TEST_CLOCK.instant();

        // 2 carte scadute (1 su docA, 1 su docB) -> devono comparire PER PRIME e alternate
        UUID dueA = insertCard(user.userId(), docA, "{\"kind\":\"pdf\",\"page\":1}", "new", null, null,
                null, now.minus(1, ChronoUnit.HOURS));
        UUID dueB = insertCard(user.userId(), docB, "{\"kind\":\"pdf\",\"page\":1}", "new", null, null,
                null, now.minus(30, ChronoUnit.MINUTES));

        // 1 carta in 'learning' con due nel futuro (+10 min) -> NON deve entrare negli extra!
        insertCard(user.userId(), docA, "{\"kind\":\"pdf\",\"page\":2}", "learning", 0.4, 5.0,
                now.minus(5, ChronoUnit.MINUTES), now.plus(10, ChronoUnit.MINUTES));

        // 22 carte in stato 'review' non ancora scadute (+2 giorni) ma con bassa stability (a rischio entro 10 gg)
        List<UUID> riskCards = new ArrayList<>();
        for (int i = 0; i < 22; i++) {
            double stability = 1.0 + (i * 0.1);
            riskCards.add(insertCard(
                    user.userId(),
                    i % 2 == 0 ? docA : docB,
                    "{\"kind\":\"pdf\",\"page\":" + (i + 3) + "}",
                    "review",
                    stability,
                    5.0,
                    now.minus(1, ChronoUnit.DAYS),
                    now.plus(2, ChronoUnit.DAYS)
            ));
        }

        // Verifica coda iniziale in READING: 2 scadute + 20 extra (tetto 20 su 22 a rischio); limit clamp funziona
        MvcResult qRes = mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/queue", projectId)
                        .param("limit", "500")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dueTotal").value(2))
                .andExpect(jsonPath("$.examExtraTotal").value(20))
                .andExpect(jsonPath("$.examExtraAtRiskTotal").value(22))
                .andExpect(jsonPath("$.examExtraCapDaily").value(20))
                .andExpect(jsonPath("$.examExtraRemainingToday").value(20))
                .andExpect(jsonPath("$.items.length()").value(22))
                .andExpect(jsonPath("$.items[0].examExtra").value(false))
                .andExpect(jsonPath("$.items[1].examExtra").value(false))
                .andExpect(jsonPath("$.items[2].examExtra").value(true))
                .andExpect(jsonPath("$.items[2].card.id").value(riskCards.getFirst().toString()))
                .andReturn();
        JsonNode qJson = objectMapper.readTree(qRes.getResponse().getContentAsString());
        assertThat(qJson.get("items").get(0).get("card").get("documentId").asText())
                .isNotEqualTo(qJson.get("items").get(1).get("card").get("documentId").asText());

        // Limit = 1 (o 0 clampato a 1): riempie con le scadute prima degli extra
        mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/queue", projectId).param("limit", "0")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].examExtra").value(false));

        // 1. Ripassa carta 'new' (dueA) con piccolo clock skew client (-3s rispetto a due) -> NON conta come extra!
        UUID skewCard = insertCard(user.userId(), docA, "{\"kind\":\"pdf\",\"page\":50}", "new", null, null,
                null, now);
        mockMvc.perform(withCsrf(user, post("/api/v1/review/{cardId}", skewCard))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "rating", 3,
                                "durationMs", 1500,
                                "reviewedAt", now.minusSeconds(3).toString()
                        ))))
                .andExpect(status().isOk());

        // Verifica che prev_due sia stato scritto in review_logs
        Timestamp savedPrevDue = jdbcTemplate.queryForObject(
                "SELECT prev_due FROM review_logs WHERE card_id = ? ORDER BY created_at DESC LIMIT 1",
                Timestamp.class,
                skewCard
        );
        assertThat(savedPrevDue).isNotNull();

        // Verifica anche il percorso POST /api/v1/sync (applySyncReview) scrive prev_due
        UUID syncLogId = UUID.randomUUID();
        mockMvc.perform(withCsrf(user, post("/api/v1/sync"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "operations", List.of(Map.of(
                                        "opId", UUID.randomUUID().toString(),
                                        "entity", "review",
                                        "action", "submit",
                                        "entityId", dueB.toString(),
                                        "clientUpdatedAt", now.toString(),
                                        "payload", Map.of(
                                                "rating", 3,
                                                "durationMs", 1200,
                                                "reviewLogId", syncLogId.toString()
                                        )
                                ))
                        ))))
                .andExpect(status().isOk());
        Timestamp syncPrevDue = jdbcTemplate.queryForObject(
                "SELECT prev_due FROM review_logs WHERE id = ?", Timestamp.class, syncLogId
        );
        assertThat(syncPrevDue).isNotNull();

        // 2. Ripassa anticipatamente 20 carte distinte (la prima 2 volte nello stesso giorno -> conta per 1!)
        mockMvc.perform(withCsrf(user, post("/api/v1/review/{cardId}", riskCards.get(0)))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("rating", 3, "durationMs", 1000))))
                .andExpect(status().isOk());
        // Secondo ripasso della stessa carta nello stesso giorno -> COUNT(DISTINCT card_id) non raddoppia lo slot
        mockMvc.perform(withCsrf(user, post("/api/v1/review/{cardId}", riskCards.get(0)))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("rating", 3, "durationMs", 1000))))
                .andExpect(status().isOk());

        for (int i = 1; i < 20; i++) {
            mockMvc.perform(withCsrf(user, post("/api/v1/review/{cardId}", riskCards.get(i)))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("rating", 3, "durationMs", 1000))))
                    .andExpect(status().isOk());
        }

        // Con 20 carte distinte ripassate anticipatamente oggi in READING -> examExtraRemainingToday == 0, le restanti bloccate
        mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/queue", projectId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.examExtraRemainingToday").value(0))
                .andExpect(jsonPath("$.examExtraTotal").value(0))
                .andExpect(jsonPath("$.examExtraAtRiskTotal").value(org.hamcrest.Matchers.greaterThanOrEqualTo(2)));

        // 3. Avanza l'orologio nella fase REVIEW_ONLY (2 giorni all'esame): tetto rimosso (null) -> proposte tutte le a rischio!
        TEST_CLOCK.setInstant(nyToday.plusDays(8).atTime(12, 0).atZone(ZoneId.of("America/New_York")).toInstant());
        UUID extraInReviewOnly = insertCard(user.userId(), docA, "{\"kind\":\"pdf\",\"page\":80}", "review", 0.5, 5.0,
                TEST_CLOCK.instant().minus(6, ChronoUnit.HOURS), TEST_CLOCK.instant().plus(1, ChronoUnit.DAYS));

        mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/queue", projectId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.phase").value("REVIEW_ONLY"))
                .andExpect(jsonPath("$.examExtraCapDaily").value(nullValue()))
                .andExpect(jsonPath("$.examExtraRemainingToday").value(nullValue()))
                .andExpect(jsonPath("$.examExtraTotal").value(org.hamcrest.Matchers.greaterThanOrEqualTo(1)));
        assertThat(extraInReviewOnly).isNotNull();

        // 4. Avanza l'orologio oltre la data d'esame (PAST): 0 extra
        TEST_CLOCK.setInstant(nyToday.plusDays(12).atTime(12, 0).atZone(ZoneId.of("America/New_York")).toInstant());
        mockMvc.perform(withSession(user, get("/api/v1/projects/{id}/exam/queue", projectId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.phase").value("PAST"))
                .andExpect(jsonPath("$.examExtraTotal").value(0))
                .andExpect(jsonPath("$.examExtraCapDaily").value(0))
                .andExpect(jsonPath("$.examExtraRemainingToday").value(0));
    }

    @Test
    void F_163_I2_tocValidationsIdempotencyAndParallelUpsertConcurrency() throws Exception {
        AuthUser user = createAuthenticatedUser("toc-f16-" + UUID.randomUUID() + "@ancora.study", "Europe/Rome");
        entitlementService.grantAdminPlan(user.userId(), null, "pro");

        UUID pdfId = insertReadyDocument(user.userId(), "PDF Toc", "pdf", 50, null);
        UUID ebookId = insertReadyDocument(user.userId(), "Ebook Toc", "ebook", null, null);
        UUID mediaId = insertReadyDocument(user.userId(), "Video Toc", "media", null, 600_000L);
        UUID projectId = createProject(user, "Progetto Concorrenza", List.of(pdfId, ebookId));

        // Errori 400: items [], media, sectionIndex su PDF, pageNumber su ebook, pageNumber > page_count
        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-toc"));

        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", mediaId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "items", List.of(Map.of("label", "Cap 1", "pageNumber", 1))
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-toc"));

        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "items", List.of(Map.of("label", "Cap 1", "sectionIndex", 0))
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-toc"));

        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", ebookId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "items", List.of(Map.of("label", "Cap 1", "pageNumber", 1))
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-toc"));

        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "items", List.of(Map.of("label", "Oltre fine", "pageNumber", 51))
                        ))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("invalid-toc"));

        // Salvataggio + idempotenza su hash uguale (updated_at NON cambia) + aggiornamento su hash diverso
        String tocV1 = objectMapper.writeValueAsString(Map.of(
                "items", List.of(Map.of("label", "Capitolo 1", "pageNumber", 1))
        ));
        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(tocV1))
                .andExpect(status().isNoContent());

        Instant updatedAt1 = jdbcTemplate.queryForObject(
                "SELECT updated_at FROM document_tocs WHERE document_id = ?", Instant.class, pdfId
        );

        TEST_CLOCK.advance(ChronoUnit.HOURS, 1);
        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(tocV1))
                .andExpect(status().isNoContent());

        Instant updatedAt2 = jdbcTemplate.queryForObject(
                "SELECT updated_at FROM document_tocs WHERE document_id = ?", Instant.class, pdfId
        );
        assertThat(updatedAt2).isEqualTo(updatedAt1);

        String tocV2 = objectMapper.writeValueAsString(Map.of(
                "items", List.of(
                        Map.of("label", "Capitolo 1", "pageNumber", 1),
                        Map.of("label", "Capitolo 2", "pageNumber", 25)
                )
        ));
        mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", pdfId))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(tocV2))
                .andExpect(status().isNoContent());

        Instant updatedAt3 = jdbcTemplate.queryForObject(
                "SELECT updated_at FROM document_tocs WHERE document_id = ?", Instant.class, pdfId
        );
        assertThat(updatedAt3).isAfter(updatedAt1);

        // Stress parallelo su PUT /exam e PUT /toc -> zero 500, 1 sola riga per progetto/documento
        ExecutorService pool = Executors.newFixedThreadPool(4);
        try {
            List<Callable<Integer>> tasks = new ArrayList<>();
            for (int i = 0; i < 6; i++) {
                final int dayOffset = 10 + (i % 3);
                tasks.add(() -> mockMvc.perform(withCsrf(user, put("/api/v1/projects/{id}/exam", projectId))
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(Map.of(
                                        "title", "Parallel " + dayOffset,
                                        "examDate", LocalDate.of(2026, 12, dayOffset).toString()
                                ))))
                        .andReturn().getResponse().getStatus());
                tasks.add(() -> mockMvc.perform(withCsrf(user, put("/api/v1/documents/{id}/toc", ebookId))
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(Map.of(
                                        "items", List.of(Map.of("label", "Sec " + dayOffset, "sectionIndex", 0))
                                ))))
                        .andReturn().getResponse().getStatus());
            }
            List<Future<Integer>> results = pool.invokeAll(tasks);
            for (Future<Integer> f : results) {
                assertThat(f.get()).isIn(200, 204);
            }
        } finally {
            pool.shutdownNow();
        }

        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM study_exams WHERE project_id = ?", Integer.class, projectId
        )).isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM document_tocs WHERE document_id = ?", Integer.class, ebookId
        )).isEqualTo(1);
    }

    // --- Helper ---

    private AuthUser createAuthenticatedUser(String email, String timezone) throws Exception {
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(email);
        user.setPasswordHash(passwordEncoder.encode(USER_PASS));
        user.setEmailVerifiedAt(Instant.now(TEST_CLOCK));
        user.setAgeConfirmedAt(Instant.now(TEST_CLOCK));
        user.setTermsAcceptedAt(Instant.now(TEST_CLOCK));
        user.setLocale("it");
        user.setRole("user");
        user.setStatus("active");
        user.setPlan("free");
        user.setCreatedAt(Instant.now(TEST_CLOCK));
        user.setUpdatedAt(Instant.now(TEST_CLOCK));
        user.setLastActiveAt(Instant.now(TEST_CLOCK));
        userRepository.save(user);

        UserSettingsEntity settings = new UserSettingsEntity();
        settings.setUserId(user.getId());
        settings.setTimezone(timezone);
        settings.setDesiredRetention(new java.math.BigDecimal("0.900"));
        settings.setReminderTime(java.time.LocalTime.of(20, 30));
        settings.setUpdatedAt(Instant.now(TEST_CLOCK));
        settingsRepository.save(settings);

        MvcResult csrfRes = mockMvc.perform(get("/api/v1/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrfCookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(xsrfCookie).isNotNull();

        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(xsrfCookie)
                        .header("X-XSRF-TOKEN", xsrfCookie.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("email", email, "password", USER_PASS))))
                .andExpect(status().isOk())
                .andReturn();

        Cookie sessionCookie = loginRes.getResponse().getCookie("ANCORA_SESSION");
        Cookie updatedXsrf = loginRes.getResponse().getCookie("XSRF-TOKEN");
        Cookie effectiveXsrf = updatedXsrf != null ? updatedXsrf : xsrfCookie;
        return new AuthUser(user.getId(), sessionCookie, effectiveXsrf);
    }

    private UUID insertReadyDocument(UUID userId, String title, String renderKind, Integer pageCount, Long durationMs) {
        return insertDocument(userId, title, renderKind, pageCount, durationMs, "ready");
    }

    private UUID insertDocument(
            UUID userId,
            String title,
            String renderKind,
            Integer pageCount,
            Long durationMs,
            String status
    ) {
        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(title);
        doc.setAuthor("Autore Test");
        doc.setLanguage("it");
        doc.setOriginalFormat("media".equals(renderKind) ? "mp3" : renderKind);
        doc.setRenderKind(renderKind);
        doc.setOriginalKey("users/" + userId + "/docs/" + doc.getId() + "/orig");
        doc.setRenderKey("users/" + userId + "/docs/" + doc.getId() + "/render");
        doc.setSizeBytes(4096L);
        doc.setPageCount(pageCount);
        doc.setDurationMs(durationMs);
        doc.setStatus(status);
        doc.setSearchConfig("italian");
        doc.setCreatedAt(Instant.now(TEST_CLOCK));
        doc.setUpdatedAt(Instant.now(TEST_CLOCK));
        documentRepository.save(doc);
        return doc.getId();
    }

    private UUID createProject(AuthUser user, String title, List<UUID> docIds) throws Exception {
        MvcResult res = mockMvc.perform(withCsrf(user, post("/api/v1/projects"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "title", title,
                                "color", "ink",
                                "documentIds", docIds
                        ))))
                .andExpect(status().isCreated())
                .andReturn();
        return UUID.fromString(objectMapper.readTree(res.getResponse().getContentAsString()).get("id").asText());
    }

    private UUID insertCard(
            UUID userId,
            UUID documentId,
            String locatorJson,
            String state,
            Double stability,
            Double difficulty,
            Instant lastReview,
            Instant due
    ) {
        UUID cardId = UUID.randomUUID();
        Timestamp nowTs = Timestamp.from(Instant.now(TEST_CLOCK));
        jdbcTemplate.update(
                """
                INSERT INTO cards (
                    id, user_id, document_id, type, front, back, locator,
                    due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses,
                    state, last_review, created_at, updated_at
                )
                VALUES (?, ?, ?, 'qa', 'Domanda', 'Risposta', ?::jsonb,
                        ?, ?, ?, 0, 1, ?, 0, ?, ?, ?, ?)
                """,
                cardId,
                userId,
                documentId,
                locatorJson,
                Timestamp.from(due),
                stability,
                difficulty,
                lastReview == null ? 0 : 2,
                state,
                lastReview != null ? Timestamp.from(lastReview) : null,
                nowTs,
                nowTs
        );
        return cardId;
    }

    private void grantSessionPass(UUID userId, Instant expiresAt) {
        Instant now = Instant.now(TEST_CLOCK);
        jdbcTemplate.update(
                """
                INSERT INTO billing_subscriptions (
                    id, user_id, provider, plan_tier, status, current_period_start, current_period_end,
                    last_event_occurred_at, note
                )
                VALUES (?, ?, 'mock', ?, 'active', ?, ?, ?, 'exam-pass-test')
                """,
                UUID.randomUUID(),
                userId,
                BillingPlans.TIER_SESSION_PASS,
                Timestamp.from(now),
                Timestamp.from(expiresAt),
                Timestamp.from(now)
        );
        entitlementService.recomputeUserPlan(userId);
    }

    private void expireAllPlans(UUID userId) {
        jdbcTemplate.update(
                "UPDATE billing_subscriptions SET status = 'expired', current_period_end = ? WHERE user_id = ?",
                Timestamp.from(Instant.now(TEST_CLOCK).minus(1, ChronoUnit.DAYS)),
                userId
        );
        entitlementService.recomputeUserPlan(userId);
    }

    private static MockHttpServletRequestBuilder withSession(AuthUser user, MockHttpServletRequestBuilder builder) {
        return builder.cookie(user.sessionCookie(), user.xsrfCookie());
    }

    private static MockHttpServletRequestBuilder withCsrf(AuthUser user, MockHttpServletRequestBuilder builder) {
        return builder
                .cookie(user.sessionCookie(), user.xsrfCookie())
                .header("X-XSRF-TOKEN", user.xsrfCookie().getValue());
    }

    private static Map<String, String> unzipToMap(byte[] zipBytes) throws Exception {
        Map<String, String> files = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                files.put(entry.getName(), new String(zis.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        return files;
    }

    private record AuthUser(UUID userId, Cookie sessionCookie, Cookie xsrfCookie) {
    }

    static final class MutableTestClock extends Clock {
        private final AtomicReference<Instant> ref;

        MutableTestClock(Instant initial) {
            this.ref = new AtomicReference<>(initial);
        }

        void setInstant(Instant next) {
            ref.set(next);
        }

        void advance(ChronoUnit unit, long amount) {
            ref.updateAndGet(cur -> cur.plus(amount, unit));
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return ref.get();
        }
    }
}
