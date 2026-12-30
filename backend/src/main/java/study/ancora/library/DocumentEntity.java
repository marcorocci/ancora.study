package study.ancora.library;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "documents")
public class DocumentEntity {

    @Id
    @Column(name = "id", nullable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "title", length = 500, nullable = false)
    private String title;

    @Column(name = "author", length = 300)
    private String author;

    @Column(name = "language", length = 16)
    private String language;

    @Column(name = "search_config", length = 32, nullable = false)
    private String searchConfig = "simple";

    @Column(name = "original_format", length = 16, nullable = false)
    private String originalFormat;

    @Column(name = "render_kind", length = 16, nullable = false)
    private String renderKind;

    @Column(name = "original_key", length = 512)
    private String originalKey;

    @Column(name = "render_key", length = 512)
    private String renderKey;

    @Column(name = "cover_key", length = 512)
    private String coverKey;

    @Column(name = "size_bytes", nullable = false)
    private long sizeBytes;

    @Column(name = "page_count")
    private Integer pageCount;

    @Column(name = "status", length = 16, nullable = false)
    private String status;

    @Column(name = "error", columnDefinition = "text")
    private String error;

    @Column(name = "media_source", length = 16)
    private String mediaSource;

    @Column(name = "youtube_video_id", length = 32)
    private String youtubeVideoId;

    @Column(name = "source_url", length = 2048)
    private String sourceUrl;

    @Column(name = "duration_ms")
    private Long durationMs;

    @Column(name = "audio_key", length = 512)
    private String audioKey;

    @Column(name = "video_low_key", length = 512)
    private String videoLowKey;

    @Column(name = "transcript_status", length = 16, nullable = false)
    private String transcriptStatus = "none";

    @Column(name = "transcript_source", length = 32)
    private String transcriptSource;

    @Column(name = "extracted_text", columnDefinition = "text")
    private String extractedText;

    @Column(name = "ocr_status", length = 16, nullable = false)
    private String ocrStatus = "none";

    @Column(name = "ocr_language", length = 32)
    private String ocrLanguage;

    @Column(name = "ocr_pages_missing_text", nullable = false)
    private int ocrPagesMissingText = 0;

    @Column(name = "ocr_pages_done", nullable = false)
    private int ocrPagesDone = 0;

    @Column(name = "ocr_cancel_requested", nullable = false)
    private boolean ocrCancelRequested = false;

    @Column(name = "ocr_force", nullable = false)
    private boolean ocrForce = false;

    @Column(name = "ocr_error", columnDefinition = "text")
    private String ocrError;

    @Column(name = "ocr_completed_at")
    private Instant ocrCompletedAt;

    @Column(name = "render_version", nullable = false)
    private int renderVersion = 1;

    @Column(name = "sample_key", length = 32)
    private String sampleKey;

    @Column(name = "last_opened_at")
    private Instant lastOpenedAt;

    @Column(name = "hidden_at")
    private Instant hiddenAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    public UUID getId() {
        return id;
    }

    public void setId(UUID id) {
        this.id = id;
    }

    public UUID getUserId() {
        return userId;
    }

