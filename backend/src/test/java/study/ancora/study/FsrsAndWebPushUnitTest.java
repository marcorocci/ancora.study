package study.ancora.study;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.github.openspacedrepetition.Card;
import io.github.openspacedrepetition.Rating;
import io.github.openspacedrepetition.Scheduler;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import study.ancora.common.error.ApiProblemException;

class FsrsAndWebPushUnitTest {

    @Test
    void F_52_fsrsEngineMatchesJavaFsrsReferenceVectorsAcrossMultiStepRatingsAndCustomRetention() {
        FsrsEngine engine = new FsrsEngine();
        UUID cardId = UUID.fromString("00000000-0000-0000-0000-000000000101");
        Instant start = Instant.parse("2026-11-19T12:00:00Z");

        for (String retentionStr : List.of("0.900", "0.850")) {
            BigDecimal retention = new BigDecimal(retentionStr);
            Scheduler referenceScheduler = Scheduler.builder()
                    .desiredRetention(retention.doubleValue())
                    .enableFuzzing(false)
                    .build();

            Card referenceCard = Card.builder()
                    .cardId(cardId.hashCode())
                    .due(start)
                    .build();

            FsrsEngine.CardSnapshot ourSnapshot = new FsrsEngine.CardSnapshot(
                    cardId, start, null, null, 0, 0, 0, 0, 0, "new", null
            );

            int[] ratingsSequence = {3, 3, 1, 2, 3, 4, 1, 3, 3, 4};
            Instant reviewTime = start;

            for (int r : ratingsSequence) {
                StudyDtos.RatingIntervalsDto preview = engine.previewIntervals(ourSnapshot, reviewTime, retention);
                long expectedGoodSec = Math.max(
                        1L,
                        Duration.between(
                                reviewTime,
                                referenceScheduler.reviewCard(referenceCard, Rating.GOOD, reviewTime, 0).card().getDue()
                        ).getSeconds()
                );
                assertThat(preview.goodSeconds()).isEqualTo(expectedGoodSec);

                Rating refRating = FsrsEngine.toFsrsRating(r);
                referenceCard = referenceScheduler.reviewCard(referenceCard, refRating, reviewTime, 4200).card();
                ourSnapshot = engine.review(ourSnapshot, r, reviewTime, 4200, retention).next();

                assertThat(ourSnapshot.due()).isEqualTo(referenceCard.getDue());
                assertThat(ourSnapshot.stability()).isEqualTo(referenceCard.getStability());
                assertThat(ourSnapshot.difficulty()).isEqualTo(referenceCard.getDifficulty());
                assertThat(ourSnapshot.step()).isEqualTo(referenceCard.getStep());
                assertThat(ourSnapshot.lastReview()).isEqualTo(referenceCard.getLastReview());
                assertThat(FsrsEngine.toFsrsState(ourSnapshot.state())).isEqualTo(referenceCard.getState());

                // Il ripasso successivo avviene alla nuova scadenza calcolata
                reviewTime = ourSnapshot.due();
            }
        }

        assertThatThrownBy(() -> FsrsEngine.toFsrsRating(5))
                .isInstanceOf(ApiProblemException.class);
    }

    @Test
    void F_53_interleaveAcrossDocumentsAlternatesCardsRoundRobin() {
        UUID docA = UUID.fromString("00000000-0000-0000-0000-00000000000a");
        UUID docB = UUID.fromString("00000000-0000-0000-0000-00000000000b");
        Instant now = Instant.parse("2026-11-19T12:00:00Z");

        List<StudyDtos.CardResponse> input = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            input.add(sampleCard(docA, "Libro A", i, now));
        }
        for (int i = 0; i < 10; i++) {
            input.add(sampleCard(docB, "Libro B", i, now));
        }

        List<StudyDtos.CardResponse> interleaved = ReviewService.interleaveAcrossDocuments(input, 20);
        assertThat(interleaved).hasSize(20);
        for (int i = 0; i < 20; i++) {
            UUID expectedDoc = (i % 2 == 0) ? docA : docB;
            assertThat(interleaved.get(i).documentId()).isEqualTo(expectedDoc);
        }

