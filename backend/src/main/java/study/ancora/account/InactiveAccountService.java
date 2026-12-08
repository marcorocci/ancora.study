package study.ancora.account;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import study.ancora.ai.AiKeyAndUsageService;
import study.ancora.annotations.AnnotationService;
import study.ancora.billing.TrialAiBudgetService;
import study.ancora.mail.EmailService;
import study.ancora.study.CardService;

/**
 * Lavoro giornaliero per:
 * - pulizia dei token di verifica e reset scaduti
 * - gestione degli account Free inattivi: avviso dopo 12 mesi, cancellazione dei file dopo 13 mesi (F-08)
 */
@Service
public class InactiveAccountService {

    private static final Logger log = LoggerFactory.getLogger(InactiveAccountService.class);

    private final UserRepository userRepository;
    private final EmailTokenRepository emailTokenRepository;
    private final AccountService accountService;
    private final AnnotationService annotationService;
    private final AiKeyAndUsageService aiKeyAndUsageService;
    private final TrialAiBudgetService trialAiBudgetService;
    private final CardService cardService;
    private final EmailService emailService;
    private final AuthProperties authProperties;
    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    public InactiveAccountService(
            UserRepository userRepository,
            EmailTokenRepository emailTokenRepository,
            AccountService accountService,
            AnnotationService annotationService,
            AiKeyAndUsageService aiKeyAndUsageService,
            TrialAiBudgetService trialAiBudgetService,
            CardService cardService,
            EmailService emailService,
            AuthProperties authProperties,
            JdbcTemplate jdbcTemplate,
            Clock clock
    ) {
        this.userRepository = userRepository;
        this.emailTokenRepository = emailTokenRepository;
        this.accountService = accountService;
        this.annotationService = annotationService;
        this.aiKeyAndUsageService = aiKeyAndUsageService;
        this.trialAiBudgetService = trialAiBudgetService;
        this.cardService = cardService;
        this.emailService = emailService;
        this.authProperties = authProperties;
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    @Scheduled(cron = "${ancora.auth.inactivity-cron:0 15 3 * * *}")
    @Transactional
    public MaintenanceSummary runDailyMaintenance() {
        Instant now = Instant.now(clock);

        int deletedTokens = emailTokenRepository.deleteExpiredBefore(now);
        Instant softDeleteCutoff = now.minus(Duration.ofDays(30));
        int purgedSoftDeletedAnnotations = annotationService.purgeSoftDeletedBefore(softDeleteCutoff)
                + cardService.purgeSoftDeletedBefore(softDeleteCutoff);
        int purgedAiUsage = aiKeyAndUsageService.purgeOlderThan(now.minus(Duration.ofDays(730)));
        int purgedTrialWallets = trialAiBudgetService.purgeExpiredOrphanWallets(now);

        Instant warnCutoff = now.minus(Duration.ofDays(authProperties.inactivityWarnDays()));
        List<UserEntity> toWarn = userRepository.findFreeAccountsToWarn(warnCutoff);
        int warnedCount = 0;
        for (UserEntity user : toWarn) {
            emailService.sendInactivityWarningEmail(user.getEmail(), user.getLocale());
            user.setInactivityWarnedAt(now);
            userRepository.save(user);
            warnedCount++;
        }

        Instant purgeCutoff = now.minus(Duration.ofDays(authProperties.inactivityPurgeDays()));
        List<UserEntity> toPurge = userRepository.findFreeAccountsToPurgeFiles(purgeCutoff);
        int purgedCount = 0;
        for (UserEntity user : toPurge) {
            accountService.purgeUserStoragePrefix(user.getId());
            jdbcTemplate.update(
                    "UPDATE documents SET original_key = NULL, render_key = NULL, cover_key = NULL, audio_key = NULL, video_low_key = NULL, size_bytes = 0 WHERE user_id = ?",
                    user.getId()
            );
            user.setStorageUsedBytes(0L);
            user.setVideoUsedBytes(0L);
            user.setInactivityFilesPurgedAt(now);
            userRepository.save(user);
            purgedCount++;
        }

        log.info(
                "Completed daily account maintenance: expiredTokensDeleted={}, softDeletedAnnotationsPurged={}, aiUsagePurged={}, orphanTrialWalletsPurged={}, warnedUsers={}, purgedUsers={}",
                deletedTokens,
                purgedSoftDeletedAnnotations,
                purgedAiUsage,
                purgedTrialWallets,
                warnedCount,
                purgedCount
        );
        return new MaintenanceSummary(deletedTokens, warnedCount, purgedCount);
    }

    public record MaintenanceSummary(int expiredTokensDeleted, int warnedUsers, int purgedUsers) {
    }
}
