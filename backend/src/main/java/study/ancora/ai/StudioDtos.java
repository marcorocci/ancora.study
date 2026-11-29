package study.ancora.ai;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Contratti REST per il Workspace Studio AI delimitato per range (F-101..F-106, F-46, NF-12, NF-46).
 */
public final class StudioDtos {

    private StudioDtos() {
    }

    public record StudioToolOptionsDto(
            @Size(max = 24) String summaryStyle,
            @Size(max = 24) String mindmapDepth,
            Integer cardCount,
            @Size(max = 16) String cardFormat,
            Integer questionCount,
            @Size(max = 16) String quizDifficulty,
            @Size(max = 300) String focusPrompt,
            @Size(max = 10_000) String studentExplanation
    ) {
        public StudioToolOptionsDto(
                String summaryStyle,
                String mindmapDepth,
                Integer cardCount,
                String cardFormat,
                Integer questionCount,
                String quizDifficulty,
                String focusPrompt
        ) {
            this(summaryStyle, mindmapDepth, cardCount, cardFormat, questionCount, quizDifficulty, focusPrompt, null);
        }

        @Override
        public String toString() {
            return "StudioToolOptionsDto[summaryStyle=" + summaryStyle
                    + ", mindmapDepth=" + mindmapDepth
                    + ", cardCount=" + cardCount
                    + ", cardFormat=" + cardFormat
                    + ", questionCount=" + questionCount
                    + ", quizDifficulty=" + quizDifficulty
                    + ", focusPrompt=" + (focusPrompt != null && !focusPrompt.isBlank() ? "[REDACTED]" : "none")
                    + ", studentExplanation=" + (studentExplanation != null && !studentExplanation.isBlank() ? "[REDACTED]" : "none") + "]";
        }
    }

    public record StudioGenerateRequest(
            @NotBlank @Size(max = 24) String kind,
            @NotBlank @Size(max = 24) String rangeMode,
            @NotBlank @Size(max = 160) String rangeLabel,
            Integer rangeStart,
            Integer rangeEnd,
            @NotBlank @Size(max = 500_000) String rangeText,
            @Size(max = 16) String responseLanguage,
            @Size(max = 32) String provider,
            @Size(max = 128) String model,
            @Valid StudioToolOptionsDto options
    ) {
        @Override
        public String toString() {
            return "StudioGenerateRequest[kind=" + kind
                    + ", rangeMode=" + rangeMode
                    + ", rangeLabel=" + rangeLabel
                    + ", rangeStart=" + rangeStart
                    + ", rangeEnd=" + rangeEnd
                    + ", options=" + options
                    + ", rangeText=[REDACTED]]";
        }
    }

    public record ProjectStudioGenerateRequest(
            @NotBlank @Size(max = 24) String kind,
            @NotBlank @Size(max = 32) String scopeMode,
            @Size(max = 160) String rangeLabel,
            @Size(max = 16) String responseLanguage,
            @Size(max = 32) String provider,
            @Size(max = 128) String model,
            @Valid StudioToolOptionsDto options
    ) {
        @Override
        public String toString() {
            return "ProjectStudioGenerateRequest[kind=" + kind
                    + ", scopeMode=" + scopeMode
                    + ", rangeLabel=" + rangeLabel
                    + ", options=" + options + "]";
        }
    }

    public record StudioArtifactResponse(
            UUID id,
            UUID documentId,
            UUID projectId,
            List<UUID> sourceDocumentIds,
            String kind,
            String title,
            String rangeMode,
            String rangeLabel,
            Integer rangeStart,
            Integer rangeEnd,
            JsonNode payload,
            String provider,
            String model,
            int wordCount,
            int inputTokens,
            int outputTokens,
            Instant createdAt
    ) {
        public StudioArtifactResponse(
                UUID id,
                UUID documentId,
                String kind,
                String title,
                String rangeMode,
                String rangeLabel,
                Integer rangeStart,
                Integer rangeEnd,
                JsonNode payload,
                String provider,
                String model,
                int wordCount,
                int inputTokens,
                int outputTokens,
                Instant createdAt
        ) {
            this(
                    id,
                    documentId,
                    null,
                    null,
                    kind,
                    title,
                    rangeMode,
                    rangeLabel,
                    rangeStart,
                    rangeEnd,
                    payload,
                    provider,
                    model,
                    wordCount,
                    inputTokens,
                    outputTokens,
                    createdAt
            );
        }
    }

