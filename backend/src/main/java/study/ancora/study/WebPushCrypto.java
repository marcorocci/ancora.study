package study.ancora.study;

import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.ECPublicKeySpec;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import study.ancora.common.error.ApiProblemException;

/**
 * Crittografia standard Web Push:
 * - RFC 8292: autenticazione VAPID con firma JWT ES256 (curva P-256)
 * - RFC 8291: cifratura end-to-end del payload con ECDH + HKDF-SHA256 + AES-128-GCM (aes128gcm)
 */
@Component
public class WebPushCrypto {

    private static final Logger log = LoggerFactory.getLogger(WebPushCrypto.class);
    private static final String CURVE_NAME = "secp256r1";
    private static final int RECORD_SIZE = 4096;
    private static final int GCM_TAG_BITS = 128;

    private final ECParameterSpec ecSpec;
    private final ECPublicKey vapidPublicKey;
    private final ECPrivateKey vapidPrivateKey;
    private final String vapidPublicKeyBase64Url;
    private final String vapidSubject;
    private final SecureRandom secureRandom = new SecureRandom();

    public WebPushCrypto(StudyProperties properties) {
        this.ecSpec = createP256Spec();
        this.vapidSubject = properties.vapidSubject();

        String pubConf = properties.vapidPublicKey();
        String privConf = properties.vapidPrivateKey();
        if (pubConf != null && !pubConf.isBlank() && privConf != null && !privConf.isBlank()) {
            byte[] pubRaw = base64UrlDecode(pubConf.trim());
            byte[] privRaw = base64UrlDecode(privConf.trim());
            this.vapidPublicKey = decodeUncompressedPublicKey(pubRaw, ecSpec);
            this.vapidPrivateKey = decodeRawPrivateKey(privRaw, ecSpec);
            this.vapidPublicKeyBase64Url = base64UrlEncode(encodeUncompressedPublicKey(this.vapidPublicKey));
        } else {
            KeyPair ephemeral = generateKeyPair(ecSpec);
            this.vapidPublicKey = (ECPublicKey) ephemeral.getPublic();
            this.vapidPrivateKey = (ECPrivateKey) ephemeral.getPrivate();
            this.vapidPublicKeyBase64Url = base64UrlEncode(encodeUncompressedPublicKey(this.vapidPublicKey));
            log.info("VAPID keys not set in environment: generated ephemeral P-256 VAPID keypair for current process");
        }
    }

    public String getVapidPublicKeyBase64Url() {
        return vapidPublicKeyBase64Url;
    }

    public String buildVapidAuthorizationHeader(String audienceOrigin, Instant now) {
        long exp = now.plusSeconds(12 * 3600L).getEpochSecond();
        String headerJson = "{\"typ\":\"JWT\",\"alg\":\"ES256\"}";
        String payloadJson = "{\"aud\":\"" + escapeJson(audienceOrigin)
                + "\",\"exp\":" + exp
                + ",\"sub\":\"" + escapeJson(vapidSubject) + "\"}";

        String signingInput = base64UrlEncode(headerJson.getBytes(StandardCharsets.UTF_8))
                + "."
                + base64UrlEncode(payloadJson.getBytes(StandardCharsets.UTF_8));

        try {
            Signature sig = Signature.getInstance("SHA256withECDSAinP1363Format");
            sig.initSign(vapidPrivateKey, secureRandom);
            sig.update(signingInput.getBytes(StandardCharsets.US_ASCII));
            byte[] rawSignature = sig.sign();
            String jwt = signingInput + "." + base64UrlEncode(rawSignature);
            return "vapid t=" + jwt + ", k=" + vapidPublicKeyBase64Url;
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Impossibile firmare il token VAPID ES256", ex);
        }
    }

