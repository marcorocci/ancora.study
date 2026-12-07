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
}
