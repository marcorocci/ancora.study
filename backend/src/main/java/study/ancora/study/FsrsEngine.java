package study.ancora.study;

import io.github.openspacedrepetition.Card;
import io.github.openspacedrepetition.CardAndReviewLog;
import io.github.openspacedrepetition.Rating;
import io.github.openspacedrepetition.Scheduler;
import io.github.openspacedrepetition.State;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import study.ancora.common.error.ApiProblemException;

/**
 * Motore di pianificazione spaziata FSRS basato sulla libreria ufficiale java-fsrs (F-52).
 * Disattiva il fuzzing casuale per garantire intervalli deterministici identici tra l'anteprima
 * sui pulsanti, la risposta salvata e i vettori di riferimento della libreria.
 */
@Component
public class FsrsEngine {

    public static final double DEFAULT_DESIRED_RETENTION = 0.90;

    public record CardSnapshot(
            UUID cardId,
            Instant due,
            Double stability,
            Double difficulty,
            Integer step,
            int elapsedDays,
            int scheduledDays,
            int reps,
            int lapses,
            String state,
            Instant lastReview
    ) {
        public static CardSnapshot fromCardResponse(StudyDtos.CardResponse c) {
            return new CardSnapshot(
                    c.id(),
                    c.due(),
                    c.stability(),
                    c.difficulty(),
                    c.step(),
                    c.elapsedDays(),
                    c.scheduledDays(),
                    c.reps(),
                    c.lapses(),
                    c.state(),
                    c.lastReview()
            );
        }
    }

    public record FsrsOutcome(
            CardSnapshot next,
            String prevState,
            Double prevStability,
            Double prevDifficulty,
            int prevElapsedDays,
            int prevScheduledDays
    ) {
    }

    public Scheduler buildScheduler(BigDecimal desiredRetention) {
        double retention = desiredRetention == null
                ? DEFAULT_DESIRED_RETENTION
                : Math.clamp(desiredRetention.doubleValue(), 0.70, 0.99);
        return Scheduler.builder()
                .desiredRetention(retention)
                .enableFuzzing(false)
                .build();
    }

    public FsrsOutcome review(
            CardSnapshot current,
            int ratingValue,
            Instant reviewedAt,
            int durationMs,
            BigDecimal desiredRetention
    ) {
        Rating rating = toFsrsRating(ratingValue);
        Scheduler scheduler = buildScheduler(desiredRetention);
        Card fsrsCard = toFsrsCard(current);

        int safeDurationMs = Math.max(0, durationMs);
        CardAndReviewLog result = scheduler.reviewCard(fsrsCard, rating, reviewedAt, safeDurationMs);
        Card nextFsrs = result.card();

        int computedElapsedDays = current.lastReview() == null
                ? 0
                : Math.max(0, (int) ChronoUnit.DAYS.between(current.lastReview(), reviewedAt));
        int computedScheduledDays = Math.max(
                0,
                (int) ChronoUnit.DAYS.between(reviewedAt, nextFsrs.getDue())
        );

        int nextReps = current.reps() + 1;
        int nextLapses = ("review".equalsIgnoreCase(current.state()) && rating == Rating.AGAIN)
                ? current.lapses() + 1
                : current.lapses();

        CardSnapshot nextSnapshot = new CardSnapshot(
                current.cardId(),
                nextFsrs.getDue(),
                nextFsrs.getStability(),
                nextFsrs.getDifficulty(),
                nextFsrs.getStep(),
                computedElapsedDays,
                computedScheduledDays,
                nextReps,
                nextLapses,
                fromFsrsState(nextFsrs.getState()),
                nextFsrs.getLastReview()
        );

        return new FsrsOutcome(
                nextSnapshot,
                current.state(),
                current.stability(),
                current.difficulty(),
                current.elapsedDays(),
                current.scheduledDays()
        );
    }

    public StudyDtos.RatingIntervalsDto previewIntervals(
            CardSnapshot current,
            Instant referenceTime,
            BigDecimal desiredRetention
    ) {
        Scheduler scheduler = buildScheduler(desiredRetention);
        Card base = toFsrsCard(current);

        long againSec = secondsUntilDue(scheduler.reviewCard(base, Rating.AGAIN, referenceTime, 0).card(), referenceTime);
        long hardSec = secondsUntilDue(scheduler.reviewCard(base, Rating.HARD, referenceTime, 0).card(), referenceTime);
        long goodSec = secondsUntilDue(scheduler.reviewCard(base, Rating.GOOD, referenceTime, 0).card(), referenceTime);
        long easySec = secondsUntilDue(scheduler.reviewCard(base, Rating.EASY, referenceTime, 0).card(), referenceTime);

        return new StudyDtos.RatingIntervalsDto(againSec, hardSec, goodSec, easySec);
    }

    public static Card toFsrsCard(CardSnapshot snapshot) {
        State fsrsState = toFsrsState(snapshot.state());
        Integer effectiveStep = snapshot.step();
        if (fsrsState == State.LEARNING && effectiveStep == null && snapshot.stability() == null) {
            effectiveStep = 0;
        }
        return Card.builder()
                .cardId(snapshot.cardId() != null ? snapshot.cardId().hashCode() : 1)
                .state(fsrsState)
                .step(effectiveStep)
                .stability(snapshot.stability())
                .difficulty(snapshot.difficulty())
                .due(snapshot.due())
                .lastReview(snapshot.lastReview())
                .build();
    }

    public static Rating toFsrsRating(int ratingValue) {
        return switch (ratingValue) {
            case 1 -> Rating.AGAIN;
            case 2 -> Rating.HARD;
            case 3 -> Rating.GOOD;
            case 4 -> Rating.EASY;
            default -> throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-fsrs-rating",
                    "Valutazione non valida",
                    "Il livello di risposta FSRS deve essere compreso tra 1 (Di nuovo) e 4 (Facile)."
            );
        };
    }

    public static State toFsrsState(String rawState) {
        if (rawState == null) {
            return State.LEARNING;
        }
        return switch (rawState.trim().toLowerCase(Locale.ROOT)) {
            case "review" -> State.REVIEW;
            case "relearning" -> State.RELEARNING;
            default -> State.LEARNING;
        };
    }

    public static String fromFsrsState(State state) {
        return switch (state) {
            case LEARNING -> "learning";
            case REVIEW -> "review";
            case RELEARNING -> "relearning";
        };
    }

    private static long secondsUntilDue(Card scheduled, Instant from) {
        return Math.max(1L, Duration.between(from, scheduled.getDue()).getSeconds());
    }
}
