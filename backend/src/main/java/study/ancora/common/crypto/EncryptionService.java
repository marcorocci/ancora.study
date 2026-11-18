package study.ancora.common.crypto;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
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
        this.secretKey = new SecretKeySpec(decoded, "AES");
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
