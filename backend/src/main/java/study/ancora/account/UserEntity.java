package study.ancora.account;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "users")
public class UserEntity {

    @Id
    @Column(name = "id", nullable = false)
    private UUID id;

    @Column(name = "email", length = 320, nullable = false, unique = true)
    private String email;

    @Column(name = "display_name", length = 120)
    private String displayName;

    @Column(name = "password_hash", columnDefinition = "text")
    private String passwordHash;

    @Column(name = "email_verified_at")
    private Instant emailVerifiedAt;

    @Column(name = "locale", length = 16, nullable = false)
    private String locale = "it";

    @Column(name = "role", length = 16, nullable = false)
    private String role = "user";

    @Column(name = "status", length = 16, nullable = false)
    private String status = "active";

    @Column(name = "plan", length = 16, nullable = false)
    private String plan = "free";

    @Column(name = "plan_tier", length = 24, nullable = false)
    private String planTier = "free";

    @Column(name = "plan_expires_at")
    private Instant planExpiresAt;

    @Column(name = "billing_customer_id", length = 128)
    private String billingCustomerId;

    @Column(name = "age_confirmed_at", nullable = false)
    private Instant ageConfirmedAt;

    @Column(name = "terms_accepted_at", nullable = false)
    private Instant termsAcceptedAt;

    @Column(name = "storage_used_bytes", nullable = false)
    private long storageUsedBytes;

    @Column(name = "video_used_bytes", nullable = false)
    private long videoUsedBytes;

    @Column(name = "onboarding_done_at")
    private Instant onboardingDoneAt;

    @Column(name = "transcription_consent_at")
    private Instant transcriptionConsentAt;

    @Column(name = "last_active_at", nullable = false)
    private Instant lastActiveAt;

    @Column(name = "inactivity_warned_at")
    private Instant inactivityWarnedAt;

    @Column(name = "inactivity_files_purged_at")
    private Instant inactivityFilesPurgedAt;

    @Column(name = "is_guest", nullable = false)
    private boolean guest = false;

    @Column(name = "guest_expires_at")
    private Instant guestExpiresAt;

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

    public String getEmail() {
        return email;
    }

    public void setEmail(String email) {
        this.email = email;
    }

    public String getDisplayName() {
        return displayName;
    }

    public void setDisplayName(String displayName) {
        this.displayName = displayName;
    }

    public String getPasswordHash() {
        return passwordHash;
    }

    public void setPasswordHash(String passwordHash) {
        this.passwordHash = passwordHash;
    }

    public Instant getEmailVerifiedAt() {
        return emailVerifiedAt;
    }

    public void setEmailVerifiedAt(Instant emailVerifiedAt) {
        this.emailVerifiedAt = emailVerifiedAt;
    }

    public String getLocale() {
        return locale;
    }

    public void setLocale(String locale) {
        this.locale = locale;
    }

    public String getRole() {
        return role;
    }

    public void setRole(String role) {
        this.role = role;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public String getPlan() {
        return plan;
    }

    public void setPlan(String plan) {
        this.plan = plan;
    }

    public String getPlanTier() {
        return planTier;
    }

    public void setPlanTier(String planTier) {
        this.planTier = planTier;
    }

    public Instant getPlanExpiresAt() {
        return planExpiresAt;
    }

    public void setPlanExpiresAt(Instant planExpiresAt) {
        this.planExpiresAt = planExpiresAt;
    }

    public String getBillingCustomerId() {
        return billingCustomerId;
    }

    public void setBillingCustomerId(String billingCustomerId) {
        this.billingCustomerId = billingCustomerId;
    }

    public Instant getAgeConfirmedAt() {
        return ageConfirmedAt;
    }

    public void setAgeConfirmedAt(Instant ageConfirmedAt) {
        this.ageConfirmedAt = ageConfirmedAt;
    }

    public Instant getTermsAcceptedAt() {
        return termsAcceptedAt;
    }

    public void setTermsAcceptedAt(Instant termsAcceptedAt) {
        this.termsAcceptedAt = termsAcceptedAt;
    }

    public long getStorageUsedBytes() {
        return storageUsedBytes;
    }

    public void setStorageUsedBytes(long storageUsedBytes) {
        this.storageUsedBytes = storageUsedBytes;
    }

    public long getVideoUsedBytes() {
        return videoUsedBytes;
    }

    public void setVideoUsedBytes(long videoUsedBytes) {
        this.videoUsedBytes = videoUsedBytes;
    }

    public Instant getOnboardingDoneAt() {
        return onboardingDoneAt;
    }

    public void setOnboardingDoneAt(Instant onboardingDoneAt) {
        this.onboardingDoneAt = onboardingDoneAt;
    }

    public Instant getTranscriptionConsentAt() {
        return transcriptionConsentAt;
    }

    public void setTranscriptionConsentAt(Instant transcriptionConsentAt) {
        this.transcriptionConsentAt = transcriptionConsentAt;
    }

    public Instant getLastActiveAt() {
        return lastActiveAt;
    }

    public void setLastActiveAt(Instant lastActiveAt) {
        this.lastActiveAt = lastActiveAt;
    }

    public Instant getInactivityWarnedAt() {
        return inactivityWarnedAt;
    }

    public void setInactivityWarnedAt(Instant inactivityWarnedAt) {
        this.inactivityWarnedAt = inactivityWarnedAt;
    }

    public Instant getInactivityFilesPurgedAt() {
        return inactivityFilesPurgedAt;
    }

    public void setInactivityFilesPurgedAt(Instant inactivityFilesPurgedAt) {
        this.inactivityFilesPurgedAt = inactivityFilesPurgedAt;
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

    public boolean isGuest() {
        return guest;
    }

    public void setGuest(boolean guest) {
        this.guest = guest;
    }

    public Instant getGuestExpiresAt() {
        return guestExpiresAt;
    }

    public void setGuestExpiresAt(Instant guestExpiresAt) {
        this.guestExpiresAt = guestExpiresAt;
    }
}