    public record StudioProposedCardDto(
            String type,
            String front,
            String back,
            String citation,
            UUID sourceDocumentId
    ) {
        public StudioProposedCardDto(
                String type,
                String front,
                String back,
                String citation
        ) {
            this(type, front, back, citation, null);
        }
    }

    public record StudioGenerateResponse(
            String kind,
            StudioArtifactResponse artifact,
            List<StudioProposedCardDto> proposedCards,
            String provider,
            String model,
            String responseLanguage,
            int wordCount,
            int inputTokens,
            int outputTokens
    ) {
    }

    public record SummaryKeyPointDto(
            String heading,
            String detail,
            String citation
    ) {
    }

    public record SummaryTermDto(
            String term,
            String definition,
            String citation
    ) {
    }

    public record SummaryPayloadDto(
            String title,
            String overview,
            List<SummaryKeyPointDto> keyPoints,
            List<SummaryTermDto> keyTerms
    ) {
    }

    public record MindMapChildNodeDto(
            String id,
            String label,
            String detail,
            String citation
    ) {
    }

    public record MindMapBranchDto(
            String id,
            String label,
            String summary,
            String citation,
            List<MindMapChildNodeDto> children
    ) {
    }

    public record MindMapPayloadDto(
            String rootLabel,
            List<MindMapBranchDto> branches
    ) {
    }

    public record QuizQuestionDto(
            String id,
            String question,
            List<String> options,
            int correctIndex,
            String explanation,
            String citation
    ) {
    }

    public record QuizPayloadDto(
            String title,
            List<QuizQuestionDto> questions
    ) {
    }

    public record FeynmanPointDto(
            String concept,
            String detail,
            String citation
    ) {
    }

    public record FeynmanImprecisionDto(
            String studentClaim,
            String correction,
            String citation
    ) {
    }

    public record FeynmanPayloadDto(
            String title,
            String studentExplanation,
            String overview,
            List<FeynmanPointDto> accuratePoints,
            List<FeynmanImprecisionDto> imprecisions,
            List<FeynmanPointDto> omissions,
            List<StudioProposedCardDto> gapCards
    ) {
        @Override
        public String toString() {
            return "FeynmanPayloadDto[title=" + title
                    + ", studentExplanation=" + (studentExplanation != null && !studentExplanation.isBlank() ? "[REDACTED]" : "none")
                    + ", accuratePoints=" + (accuratePoints != null ? accuratePoints.size() : 0)
                    + ", imprecisions=" + (imprecisions != null ? imprecisions.size() : 0)
                    + ", omissions=" + (omissions != null ? omissions.size() : 0)
                    + ", gapCards=" + (gapCards != null ? gapCards.size() : 0) + "]";
        }
    }

    public record StudioArtifactExportDto(
            UUID id,
            UUID documentId,
            String documentTitle,
            UUID projectId,
            String projectTitle,
            String kind,
            String title,
            String rangeMode,
            String rangeLabel,
            Integer rangeStart,
            Integer rangeEnd,
            JsonNode payload,
            String provider,
            String model,
            int wordCount,
            Instant createdAt
    ) {
        public StudioArtifactExportDto(
                UUID id,
                UUID documentId,
                String documentTitle,
                String kind,
                String title,
                String rangeMode,
                String rangeLabel,
                Integer rangeStart,
                Integer rangeEnd,
                JsonNode payload,
                String provider,
                String model,
                int wordCount,
                Instant createdAt
        ) {
            this(
                    id,
                    documentId,
                    documentTitle,
                    null,
                    null,
                    kind,
                    title,
                    rangeMode,
                    rangeLabel,
                    rangeStart,
                    rangeEnd,
                    payload,
                    provider,
                    model,
                    wordCount,
                    createdAt
            );
        }
    }
}
