package study.ancora.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class AiContextTextSplitterTest {

    @Test
    void F_42_NF_11_capsSurroundingContextAroundSelectionToMaxWords() {
        StringBuilder prefix = new StringBuilder();
        for (int i = 0; i < 1600; i++) {
            prefix.append("parolaPrima").append(i).append(' ');
        }
        String selection = "passaggio centrale scelto dallo studente";
        StringBuilder suffix = new StringBuilder();
        for (int i = 0; i < 1600; i++) {
            suffix.append("parolaDopo").append(i).append(' ');
        }
        String hugeChapter = prefix + selection + " " + suffix;

        String bounded = AiContextTextSplitter.boundedSelectionContext(selection, hugeChapter, 2000);

        assertThat(bounded).contains(selection);
        assertThat(AiContextTextSplitter.wordCount(bounded)).isLessThanOrEqualTo(2000);
    }

    @Test
    void F_43_splitsLongChapterIntoBalancedChunks() {
        StringBuilder longText = new StringBuilder();
        for (int p = 0; p < 8; p++) {
            for (int w = 0; w < 900; w++) {
                longText.append("termine").append(w).append(' ');
            }
            longText.append("\n\n");
        }

        List<String> chunks = AiContextTextSplitter.chunkChapterByWords(longText.toString(), 3000);

        assertThat(chunks).hasSizeGreaterThanOrEqualTo(3);
        for (String chunk : chunks) {
            assertThat(AiContextTextSplitter.wordCount(chunk)).isLessThanOrEqualTo(3000);
        }
    }

    @Test
    void F_49_NF_04_NF_12_resolvesReplyLanguagesAndRedactsSensitiveToStrings() {
        assertThat(AiContextTextSplitter.resolveReplyLanguage(null, "ui", "it", "en")).isEqualTo("it");
        assertThat(AiContextTextSplitter.resolveReplyLanguage(null, "content", "it", "en-GB")).isEqualTo("en");
        assertThat(AiContextTextSplitter.resolveReplyLanguage("fr", "ui", "it", "en")).isEqualTo("fr");

        var keyReq = new AiDtos.SaveApiKeyRequest("sk-or-v1-supersecret9999");
        var actionReq = new AiDtos.AiActionRequest(
                UUID.randomUUID(), "explain", "testo segreto", "contesto segreto",
                "capitolo segreto", "Cap 1", "domanda segreta", null, null, Map.of(), null, null
        );
        var trReq = new AiDtos.TranslateRequest(UUID.randomUUID(), "frase segreta", "en", "it");

        assertThat(keyReq.toString()).doesNotContain("supersecret9999");
        assertThat(actionReq.toString()).doesNotContain("segreto").doesNotContain("segreta");
        assertThat(trReq.toString()).doesNotContain("frase segreta");
    }
}
