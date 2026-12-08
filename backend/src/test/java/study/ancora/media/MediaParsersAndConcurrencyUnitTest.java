package study.ancora.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.LibraryProperties;
import study.ancora.library.pipeline.ExternalCommandRunner;

/**
 * Test unitari per i formati media, parser di sottotitoli (.srt/.vtt) e trascrizioni YouTube incollate,
 * riallineamento minutaggi per lezioni lunghe divise a pezzi, capitoli e limite di concorrenza ffmpeg (<= 2).
 */
class MediaParsersAndConcurrencyUnitTest {

    @Test
    void F_72_supportedMediaFormatMapsAllSevenFormatsAndExtensions() {
        assertThat(SupportedMediaFormat.values()).hasSize(7);
        assertThat(SupportedMediaFormat.fromExtension("lezione.MP4")).contains(SupportedMediaFormat.MP4);
        assertThat(SupportedMediaFormat.fromExtension("seminario.webm?token=1")).contains(SupportedMediaFormat.WEBM);
        assertThat(SupportedMediaFormat.fromExtension("registrazione.mov")).contains(SupportedMediaFormat.MOV);
        assertThat(SupportedMediaFormat.fromExtension("podcast.mp3")).contains(SupportedMediaFormat.MP3);
        assertThat(SupportedMediaFormat.fromExtension("voce.m4a")).contains(SupportedMediaFormat.M4A);
        assertThat(SupportedMediaFormat.fromExtension("campione.wav")).contains(SupportedMediaFormat.WAV);
        assertThat(SupportedMediaFormat.fromExtension("traccia.ogg")).contains(SupportedMediaFormat.OGG);
        assertThat(SupportedMediaFormat.fromExtension("traccia.opus")).contains(SupportedMediaFormat.OGG);
        assertThat(SupportedMediaFormat.fromExtension("libro.epub")).isEmpty();

        assertThat(SupportedMediaFormat.MP4.hasVideo()).isTrue();
        assertThat(SupportedMediaFormat.MP3.hasVideo()).isFalse();
    }