        assertThat(ReviewService.interleaveAcrossDocuments(List.of(), 10)).isEmpty();
        assertThat(ReviewService.estimateMinutes(0)).isZero();
        assertThat(ReviewService.estimateMinutes(23)).isEqualTo(8);
    }

    @Test
    void F_56_webPushCryptoGeneratesValidEs256VapidJwtAndAes128GcmPayload() throws Exception {
        WebPushCrypto.VapidKeyStrings generated = WebPushCrypto.generateNewVapidKeyStrings();
        StudyProperties props = new StudyProperties(
                generated.publicKey(),
                generated.privateKey(),
                "mailto:noreply@ancora.study",
                true,
                "0 * * * * *"
        );
        WebPushCrypto crypto = new WebPushCrypto(props);
        assertThat(crypto.getVapidPublicKeyBase64Url()).isEqualTo(generated.publicKey());

        Instant now = Instant.parse("2026-11-19T20:30:00Z");
        String authHeader = crypto.buildVapidAuthorizationHeader("https://fcm.googleapis.com", now);
        assertThat(authHeader).startsWith("vapid t=").contains(", k=" + generated.publicKey());

        // Verifica crittografica della firma ES256 del JWT VAPID
        String jwt = authHeader.substring("vapid t=".length(), authHeader.indexOf(", k="));
        String[] parts = jwt.split("\\.");
        assertThat(parts).hasSize(3);

        AlgorithmParameters ecParams = AlgorithmParameters.getInstance("EC");
        ecParams.init(new ECGenParameterSpec("secp256r1"));
        ECParameterSpec ecSpec = ecParams.getParameterSpec(ECParameterSpec.class);

        byte[] vapidPubRaw = Base64.getUrlDecoder().decode(generated.publicKey());
        ECPublicKey vapidPub = (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(
                new ECPublicKeySpec(
                        new ECPoint(
                                new BigInteger(1, Arrays.copyOfRange(vapidPubRaw, 1, 33)),
                                new BigInteger(1, Arrays.copyOfRange(vapidPubRaw, 33, 65))
                        ),
                        ecSpec
                )
        );
        Signature verifier = Signature.getInstance("SHA256withECDSAinP1363Format");
        verifier.initVerify(vapidPub);
        verifier.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
        assertThat(verifier.verify(Base64.getUrlDecoder().decode(parts[2]))).isTrue();

        // Verifica end-to-end della cifratura RFC 8291 aes128gcm simulando il browser ricevente
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
        kpg.initialize(ecSpec);
        KeyPair uaKeyPair = kpg.generateKeyPair();
        byte[] uaPubBytes = toUncompressedPoint((ECPublicKey) uaKeyPair.getPublic());
        byte[] authSecret = new byte[16];
        new SecureRandom().nextBytes(authSecret);

        String p256dhB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(uaPubBytes);
        String authB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(authSecret);
        String cleartext = "{\"title\":\"Ancora\",\"body\":\"Hai 5 carte da ripassare\",\"url\":\"/study\",\"dueCount\":5}";

        byte[] packet = crypto.encryptPayloadAes128Gcm(p256dhB64, authB64, cleartext);
        ByteBuffer buf = ByteBuffer.wrap(packet);
        byte[] salt = new byte[16];
        buf.get(salt);
        int recordSize = buf.getInt();
        int idLen = Byte.toUnsignedInt(buf.get());
        assertThat(recordSize).isEqualTo(4096);
        assertThat(idLen).isEqualTo(65);

        byte[] asPubBytes = new byte[idLen];
        buf.get(asPubBytes);
        byte[] ciphertext = new byte[buf.remaining()];
        buf.get(ciphertext);

        ECPublicKey asPub = (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(
                new ECPublicKeySpec(
                        new ECPoint(
                                new BigInteger(1, Arrays.copyOfRange(asPubBytes, 1, 33)),
                                new BigInteger(1, Arrays.copyOfRange(asPubBytes, 33, 65))
                        ),
                        ecSpec
                )
        );
        KeyAgreement ka = KeyAgreement.getInstance("ECDH");
        ka.init(uaKeyPair.getPrivate());
        ka.doPhase(asPub, true);
        byte[] sharedSecret = ka.generateSecret();

        byte[] prkKey = hmac(authSecret, sharedSecret);
        ByteArrayOutputStream keyInfo = new ByteArrayOutputStream();
        keyInfo.write("WebPush: info\0".getBytes(StandardCharsets.US_ASCII));
        keyInfo.write(uaPubBytes);
        keyInfo.write(asPubBytes);
        keyInfo.write(1);
        byte[] ikm = hmac(prkKey, keyInfo.toByteArray());
        byte[] prk = hmac(salt, ikm);
        byte[] cek = Arrays.copyOf(hmac(prk, "Content-Encoding: aes128gcm\0\1".getBytes(StandardCharsets.US_ASCII)), 16);
        byte[] nonce = Arrays.copyOf(hmac(prk, "Content-Encoding: nonce\0\1".getBytes(StandardCharsets.US_ASCII)), 12);

        Cipher dec = Cipher.getInstance("AES/GCM/NoPadding");
        dec.init(Cipher.DECRYPT_MODE, new SecretKeySpec(cek, "AES"), new GCMParameterSpec(128, nonce));
        byte[] decryptedPadded = dec.doFinal(ciphertext);
        assertThat(decryptedPadded[decryptedPadded.length - 1]).isEqualTo((byte) 0x02);
        String decryptedJson = new String(decryptedPadded, 0, decryptedPadded.length - 1, StandardCharsets.UTF_8);
        assertThat(decryptedJson).isEqualTo(cleartext);
    }

    private static StudyDtos.CardResponse sampleCard(UUID docId, String title, int idx, Instant due) {
        return new StudyDtos.CardResponse(
                UUID.randomUUID(),
                docId,
                title,
                null,
                "qa",
                "Domanda " + idx,
                "Risposta " + idx,
                "Citazione " + idx,
                Map.of("kind", "pdf", "page", idx + 1),
                "Pagina " + (idx + 1),
                due,
                null,
                null,
                0,
                0,
                0,
                0,
                0,
                "new",
                null,
                due,
                due,
                null
        );
    }

    private static byte[] toUncompressedPoint(ECPublicKey pub) {
        byte[] x = to32(pub.getW().getAffineX());
        byte[] y = to32(pub.getW().getAffineY());
        byte[] out = new byte[65];
        out[0] = 0x04;
        System.arraycopy(x, 0, out, 1, 32);
        System.arraycopy(y, 0, out, 33, 32);
        return out;
    }

    private static byte[] to32(BigInteger bi) {
        byte[] raw = bi.toByteArray();
        if (raw.length == 32) {
            return raw;
        }
        if (raw.length > 32) {
            return Arrays.copyOfRange(raw, raw.length - 32, raw.length);
        }
        byte[] pad = new byte[32];
        System.arraycopy(raw, 0, pad, 32 - raw.length, raw.length);
        return pad;
    }

    private static byte[] hmac(byte[] key, byte[] msg) throws Exception {
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(new SecretKeySpec(key, "HmacSHA256"));
        return m.doFinal(msg);
    }
}