    public byte[] encryptPayloadAes128Gcm(String p256dhBase64, String authBase64, String jsonPayload) {
        byte[] uaPublicBytes = decodeFlexibleBase64(p256dhBase64, "p256dh");
        byte[] authSecret = decodeFlexibleBase64(authBase64, "auth");
        if (authSecret.length < 16) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-push-keys",
                    "Chiave Web Push non valida",
                    "Il segreto auth del browser deve contenere almeno 16 byte."
            );
        }
        ECPublicKey uaPublicKey = decodeUncompressedPublicKey(uaPublicBytes, ecSpec);

        try {
            KeyPair asKeyPair = generateKeyPair(ecSpec);
            byte[] asPublicBytes = encodeUncompressedPublicKey((ECPublicKey) asKeyPair.getPublic());

            KeyAgreement ka = KeyAgreement.getInstance("ECDH");
            ka.init(asKeyPair.getPrivate());
            ka.doPhase(uaPublicKey, true);
            byte[] ecdhSecret = ka.generateSecret();

            byte[] prkKey = hmacSha256(authSecret, ecdhSecret);
            ByteArrayOutputStream keyInfo = new ByteArrayOutputStream();
            keyInfo.writeBytes("WebPush: info\0".getBytes(StandardCharsets.US_ASCII));
            keyInfo.writeBytes(uaPublicBytes);
            keyInfo.writeBytes(asPublicBytes);
            keyInfo.write(1);
            byte[] ikm = hmacSha256(prkKey, keyInfo.toByteArray());

            byte[] salt = new byte[16];
            secureRandom.nextBytes(salt);
            byte[] prk = hmacSha256(salt, ikm);

            byte[] cekInfo = appendOneByte("Content-Encoding: aes128gcm\0".getBytes(StandardCharsets.US_ASCII));
            byte[] cek = Arrays.copyOf(hmacSha256(prk, cekInfo), 16);

            byte[] nonceInfo = appendOneByte("Content-Encoding: nonce\0".getBytes(StandardCharsets.US_ASCII));
            byte[] nonce = Arrays.copyOf(hmacSha256(prk, nonceInfo), 12);

            byte[] plainBytes = jsonPayload.getBytes(StandardCharsets.UTF_8);
            byte[] paddedPlain = Arrays.copyOf(plainBytes, plainBytes.length + 1);
            paddedPlain[plainBytes.length] = 0x02;

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(cek, "AES"), new GCMParameterSpec(GCM_TAG_BITS, nonce));
            byte[] ciphertext = cipher.doFinal(paddedPlain);

            ByteBuffer out = ByteBuffer.allocate(16 + 4 + 1 + asPublicBytes.length + ciphertext.length);
            out.put(salt);
            out.putInt(RECORD_SIZE);
            out.put((byte) asPublicBytes.length);
            out.put(asPublicBytes);
            out.put(ciphertext);
            return out.array();
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Impossibile cifrare il messaggio Web Push RFC 8291", ex);
        }
    }

    public void validateSubscriptionKeys(String p256dhBase64, String authBase64) {
        byte[] uaPublicBytes = decodeFlexibleBase64(p256dhBase64, "p256dh");
        byte[] authSecret = decodeFlexibleBase64(authBase64, "auth");
        if (authSecret.length < 16) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-push-keys",
                    "Chiave Web Push non valida",
                    "Il parametro auth della sottoscrizione Web Push non è valido."
            );
        }
        decodeUncompressedPublicKey(uaPublicBytes, ecSpec);
    }

    public static VapidKeyStrings generateNewVapidKeyStrings() {
        ECParameterSpec spec = createP256Spec();
        KeyPair kp = generateKeyPair(spec);
        String pub = base64UrlEncode(encodeUncompressedPublicKey((ECPublicKey) kp.getPublic()));
        String priv = base64UrlEncode(toFixed32Bytes(((ECPrivateKey) kp.getPrivate()).getS()));
        return new VapidKeyStrings(pub, priv);
    }

    public record VapidKeyStrings(String publicKey, String privateKey) {
    }

    public static boolean constantTimeEquals(String a, String b) {
        if (a == null || b == null) {
            return false;
        }
        return MessageDigest.isEqual(
                a.getBytes(StandardCharsets.UTF_8),
                b.getBytes(StandardCharsets.UTF_8)
        );
    }

    private static ECParameterSpec createP256Spec() {
        try {
            AlgorithmParameters params = AlgorithmParameters.getInstance("EC");
            params.init(new ECGenParameterSpec(CURVE_NAME));
            return params.getParameterSpec(ECParameterSpec.class);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Curva P-256 non supportata dal runtime Java", ex);
        }
    }

    private static KeyPair generateKeyPair(ECParameterSpec spec) {
        try {
            KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
            kpg.initialize(spec);
            return kpg.generateKeyPair();
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Impossibile generare coppia di chiavi P-256", ex);
        }
    }

    private static ECPublicKey decodeUncompressedPublicKey(byte[] raw, ECParameterSpec spec) {
        if (raw.length != 65 || raw[0] != 0x04) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-push-keys",
                    "Chiave pubblica P-256 non valida",
                    "La chiave p256dh deve essere un punto P-256 non compresso da 65 byte."
            );
        }
        BigInteger x = new BigInteger(1, Arrays.copyOfRange(raw, 1, 33));
        BigInteger y = new BigInteger(1, Arrays.copyOfRange(raw, 33, 65));
        try {
            return (ECPublicKey) KeyFactory.getInstance("EC")
                    .generatePublic(new ECPublicKeySpec(new ECPoint(x, y), spec));
        } catch (GeneralSecurityException ex) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-push-keys",
                    "Chiave pubblica P-256 non valida",
                    "Punto ellittico P-256 non valido."
            );
        }
    }

    private static ECPrivateKey decodeRawPrivateKey(byte[] raw, ECParameterSpec spec) {
        if (raw.length != 32) {
            throw new IllegalStateException("VAPID_PRIVATE_KEY deve rappresentare 32 byte raw P-256 codificati in Base64URL.");
        }
        BigInteger s = new BigInteger(1, raw);
        try {
            return (ECPrivateKey) KeyFactory.getInstance("EC")
                    .generatePrivate(new ECPrivateKeySpec(s, spec));
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("VAPID_PRIVATE_KEY non valida", ex);
        }
    }

    private static byte[] encodeUncompressedPublicKey(ECPublicKey pub) {
        ECPoint w = pub.getW();
        byte[] x = toFixed32Bytes(w.getAffineX());
        byte[] y = toFixed32Bytes(w.getAffineY());
        byte[] out = new byte[65];
        out[0] = 0x04;
        System.arraycopy(x, 0, out, 1, 32);
        System.arraycopy(y, 0, out, 33, 32);
        return out;
    }

    private static byte[] toFixed32Bytes(BigInteger val) {
        byte[] raw = val.toByteArray();
        if (raw.length == 32) {
            return raw;
        }
        if (raw.length > 32) {
            return Arrays.copyOfRange(raw, raw.length - 32, raw.length);
        }
        byte[] padded = new byte[32];
        System.arraycopy(raw, 0, padded, 32 - raw.length, raw.length);
        return padded;
    }

    private static byte[] hmacSha256(byte[] key, byte[] data) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data);
    }

    private static byte[] appendOneByte(byte[] prefix) {
        byte[] out = Arrays.copyOf(prefix, prefix.length + 1);
        out[prefix.length] = 0x01;
        return out;
    }

    private static byte[] decodeFlexibleBase64(String input, String fieldName) {
        try {
            String normalized = input.trim().replace('-', '+').replace('_', '/');
            int pad = (4 - (normalized.length() % 4)) % 4;
            normalized = normalized + "=".repeat(pad);
            return Base64.getDecoder().decode(normalized);
        } catch (Exception ex) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-push-keys",
                    "Codifica Base64 non valida",
                    "Il parametro " + fieldName + " non è una stringa Base64 valida."
            );
        }
    }

    private static byte[] base64UrlDecode(String input) {
        String normalized = input.replace('-', '+').replace('_', '/');
        int pad = (4 - (normalized.length() % 4)) % 4;
        return Base64.getDecoder().decode(normalized + "=".repeat(pad));
    }

    private static String base64UrlEncode(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String escapeJson(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
