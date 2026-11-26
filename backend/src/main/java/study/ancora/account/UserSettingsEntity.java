package study.ancora.account;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalTime;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "user_settings")
public class UserSettingsEntity {

    @Id
    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "reader_prefs", columnDefinition = "jsonb", nullable = false)
    private Map<String, Object> readerPrefs = new HashMap<>();

    @Column(name = "default_provider", length = 32)
    private String defaultProvider;

    @Column(name = "default_model", length = 128)
    private String defaultModel;

    @Column(name = "desired_retention", precision = 4, scale = 3, nullable = false)
    private BigDecimal desiredRetention = new BigDecimal("0.900");

    @Column(name = "ai_response_language", length = 16, nullable = false)
    private String aiResponseLanguage = "ui";

    @Column(name = "translate_to", length = 16, nullable = false)
    private String translateTo = "it";

    @Column(name = "timezone", length = 64, nullable = false)
    private String timezone = "Europe/Rome";

    @Column(name = "reminder_time", nullable = false)
    private LocalTime reminderTime = LocalTime.of(20, 30);

    @Column(name = "reminder_push", nullable = false)
    private boolean reminderPush;

    @Column(name = "reminder_email", nullable = false)
    private boolean reminderEmail;

    @Column(name = "ai_billing_mode", length = 16, nullable = false)
    private String aiBillingMode = "auto";

    @Column(name = "pro_default_model", length = 128)
    private String proDefaultModel;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    public String getAiBillingMode() {
        return aiBillingMode;
    }

    public void setAiBillingMode(String aiBillingMode) {
        this.aiBillingMode = aiBillingMode;
    }

    public String getProDefaultModel() {
        return proDefaultModel;
    }

    public void setProDefaultModel(String proDefaultModel) {
        this.proDefaultModel = proDefaultModel;
    }

    public UUID getUserId() {
        return userId;
    }

    public void setUserId(UUID userId) {
        this.userId = userId;
    }

    public Map<String, Object> getReaderPrefs() {
        return readerPrefs;
    }

    public void setReaderPrefs(Map<String, Object> readerPrefs) {
        this.readerPrefs = readerPrefs;
    }

    public String getDefaultProvider() {
        return defaultProvider;
    }

    public void setDefaultProvider(String defaultProvider) {
        this.defaultProvider = defaultProvider;
    }

    public String getDefaultModel() {
        return defaultModel;
    }

    public void setDefaultModel(String defaultModel) {
        this.defaultModel = defaultModel;
    }

    public BigDecimal getDesiredRetention() {
        return desiredRetention;
    }

    public void setDesiredRetention(BigDecimal desiredRetention) {
        this.desiredRetention = desiredRetention;
    }

    public String getAiResponseLanguage() {
        return aiResponseLanguage;
    }

    public void setAiResponseLanguage(String aiResponseLanguage) {
        this.aiResponseLanguage = aiResponseLanguage;
    }

    public String getTranslateTo() {
        return translateTo;
    }

    public void setTranslateTo(String translateTo) {
        this.translateTo = translateTo;
    }

    public String getTimezone() {
        return timezone;
    }

    public void setTimezone(String timezone) {
        this.timezone = timezone;
    }

    public LocalTime getReminderTime() {
        return reminderTime;
    }

    public void setReminderTime(LocalTime reminderTime) {
        this.reminderTime = reminderTime;
    }

    public boolean isReminderPush() {
        return reminderPush;
    }

    public void setReminderPush(boolean reminderPush) {
        this.reminderPush = reminderPush;
    }

    public boolean isReminderEmail() {
        return reminderEmail;
    }

    public void setReminderEmail(boolean reminderEmail) {
        this.reminderEmail = reminderEmail;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }
}
