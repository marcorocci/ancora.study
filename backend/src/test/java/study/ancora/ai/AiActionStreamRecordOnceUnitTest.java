package study.ancora.ai;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.account.UserSettingsRepository;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;

/**
 * Regressione: se l'invio dell'evento finale «done» fallisce dopo la registrazione della richiesta,
 * il ramo d'errore non deve inserire una seconda riga ai_requests con lo stesso id.
 */
class AiActionStreamRecordOnceUnitTest {

    @Test
    void recordsTheRequestOnlyOnceWhenTheFinalDoneEventCannotBeSent() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID docId = UUID.randomUUID();

        AiKeyAndUsageService keyService = mock(AiKeyAndUsageService.class);
        UserRepository userRepository = mock(UserRepository.class);
        UserSettingsRepository settingsRepository = mock(UserSettingsRepository.class);
        DocumentRepository documentRepository = mock(DocumentRepository.class);
        AiProvider provider = mock(AiProvider.class);

        DocumentEntity doc = new DocumentEntity();
        doc.setId(docId);
        doc.setUserId(userId);
        doc.setTitle("Analisi");
        doc.setLanguage("it");
        doc.setCreatedAt(Instant.now());
        doc.setUpdatedAt(Instant.now());
        UserEntity user = new UserEntity();
        user.setId(userId);
        user.setLocale("it");

        when(documentRepository.findByIdAndUserId(docId, userId)).thenReturn(Optional.of(doc));
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(settingsRepository.findById(userId)).thenReturn(Optional.empty());
        when(provider.providerId()).thenReturn("openrouter");
        when(provider.displayName()).thenReturn("OpenRouter");
        AiKeyAndUsageService.ResolvedKey resolved =
                new AiKeyAndUsageService.ResolvedKey(provider, "openai/gpt-4o-mini", "sk-test-key-0000");
        when(keyService.resolveAndReserveForAction(
                eq(userId), isNull(), isNull(), eq("explain"), anyInt(), anyInt(), anyBoolean()))
                .thenReturn(resolved);

        CountDownLatch streamStarted = new CountDownLatch(1);
        CountDownLatch emitterClosed = new CountDownLatch(1);
        when(provider.streamCompletion(anyString(), any(), any(), any())).thenAnswer(invocation -> {
            Consumer<String> onDelta = invocation.getArgument(2);
            onDelta.accept("Risposta parziale");
            streamStarted.countDown();
            emitterClosed.await(5, TimeUnit.SECONDS);
            return new AiProvider.AiStreamResult(40, 12, false);
        });

        AiProperties aiProperties = new AiProperties(
                "http://or", "http://oa", "http://an", "http://lt", "m", "m", "m",
                2000, 3000, Duration.ofSeconds(60), Duration.ofSeconds(2));
        AiActionStreamService service = new AiActionStreamService(
                keyService, mock(JdbcTemplate.class), userRepository, settingsRepository,
                documentRepository, aiProperties, new ObjectMapper(), Optional.empty());

        SseEmitter emitter = service.streamAction(userId, new AiDtos.AiActionRequest(
                docId, "explain", "limite", null, null, null, null, null, null, null, null, null));

        // L'emitter si chiude mentre il provider genera: l'invio di «done» fallirà
        streamStarted.await(5, TimeUnit.SECONDS);
        emitter.complete();
        emitterClosed.countDown();

        verify(keyService, timeout(3_000).times(1)).recordRequest(
                any(UUID.class), eq(userId), eq(docId), eq("explain"), eq(resolved),
                anyInt(), anyInt(), isNull(), anyString());
        verify(keyService, after(500).times(1)).recordRequest(
                any(UUID.class), eq(userId), eq(docId), eq("explain"), eq(resolved),
                anyInt(), anyInt(), isNull(), anyString());
    }
}
