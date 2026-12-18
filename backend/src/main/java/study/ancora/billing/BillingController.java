package study.ancora.billing;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.account.GuestGuard;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/billing")
@Tag(name = "Piano Pro", description = "Stato piano, checkout Paddle, portale cliente e webhook firmati (docs/pro.md)")
public class BillingController {

    private final BillingService billingService;
    private final BillingWebhookService webhookService;
    private final GuestGuard guestGuard;

    public BillingController(
            BillingService billingService,
            BillingWebhookService webhookService,
            GuestGuard guestGuard
    ) {
        this.billingService = billingService;
        this.webhookService = webhookService;
        this.guestGuard = guestGuard;
    }

    @GetMapping("/status")
    @Operation(summary = "Stato completo del piano, offerte, portafoglio AI e quote storage")
    public BillingDtos.BillingStatusResponse status() {
        return billingService.getStatus(CurrentUser.requireUserId());
    }

    @GetMapping("/public-config")
    @Operation(summary = "Configurazione pubblica per Paddle.js (token client non segreto) usata dal Default Payment Link")
    public BillingDtos.PublicBillingConfigResponse publicConfig() {
        return billingService.publicConfig();
    }

    @PostMapping("/checkout")
    @Operation(summary = "Crea una transazione di checkout (Paddle o simulata) per Pro Mensile, Annuale o Pass Sessione")
    public BillingDtos.CheckoutSessionResponse checkout(@Valid @RequestBody BillingDtos.CreateCheckoutRequest request) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return billingService.createCheckout(userId, request);
    }

    @PostMapping("/portal")
    @Operation(summary = "Apre una sessione del Customer Portal per gestire abbonamento, metodo di pagamento e fatture")
    public BillingDtos.PortalSessionResponse portal() {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return billingService.createPortalSession(userId);
    }

    @PostMapping(value = "/webhooks/paddle", consumes = MediaType.ALL_VALUE)
    @Operation(summary = "Webhook Paddle Billing v2 con firma HMAC-SHA256 obbligatoria sui byte grezzi")
    public ResponseEntity<Map<String, Object>> paddleWebhook(
            @RequestHeader(name = "Paddle-Signature", required = false) String signature,
            @RequestBody(required = false) byte[] rawBody
    ) {
        BillingWebhookService.WebhookResult result =
                webhookService.handle(signature, rawBody == null ? new byte[0] : rawBody);
        return ResponseEntity.ok(Map.of("received", true, "duplicate", result.duplicate()));
    }

    @PostMapping("/mock/complete")
    @Operation(summary = "Completa un checkout simulato (solo BILLING_PROVIDER=mock, mai in produzione)")
    public BillingDtos.BillingStatusResponse completeMock(
            @Valid @RequestBody BillingDtos.MockCompleteCheckoutRequest request
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return billingService.completeMockCheckout(userId, request);
    }
}