    @Test
    void F_70_extractYouTubeVideoIdHandlesWatchShortEmbedLiveAndRejectsInvalidUrls() {
        assertThat(TranscriptParser.extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"))
                .contains("dQw4w9WgXcQ");
        assertThat(TranscriptParser.extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?si=abc"))
                .contains("dQw4w9WgXcQ");
        assertThat(TranscriptParser.extractYouTubeVideoId("https://www.youtube.com/embed/dQw4w9WgXcQ"))
                .contains("dQw4w9WgXcQ");
        assertThat(TranscriptParser.extractYouTubeVideoId("https://www.youtube.com/live/dQw4w9WgXcQ"))
                .contains("dQw4w9WgXcQ");
        assertThat(TranscriptParser.extractYouTubeVideoId("https://vimeo.com/12345678")).isEmpty();
        assertThat(TranscriptParser.extractYouTubeVideoId("non-un-url")).isEmpty();
    }

    @Test
    void F_71_F_73_transcriptParserParsesSrtVttAndPastedYouTubeTimestampsFromTestdata() throws Exception {
        Path root = Path.of("..").resolve("testdata").resolve("media");
        if (!Files.exists(root)) {
            root = Path.of("testdata", "media");
        }

        String srt = Files.readString(root.resolve("sottotitoli-lezione.srt"));
        List<TranscriptParser.ParsedSegment> srtSegs = TranscriptParser.parse("srt", srt, 10_000L);
        assertThat(srtSegs).hasSize(3);
        assertThat(srtSegs.get(0).startMs()).isEqualTo(0L);
        assertThat(srtSegs.get(0).endMs()).isEqualTo(4_200L);
        assertThat(srtSegs.get(2).text()).contains("equilibrio di mercato");

        String vtt = Files.readString(root.resolve("sottotitoli-lezione.vtt"));
        List<TranscriptParser.ParsedSegment> vttSegs = TranscriptParser.parse("auto", vtt, 10_000L);
        assertThat(vttSegs).hasSize(3);
        assertThat(vttSegs.get(0).text()).doesNotContain("<v Docente>");
        assertThat(vttSegs.get(1).startMs()).isEqualTo(4_200L);
        assertThat(vttSegs.get(1).endMs()).isEqualTo(7_500L);

        String pasted = Files.readString(root.resolve("trascrizione-youtube-incollata.txt"));
        List<TranscriptParser.ParsedSegment> pastedSegs = TranscriptParser.parse("pasted", pasted, 900_000L);
        assertThat(pastedSegs).hasSize(5);
        assertThat(pastedSegs.get(0).startMs()).isEqualTo(778_000L); // 12:58
        assertThat(pastedSegs.get(0).endMs()).isEqualTo(786_000L);   // 13:06
        assertThat(pastedSegs.get(2).startMs()).isEqualTo(794_000L); // 13:14

        // Anche formato con minutaggio sulla stessa riga e ore [01:02:03]
        String inlinePasted = """
                [00:05] Introduzione al corso di economia politica
                01:02:03 - Conclusione della prima parte sulla domanda aggregata
                """;
        List<TranscriptParser.ParsedSegment> inlineSegs = TranscriptParser.parse("auto", inlinePasted, 3_800_000L);
        assertThat(inlineSegs).hasSize(2);
        assertThat(inlineSegs.get(0).startMs()).isEqualTo(5_000L);
        assertThat(inlineSegs.get(1).startMs()).isEqualTo(3_723_000L);

        assertThatThrownBy(() -> TranscriptParser.parse("pasted", "Testo privo di qualsiasi minutaggio", null))
                .isInstanceOf(ApiProblemException.class);
    }

    @Test
    void F_71_F_73_F_183_rollUpWebVttDeduplicatesTwoAndThreeLineKaraokePreservesEntitiesAndIsStrictlyIdempotent()
            throws Exception {
        // Simula fedelmente un WebVTT auto-generato YouTube ASR con riga placeholder " ",
        // tag karaoke <00:...><c>, micro-cue freeze 10 ms, roll-up a 2/3 righe ed entità HTML
        String youtubeRollUpVtt = """
                WEBVTT
                Kind: captions
                Language: it

                00:00:01.160 --> 00:00:01.170 align:start position:0%
                \u0020
                stai<00:00:01.400><c> scorrendo</c><00:00:01.600><c> Facebook</c><00:00:01.700><c> e</c><00:00:01.800><c> a</c><00:00:01.900><c> un</c><00:00:02.000><c> certo</c>

                00:00:01.170 --> 00:00:03.190 align:start position:0%
                stai scorrendo Facebook e a un certo
                punto<00:00:01.800><c> ti</c><00:00:02.100><c> compare</c><00:00:02.400><c> un</c><00:00:02.700><c> video,</c><00:00:02.950><c> c&#39;è</c><00:00:03.100><c> Giorgia</c>

                00:00:03.190 --> 00:00:03.200 align:start position:0%
                punto ti compare un video, c&#39;è Giorgia
                \u0020

                00:00:03.200 --> 00:00:05.390 align:start position:0%
                punto ti compare un video, c&#39;è Giorgia
                Meloni<00:00:03.600><c> e</c><00:00:03.900><c> accanto</c><00:00:04.200><c> a</c><00:00:04.500><c> lei</c><00:00:04.800><c> il</c><00:00:05.100><c> presidente</c>

                00:00:05.390 --> 00:00:05.400 align:start position:0%
                Meloni e accanto a lei il presidente
                \u0020

                00:00:05.400 --> 00:00:08.050 align:start position:0%
                Meloni e accanto a lei il presidente
                Mattarella<00:00:05.900><c> e</c><00:00:06.200><c> ti</c><00:00:06.600><c> dicono</c><00:00:07.100><c> più</c><00:00:07.400><c> o</c><00:00:07.700><c> meno</c><00:00:07.900><c> con</c>

                00:00:08.050 --> 00:00:08.060 align:start position:0%
                Mattarella e ti dicono più o meno con
                \u0020

                00:00:08.060 --> 00:00:10.500 align:start position:0%
                Mattarella e ti dicono più o meno con
                €250 puoi guadagnarne 40-50.000 in pochi giorni.

                00:00:12.000 --> 00:00:13.000
                Ecco un esempio con List&lt;String&gt;

                00:00:13.000 --> 00:00:14.200
                Ecco un esempio con List&lt;String&gt; &amp; &quot;test&quot;

                00:00:14.200 --> 00:00:15.500
                Ecco un esempio con List&lt;String&gt; &amp; &quot;test&quot; spiegato bene.
                """;

        List<TranscriptParser.ParsedSegment> parsed = TranscriptParser.parse("vtt", youtubeRollUpVtt, 30_000L);
        assertThat(parsed).isNotEmpty();

        String joined = parsed.stream()
                .map(TranscriptParser.ParsedSegment::text)
                .reduce((a, b) -> a + " " + b)
                .orElse("");

        // Ogni frase compare una sola volta (zero ripetizioni roll-up a 2 o 3 righe)
        assertThat(joined).contains("stai scorrendo Facebook e a un certo punto ti compare un video, c'è Giorgia");
        assertThat(joined).contains("Meloni e accanto a lei il presidente Mattarella e ti dicono più o meno con");
        assertThat(joined).contains("€250 puoi guadagnarne 40-50.000 in pochi giorni.");
        assertThat(joined).contains("Ecco un esempio con List<String> & \"test\" spiegato bene.");
        assertThat(joined.indexOf("punto ti compare")).isEqualTo(joined.lastIndexOf("punto ti compare"));
        assertThat(joined.indexOf("Meloni e accanto")).isEqualTo(joined.lastIndexOf("Meloni e accanto"));
        assertThat(joined.indexOf("List<String>")).isEqualTo(joined.lastIndexOf("List<String>"));

        // Accorpamento leggibile entro il tetto <= 160 car. per i frammenti non punteggiati
        assertThat(parsed.size()).isLessThanOrEqualTo(4);
        assertThat(parsed.get(0).startMs()).isEqualTo(1_160L);
        assertThat(parsed.get(0).text().length()).isLessThanOrEqualTo(160);

        // Idempotenza stretta: rieseguire normalizeCueSegments produce esattamente la stessa lista
        assertThat(TranscriptParser.normalizeCueSegments(parsed)).isEqualTo(parsed);

        // Anche su righe già salvate in DB col vecchio clamp +500ms (schema reale dello screenshot)
        List<TranscriptParser.ParsedSegment> legacyDbRows = List.of(
                new TranscriptParser.ParsedSegment(1_160L, 1_660L, "stai scorrendo Facebook e a un certo"),
                new TranscriptParser.ParsedSegment(1_170L, 3_190L, "stai scorrendo Facebook e a un certo punto ti compare un video, c'è Giorgia"),
                new TranscriptParser.ParsedSegment(3_190L, 3_690L, "punto ti compare un video, c'è Giorgia"),
                new TranscriptParser.ParsedSegment(3_200L, 5_390L, "punto ti compare un video, c'è Giorgia Meloni e accanto a lei il presidente"),
                new TranscriptParser.ParsedSegment(5_390L, 5_890L, "Meloni e accanto a lei il presidente"),
                new TranscriptParser.ParsedSegment(5_400L, 8_050L, "Meloni e accanto a lei il presidente Mattarella e ti dicono più o meno con")
        );
        List<TranscriptParser.ParsedSegment> repaired = TranscriptParser.normalizeCueSegments(legacyDbRows);
        assertThat(repaired).hasSize(1);
        assertThat(repaired.get(0).startMs()).isEqualTo(1_160L);
        assertThat(repaired.get(0).text()).isEqualTo(
                "stai scorrendo Facebook e a un certo punto ti compare un video, c'è Giorgia Meloni e accanto a lei il presidente Mattarella e ti dicono più o meno con"
        );
        assertThat(TranscriptParser.normalizeCueSegments(repaired)).isEqualTo(repaired);

        // Test selectBestCaptionId: standard > ASR (maiuscolo), lingua preferita BCP-47, ignora bozze/non-serving e regge stub minimi
        ObjectMapper om = new ObjectMapper();
        var items = om.readTree("""
                [
                  { "id": "cap-draft", "snippet": { "trackKind": "standard", "language": "it", "isDraft": true, "status": "serving" } },
                  { "id": "cap-sync", "snippet": { "trackKind": "standard", "language": "it", "isDraft": false, "status": "syncing" } },
                  { "id": "cap-asr-it", "snippet": { "trackKind": "ASR", "language": "it", "isDraft": false, "status": "serving" } },
                  { "id": "cap-std-en", "snippet": { "trackKind": "standard", "language": "en", "isDraft": false, "status": "serving" } },
                  { "id": "cap-std-it-reg", "snippet": { "trackKind": "standard", "language": "it-IT", "isDraft": false, "status": "serving" } }
                ]
                """);
        assertThat(YouTubeIntegrationService.selectBestCaptionId(items, "it")).isEqualTo("cap-std-it-reg");
        assertThat(YouTubeIntegrationService.selectBestCaptionId(items, "en")).isEqualTo("cap-std-en");

        var onlyAsr = om.readTree("""
                [
                  { "id": "cap-asr-en", "snippet": { "trackKind": "ASR", "language": "en", "status": "serving" } },
                  { "id": "cap-asr-it", "snippet": { "trackKind": "ASR", "language": "it-IT", "status": "serving" } }
                ]
                """);
        assertThat(YouTubeIntegrationService.selectBestCaptionId(onlyAsr, "it")).isEqualTo("cap-asr-it");

        var minimalStub = om.readTree("[{\"id\":\"cap-it-1\"}]");
        assertThat(YouTubeIntegrationService.selectBestCaptionId(minimalStub, null)).isEqualTo("cap-it-1");
    }

    @Test
    void F_74_realignChunksAndProportionalPlainTextSplitAlignOneHourLectureAcrossFourChunks() {
        long oneHourMs = 3_600_000L;
        List<TranscriptParser.ChunkSegment> rawChunks = new ArrayList<>();
        rawChunks.addAll(MediaTranscriptionService.splitPlainChunkTextProportional(
                0L, 900_000L, "Primo quarto d'ora sulla curva di domanda. Effetto sostituzione e reddito."));
        rawChunks.add(new TranscriptParser.ChunkSegment(900_000L, 12_000L, 25_000L, "Secondo quarto d'ora sull'offerta."));
        rawChunks.add(new TranscriptParser.ChunkSegment(1_800_000L, 5_000L, 18_000L, "Terzo quarto d'ora sull'equilibrio."));
        rawChunks.add(new TranscriptParser.ChunkSegment(2_700_000L, 880_000L, 910_000L, "Chiusura dell'ora di lezione."));

        List<TranscriptParser.ParsedSegment> realigned = TranscriptParser.realignChunks(rawChunks, oneHourMs);
        assertThat(realigned).hasSize(5);
        assertThat(realigned.get(0).startMs()).isEqualTo(0L);
        assertThat(realigned.get(2).startMs()).isEqualTo(912_000L);
        assertThat(realigned.get(3).startMs()).isEqualTo(1_805_000L);
        assertThat(realigned.get(4).startMs()).isEqualTo(3_580_000L);
        assertThat(realigned.get(4).endMs()).isEqualTo(3_600_000L);
    }

    @Test
    void F_79_parseDescriptionChaptersAndIso8601Duration() {
        String desc = """
                Lezione universitaria completa.
                00:00 Introduzione
                13:14 L'equilibrio di mercato
                28:40 Elasticità rispetto al prezzo
                """;
        List<TranscriptParser.ParsedChapter> chapters = TranscriptParser.parseDescriptionChapters(desc);
        assertThat(chapters).hasSize(3);
        assertThat(chapters.get(1).startMs()).isEqualTo(794_000L);
        assertThat(chapters.get(1).title()).isEqualTo("L'equilibrio di mercato");

        assertThat(TranscriptParser.parseIso8601DurationMs("PT48M12S")).isEqualTo(2_892_000L);
        assertThat(TranscriptParser.parseIso8601DurationMs("PT1H0M0S")).isEqualTo(3_600_000L);
        assertThat(TranscriptParser.parseIso8601DurationMs("P0D")).isNull();
        assertThat(TranscriptParser.parseIso8601DurationMs("PT0S")).isNull();
    }

    @Test
    void F_180_extractYouTubeLinkInfoHandlesPlaylistsMixedUrlsShortUrlsAndSpecialDenylist() {
        var playlistOnly = TranscriptParser.extractYouTubeLinkInfo(
                "https://www.youtube.com/playlist?list=PL1234567890abcdef"
        );
        assertThat(playlistOnly.videoId()).isEmpty();
        assertThat(playlistOnly.playlistId()).contains("PL1234567890abcdef");
        assertThat(playlistOnly.specialUnsupportedPlaylist()).isFalse();

        var watchAndList = TranscriptParser.extractYouTubeLinkInfo(
                "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef&index=3"
        );
        assertThat(watchAndList.videoId()).contains("dQw4w9WgXcQ");
        assertThat(watchAndList.playlistId()).contains("PL1234567890abcdef");
        assertThat(watchAndList.specialUnsupportedPlaylist()).isFalse();

        var shortAndList = TranscriptParser.extractYouTubeLinkInfo(
                "https://youtu.be/dQw4w9WgXcQ?list=PLshortList12345678"
        );
        assertThat(shortAndList.videoId()).contains("dQw4w9WgXcQ");
        assertThat(shortAndList.playlistId()).contains("PLshortList12345678");
        assertThat(shortAndList.specialUnsupportedPlaylist()).isFalse();

        var musicPlaylist = TranscriptParser.extractYouTubeLinkInfo(
                "https://music.youtube.com/playlist?list=OLAK5uy_k1234567890abcdef"
        );
        assertThat(musicPlaylist.videoId()).isEmpty();
        assertThat(musicPlaylist.playlistId()).contains("OLAK5uy_k1234567890abcdef");
        assertThat(musicPlaylist.specialUnsupportedPlaylist()).isFalse();

        var embedVideoseries = TranscriptParser.extractYouTubeLinkInfo(
                "https://www.youtube-nocookie.com/embed/videoseries?list=PLembed1234567890"
        );
        assertThat(embedVideoseries.videoId()).isEmpty();
        assertThat(embedVideoseries.playlistId()).contains("PLembed1234567890");
        assertThat(embedVideoseries.specialUnsupportedPlaylist()).isFalse();

        // Liste speciali (WL, LL, LM, HL, RD*, FL*, UL*) rifiutate come playlist ma video singolo preservato
        for (String special : List.of("WL", "LL", "LM", "HL", "RDdQw4w9WgXcQ", "FLxyz12345", "ULabc12345")) {
            var onlySpecial = TranscriptParser.extractYouTubeLinkInfo(
                    "https://www.youtube.com/playlist?list=" + special
            );
            assertThat(onlySpecial.playlistId()).isEmpty();
            assertThat(onlySpecial.specialUnsupportedPlaylist()).isTrue();

            var videoWithSpecial = TranscriptParser.extractYouTubeLinkInfo(
                    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=" + special
            );
            assertThat(videoWithSpecial.videoId()).contains("dQw4w9WgXcQ");
            assertThat(videoWithSpecial.playlistId()).isEmpty();
            assertThat(videoWithSpecial.specialUnsupportedPlaylist()).isTrue();
        }

        // Host non YouTube rifiutato
        var evilHost = TranscriptParser.extractYouTubeLinkInfo(
                "https://evil-youtube.com/playlist?list=PL1234567890abcdef"
        );
        assertThat(evilHost.videoId()).isEmpty();
        assertThat(evilHost.playlistId()).isEmpty();
        assertThat(evilHost.specialUnsupportedPlaylist()).isFalse();
    }

    @Test
    void NF_45_ffmpegConcurrencyLimiterCapsParallelPermitsStrictlyAtTwo() throws Exception {
        LibraryProperties libProps = new LibraryProperties(
                209_715_200L,
                2_147_483_648L,
                7200,
                5_242_880,
                Duration.ofMinutes(5),
                Duration.ofMinutes(15),
                Duration.ofMinutes(5),
                2000L
        );
        MediaProperties mediaProps = new MediaProperties(
                "https://www.googleapis.com/youtube/v3",
                "",
                "https://www.youtube.com/oembed",
                "https://ancora.study/api/v1/integrations/youtube/callback",
                "https://oauth2.googleapis.com/revoke",
                "gpt-4o-transcribe",
                new BigDecimal("0.0045"),
                900,
                2,
                false
        );

        FfmpegMediaProcessor processor = new FfmpegMediaProcessor(
                new ExternalCommandRunner(),
                libProps,
                mediaProps,
                new ObjectMapper()
        );
        processor.resetPeakConcurrentJobs();

        int totalTasks = 6;
        CountDownLatch readyLatch = new CountDownLatch(totalTasks);
        CountDownLatch startLatch = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(totalTasks);
        try {
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < totalTasks; i++) {
                final int idx = i;
                futures.add(pool.submit(() -> {
                    readyLatch.countDown();
                    startLatch.await(5, TimeUnit.SECONDS);
                    return processor.runWithConcurrencyPermit(() -> {
                        try {
                            Thread.sleep(60L);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                        return idx;
                    });
                }));
            }
            assertThat(readyLatch.await(5, TimeUnit.SECONDS)).isTrue();
            startLatch.countDown();
            for (Future<Integer> f : futures) {
                f.get(10, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }

        assertThat(processor.maxParallelJobs()).isEqualTo(2);
        assertThat(processor.peakConcurrentJobsObserved()).isEqualTo(2);
    }

    @Test
    void ADR0011_F_71_F_73_transcriptParserParsesNativeYouTubeSbvRejectsXmlAndRanksCaptionCandidates() throws Exception {
        String sbv = """
                0:00:01.000,0:00:04.200
                Benvenuti alla lezione sul tango
                e sulla postura di base.

                0:00:04.200,0:00:07.800
                e sulla postura di base.
                Ora vediamo il passo incrociato.
                """;
        assertThat(TranscriptParser.detectFormat("auto", sbv)).isEqualTo("sbv");
        List<TranscriptParser.ParsedSegment> sbvSegs = TranscriptParser.parse("auto", sbv, 10_000L);
        assertThat(sbvSegs).hasSize(2);
        assertThat(sbvSegs.get(0).startMs()).isEqualTo(1_000L);
        assertThat(sbvSegs.get(0).text()).isEqualTo("Benvenuti alla lezione sul tango e sulla postura di base.");
        assertThat(sbvSegs.get(1).text()).isEqualTo("Ora vediamo il passo incrociato.");
        assertThat(TranscriptParser.normalizeCueSegments(sbvSegs)).isEqualTo(sbvSegs);

        // Rifiuto esplicito payload XML/TTML/HTML (ADR 0011)
        assertThatThrownBy(() -> TranscriptParser.parse("auto", "<?xml version=\"1.0\"?><tt><body><p begin=\"00:01\">ciao</p></body></tt>", null))
                .isInstanceOf(ApiProblemException.class);
        assertThatThrownBy(() -> TranscriptParser.parse("auto", "<html><body>00:01 errore</body></html>", null))
                .isInstanceOf(ApiProblemException.class);

        // Ranking tracce caption: standard > asr > forced, lingua preferita, esclude draft e non-serving, cap max 2
        ObjectMapper mapper = new ObjectMapper();
        var items = mapper.readTree("""
                [
                  {"id":"draft-1","snippet":{"language":"it","trackKind":"standard","isDraft":true,"status":"serving"}},
                  {"id":"syncing-1","snippet":{"language":"it","trackKind":"standard","isDraft":false,"status":"syncing"}},
                  {"id":"asr-en","snippet":{"language":"en","trackKind":"asr","isDraft":false,"status":"serving"}},
                  {"id":"asr-it","snippet":{"language":"it","trackKind":"asr","isDraft":false,"status":"serving"}},
                  {"id":"std-it-IT","snippet":{"language":"it-IT","trackKind":"standard","isDraft":false,"status":"serving"}},
                  {"id":"forced-it","snippet":{"language":"it","trackKind":"forced","isDraft":false,"status":"serving"}}
                ]
                """);
        List<String> ranked = YouTubeIntegrationService.rankCaptionCandidates(items, "it");
        assertThat(ranked).containsExactly("std-it-IT", "asr-it");
        assertThat(YouTubeIntegrationService.selectBestCaptionId(items, "it")).isEqualTo("std-it-IT");
    }
}