    public void setUserId(UUID userId) {
        this.userId = userId;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public String getAuthor() {
        return author;
    }

    public void setAuthor(String author) {
        this.author = author;
    }

    public String getLanguage() {
        return language;
    }

    public void setLanguage(String language) {
        this.language = language;
    }

    public String getSearchConfig() {
        return searchConfig;
    }

    public void setSearchConfig(String searchConfig) {
        this.searchConfig = searchConfig;
    }

    public String getOriginalFormat() {
        return originalFormat;
    }

    public void setOriginalFormat(String originalFormat) {
        this.originalFormat = originalFormat;
    }

    public String getRenderKind() {
        return renderKind;
    }

    public void setRenderKind(String renderKind) {
        this.renderKind = renderKind;
    }

    public String getOriginalKey() {
        return originalKey;
    }

    public void setOriginalKey(String originalKey) {
        this.originalKey = originalKey;
    }

    public String getRenderKey() {
        return renderKey;
    }

    public void setRenderKey(String renderKey) {
        this.renderKey = renderKey;
    }

    public String getCoverKey() {
        return coverKey;
    }

    public void setCoverKey(String coverKey) {
        this.coverKey = coverKey;
    }

    public long getSizeBytes() {
        return sizeBytes;
    }

    public void setSizeBytes(long sizeBytes) {
        this.sizeBytes = sizeBytes;
    }

    public Integer getPageCount() {
        return pageCount;
    }

    public void setPageCount(Integer pageCount) {
        this.pageCount = pageCount;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public String getError() {
        return error;
    }

    public void setError(String error) {
        this.error = error;
    }

    public String getTranscriptStatus() {
        return transcriptStatus;
    }

    public void setTranscriptStatus(String transcriptStatus) {
        this.transcriptStatus = transcriptStatus;
    }

    public String getMediaSource() {
        return mediaSource;
    }

    public void setMediaSource(String mediaSource) {
        this.mediaSource = mediaSource;
    }

    public String getYoutubeVideoId() {
        return youtubeVideoId;
    }

    public void setYoutubeVideoId(String youtubeVideoId) {
        this.youtubeVideoId = youtubeVideoId;
    }

    public String getSourceUrl() {
        return sourceUrl;
    }

    public void setSourceUrl(String sourceUrl) {
        this.sourceUrl = sourceUrl;
    }

    public Long getDurationMs() {
        return durationMs;
    }

    public void setDurationMs(Long durationMs) {
        this.durationMs = durationMs;
    }

    public String getAudioKey() {
        return audioKey;
    }

    public void setAudioKey(String audioKey) {
        this.audioKey = audioKey;
    }

    public String getVideoLowKey() {
        return videoLowKey;
    }

    public void setVideoLowKey(String videoLowKey) {
        this.videoLowKey = videoLowKey;
    }

    public String getTranscriptSource() {
        return transcriptSource;
    }

    public void setTranscriptSource(String transcriptSource) {
        this.transcriptSource = transcriptSource;
    }

    public String getExtractedText() {
        return extractedText;
    }

    public void setExtractedText(String extractedText) {
        this.extractedText = extractedText;
    }

    public String getOcrStatus() {
        return ocrStatus;
    }

    public void setOcrStatus(String ocrStatus) {
        this.ocrStatus = ocrStatus;
    }

    public String getOcrLanguage() {
        return ocrLanguage;
    }

    public void setOcrLanguage(String ocrLanguage) {
        this.ocrLanguage = ocrLanguage;
    }

    public int getOcrPagesMissingText() {
        return ocrPagesMissingText;
    }

    public void setOcrPagesMissingText(int ocrPagesMissingText) {
        this.ocrPagesMissingText = ocrPagesMissingText;
    }

    public int getOcrPagesDone() {
        return ocrPagesDone;
    }

    public void setOcrPagesDone(int ocrPagesDone) {
        this.ocrPagesDone = ocrPagesDone;
    }

    public boolean isOcrCancelRequested() {
        return ocrCancelRequested;
    }

    public void setOcrCancelRequested(boolean ocrCancelRequested) {
        this.ocrCancelRequested = ocrCancelRequested;
    }

    public boolean isOcrForce() {
        return ocrForce;
    }

    public void setOcrForce(boolean ocrForce) {
        this.ocrForce = ocrForce;
    }

    public String getOcrError() {
        return ocrError;
    }

    public void setOcrError(String ocrError) {
        this.ocrError = ocrError;
    }

    public Instant getOcrCompletedAt() {
        return ocrCompletedAt;
    }

    public void setOcrCompletedAt(Instant ocrCompletedAt) {
        this.ocrCompletedAt = ocrCompletedAt;
    }

    public int getRenderVersion() {
        return renderVersion;
    }

    public void setRenderVersion(int renderVersion) {
        this.renderVersion = renderVersion;
    }

    public String getSampleKey() {
        return sampleKey;
    }

    public void setSampleKey(String sampleKey) {
        this.sampleKey = sampleKey;
    }

    public Instant getLastOpenedAt() {
        return lastOpenedAt;
    }

    public void setLastOpenedAt(Instant lastOpenedAt) {
        this.lastOpenedAt = lastOpenedAt;
    }

    public Instant getHiddenAt() {
        return hiddenAt;
    }

    public void setHiddenAt(Instant hiddenAt) {
        this.hiddenAt = hiddenAt;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(Instant createdAt) {
        this.createdAt = createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }
}
