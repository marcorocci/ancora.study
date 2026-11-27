package study.ancora.billing;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import study.ancora.common.error.ApiProblemException;

/**
 * Verifica standard delle firme webhook Paddle Billing v2 (docs/pro.md §1.5):
 * header {@code Paddle-Signature: ts=<unix>;h1=<hex>[;h1=<hex>]}, payload firmato {@code ts + ":" + rawBody},
 * HMAC-SHA256 esadecimale minuscolo, confronto a tempo costante, supporto a più h1 (rotazione segreti)
 * e finestra anti-replay. Usato identico sia per Paddle sia per i webhook sintetici del provider mock.
 */
public final class PaddleSignatureVerifier {

    private static final String HMAC_ALGO = "HmacSHA256";

    private PaddleSignatureVerifier() {
    }

    public record ParsedSignature(long timestamp, List<String> h1Values) {
    }

    public static ParsedSignature parse(String signatureHeader) {
        if (signatureHeader == null || signatureHeader.isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "webhook-signature-missing",
                    "Firma webhook mancante",
                    "L'header Paddle-Signature è obbligatorio."
            );
        }
        Long ts = null;
        List<String> h1 = new ArrayList<>();
        for (String part : signatureHeader.split(";")) {
            int eq = part.indexOf('=');
            if (eq <= 0) {
                continue;
            }
            String key = part.substring(0, eq).trim().toLowerCase(Locale.ROOT);
            String value = part.substring(eq + 1).trim();
            if ("ts".equals(key)) {
                try {
                    ts = Long.parseLong(value);
                } catch (NumberFormatException ex) {
                    throw malformed();
                }
            } else if ("h1".equals(key) && !value.isEmpty()) {
                h1.add(value.toLowerCase(Locale.ROOT));
            }
        }
        if (ts == null || h1.isEmpty()) {
            throw malformed();
        }
        return new ParsedSignature(ts, List.copyOf(h1));
    }

    public static void verify(
            String signatureHeader,
            byte[] rawBody,
            String secret,
            Instant now,
            long maxAgeSeconds
    ) {
        ParsedSignature parsed = parse(signatureHeader);
        if (secret == null || secret.isBlank()) {
            throw invalid();
        }
        long ageSeconds = Math.abs(now.getEpochSecond() - parsed.timestamp());
        if (ageSeconds > maxAgeSeconds) {
            throw new ApiProblemException(
                    HttpStatus.UNAUTHORIZED,
                    "webhook-signature-expired",
                    "Firma webhook scaduta",
                    "Il timestamp della firma è fuori dalla finestra consentita."
            );
        }
        byte[] expected = computeHex(parsed.timestamp(), rawBody, secret).getBytes(StandardCharsets.US_ASCII);
        boolean match = false;
        for (String candidate : parsed.h1Values()) {
            if (MessageDigest.isEqual(expected, candidate.getBytes(StandardCharsets.US_ASCII))) {
                match = true;
            }
        }
        if (!match) {
            throw invalid();
        }
    }

    public static String computeHex(long timestamp, byte[] rawBody, String secret) {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGO);
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), HMAC_ALGO));
            mac.update((timestamp + ":").getBytes(StandardCharsets.UTF_8));
            mac.update(rawBody == null ? new byte[0] : rawBody);
            return HexFormat.of().formatHex(mac.doFinal());
        } catch (NoSuchAlgorithmException | InvalidKeyException ex) {
            throw new IllegalStateException("HMAC-SHA256 non disponibile", ex);
        }
    }

    public static String buildHeader(long timestamp, byte[] rawBody, String secret) {
        return "ts=" + timestamp + ";h1=" + computeHex(timestamp, rawBody, secret);
    }

    private static ApiProblemException malformed() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "webhook-signature-malformed",
                "Firma webhook non valida",
                "L'header Paddle-Signature non è nel formato ts=...;h1=...."
        );
    }

    private static ApiProblemException invalid() {
        return new ApiProblemException(
                HttpStatus.UNAUTHORIZED,
                "webhook-signature-invalid",
                "Firma webhook non valida",
                "La firma del webhook non corrisponde."
        );
    }
}
