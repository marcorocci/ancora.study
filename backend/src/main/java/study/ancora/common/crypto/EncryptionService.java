package study.ancora.common.crypto;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Service;

/**
 * Cifratura simmetrica AES-256-GCM per chiavi BYOK e token OAuth (NF-04, NF-14).
 * La chiave master proviene solo da variabile d'ambiente e non tocca mai il database.
 */
@Service
public class EncryptionService {

    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int NONCE_LENGTH_BYTES = 12;
    private static final int TAG_LENGTH_BITS = 128;

    private final SecretKey secretKey;
    private final byte[] rawKeyBytes;
    private final SecureRandom secureRandom = new SecureRandom();

    public EncryptionService(SecurityProperties properties) {
        String base64Key = properties.masterKey();
        if (base64Key == null || base64Key.isBlank()) {
            throw new IllegalStateException("MASTER_ENCRYPTION_KEY mancante: imposta 32 byte codificati in Base64.");
        }
        byte[] decoded = Base64.getDecoder().decode(base64Key.trim());
        if (decoded.length != 32) {
            throw new IllegalStateException("MASTER_ENCRYPTION_KEY deve essere lunga esattamente 32 byte (256 bit).");
        }
        this.rawKeyBytes = decoded.clone();
        this.secretKey = new SecretKeySpec(decoded, "AES");
    }

    /**
     * Calcola un'impronta HMAC-SHA256 pseudonimizzata con dominio separato usando la chiave master
     * (es. impronta email anti-abuso per i crediti di prova, F-191). Irreversibile senza MASTER_ENCRYPTION_KEY.
     */
    public String hmacSha256Hex(String domain, String value) {
        if (domain == null || domain.isBlank() || value == null) {
            throw new IllegalArgumentException("Dominio e valore sono obbligatori per HMAC");
        }
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(rawKeyBytes, "HmacSHA256"));
            byte[] digest = mac.doFinal((domain + ":" + value).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Impossibile calcolare HMAC-SHA256", ex);
        }
    }

    public EncryptedPayload encrypt(String plaintext) {
        if (plaintext == null) {
            throw new IllegalArgumentException("Plaintext non può essere null");
        }
        try {
            byte[] nonce = new byte[NONCE_LENGTH_BYTES];
            secureRandom.nextBytes(nonce);

            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, secretKey, new GCMParameterSpec(TAG_LENGTH_BITS, nonce));
            byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return new EncryptedPayload(ciphertext, nonce);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Impossibile cifrare il dato sensibile", ex);
        }
    }

    public String decrypt(byte[] ciphertext, byte[] nonce) {
        if (ciphertext == null || nonce == null) {
            throw new IllegalArgumentException("Ciphertext e nonce sono obbligatori");
        }
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(TAG_LENGTH_BITS, nonce));
            byte[] plainBytes = cipher.doFinal(ciphertext);
            return new String(plainBytes, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Impossibile decifrare il dato sensibile", ex);
        }
    }

    public record EncryptedPayload(byte[] ciphertext, byte[] nonce) {
    }
}
