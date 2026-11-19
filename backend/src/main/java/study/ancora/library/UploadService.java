package study.ancora.library;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.CompleteMultipartUploadRequest;
import software.amazon.awssdk.services.s3.model.CompletedMultipartUpload;
import software.amazon.awssdk.services.s3.model.CompletedPart;
import software.amazon.awssdk.services.s3.model.CreateMultipartUploadRequest;
import software.amazon.awssdk.services.s3.model.CreateMultipartUploadResponse;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectResponse;
import software.amazon.awssdk.services.s3.model.ListPartsRequest;
import software.amazon.awssdk.services.s3.model.ListPartsResponse;
import software.amazon.awssdk.services.s3.model.Part;
import software.amazon.awssdk.services.s3.model.UploadPartRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.UploadPartPresignRequest;
import study.ancora.account.AccountService;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.common.error.ApiProblemException;
import study.ancora.library.pipeline.DocumentJobWorker;
import study.ancora.media.MediaPipelineService;
import study.ancora.media.MediaTranscriptService;
import study.ancora.media.SupportedMediaFormat;
import study.ancora.media.TranscriptParser;
import study.ancora.storage.StorageProperties;

/**
 * Caricamento multipart verso Garage S3 con URL firmati e ripresa in caso di caduta rete,
 * sia per documenti/ebook (F-10, F-11) sia per video/audio con quota separata e sottotitoli (F-72, F-73).
 */
@Service
public class UploadService {

    private static final long FREE_DOCS_QUOTA_BYTES = 2L * 1024 * 1024 * 1024;
    private static final long PRO_DOCS_QUOTA_BYTES = 20L * 1024 * 1024 * 1024;
    private static final long FREE_VIDEO_QUOTA_BYTES = 5L * 1024 * 1024 * 1024;
    private static final long PRO_VIDEO_QUOTA_BYTES = 30L * 1024 * 1024 * 1024;
    private static final Duration SESSION_RETENTION = Duration.ofHours(24);

    private final AccountService accountService;
    private final UserRepository userRepository;
    private final UploadSessionRepository uploadSessionRepository;
    private final DocumentRepository documentRepository;
    private final JobRepository jobRepository;
    private final MediaTranscriptService mediaTranscriptService;
    private final S3Client s3Client;
    private final S3Presigner s3Presigner;
    private final StorageProperties storageProperties;
    private final LibraryProperties libraryProperties;
    private final Clock clock;

    public UploadService(
            AccountService accountService,
            UserRepository userRepository,
            UploadSessionRepository uploadSessionRepository,
            DocumentRepository documentRepository,
            JobRepository jobRepository,
            MediaTranscriptService mediaTranscriptService,
            S3Client s3Client,
            S3Presigner s3Presigner,
            StorageProperties storageProperties,
            LibraryProperties libraryProperties,
            Clock clock
    ) {
        this.accountService = accountService;
        this.userRepository = userRepository;
        this.uploadSessionRepository = uploadSessionRepository;
        this.documentRepository = documentRepository;
        this.jobRepository = jobRepository;
        this.mediaTranscriptService = mediaTranscriptService;
        this.s3Client = s3Client;
        this.s3Presigner = s3Presigner;
        this.storageProperties = storageProperties;
        this.libraryProperties = libraryProperties;
        this.clock = clock;
    }

    @Transactional
    public UploadDtos.InitiateUploadResponse initiateOrResumeUpload(
            UUID userId,
            UploadDtos.InitiateUploadRequest request
    ) {
        accountService.requireVerifiedEmail(userId);
        UserEntity user = userRepository.findById(userId).orElseThrow();

        String safeFilename = sanitizeFilename(request.filename());
        SupportedFormat docFormat = SupportedFormat.fromExtension(safeFilename).orElse(null);
        SupportedMediaFormat mediaFormat = docFormat == null
                ? SupportedMediaFormat.fromExtension(safeFilename).orElse(null)
                : null;

        if (docFormat == null && mediaFormat == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "unsupported-format",
                    "Formato non supportato",
                    "Formato non accettato. Carica un documento (PDF, EPUB, MOBI, AZW3, FB2, CBZ, DOCX, ODT, RTF, TXT, MD, HTML) oppure un video/audio (MP4, WebM, MOV, MP3, M4A, WAV, OGG)."
            );
        }

        boolean isPro = "pro".equalsIgnoreCase(user.getPlan());
        String defaultContentType;

        if (mediaFormat != null) {
            validateMediaLimitsBeforeUpload(user, isPro, request.sizeBytes(), request.durationSeconds());
            defaultContentType = mediaFormat.contentType();
        } else {
            validateDocumentLimitsBeforeUpload(user, isPro, request.sizeBytes());
            defaultContentType = docFormat.renderContentType();
        }

        Instant now = Instant.now(clock);
        String fingerprint = normalizeClientFingerprint(request.clientFingerprint());

        if (fingerprint != null) {
            UploadSessionEntity existing = uploadSessionRepository
                    .findResumableSession(userId, fingerprint, request.sizeBytes(), now)
                    .orElse(null);
            if (existing != null) {
                return buildSessionState(existing, true);
            }
        }

        int partSize = libraryProperties.multipartChunkBytes();
        int totalParts = (int) Math.max(1L, (request.sizeBytes() + partSize - 1) / partSize);
        UUID sessionId = UUID.randomUUID();
        String s3Key = "users/" + userId + "/uploads/" + sessionId + "/" + safeFilename;

        CreateMultipartUploadResponse createRes = s3Client.createMultipartUpload(
                CreateMultipartUploadRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(s3Key)
                        .contentType(request.contentType() != null && !request.contentType().isBlank()
                                ? request.contentType()
                                : defaultContentType)
                        .build()
        );

        UploadSessionEntity session = new UploadSessionEntity();
        session.setId(sessionId);
        session.setUserId(userId);
        session.setFilename(safeFilename);
        session.setSizeBytes(request.sizeBytes());
        session.setPartSizeBytes(partSize);
        session.setTotalParts(totalParts);
        session.setS3Key(s3Key);
        session.setS3UploadId(createRes.uploadId());
        session.setClientFingerprint(fingerprint);
        session.setStatus("initiated");
        session.setExpiresAt(now.plus(SESSION_RETENTION));
        session.setCreatedAt(now);
        session.setUpdatedAt(now);
        uploadSessionRepository.save(session);

        return buildSessionState(session, false);
    }

    @Transactional(readOnly = true)
    public UploadDtos.InitiateUploadResponse inspectUploadSession(UUID userId, UUID uploadId) {
        UploadSessionEntity session = uploadSessionRepository.findByIdAndUserId(uploadId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "upload-not-found",
                        "Caricamento non trovato",
                        "La sessione di caricamento indicata non esiste."
                ));
        if (!"initiated".equals(session.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "upload-already-closed",
                    "Caricamento già chiuso",
                    "Questa sessione di caricamento è già stata completata o annullata."
            );
        }
        return buildSessionState(session, true);
    }

    @Transactional
    public LibraryDtos.DocumentResponse completeUpload(
            UUID userId,
            UUID uploadId,
            UploadDtos.CompleteUploadRequest request
    ) {
        UploadSessionEntity session = uploadSessionRepository.findByIdAndUserId(uploadId, userId)
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "upload-not-found",
                        "Caricamento non trovato",
                        "La sessione di caricamento indicata non esiste."
                ));

        if (!"initiated".equals(session.getStatus())) {
            throw new ApiProblemException(
                    HttpStatus.CONFLICT,
                    "upload-already-closed",
                    "Caricamento già completato",
                    "Questo caricamento è già stato completato."
            );
        }

        List<CompletedPart> completedParts = request.parts().stream()
                .sorted(Comparator.comparingInt(UploadDtos.CompletedPartInfo::partNumber))
                .map(p -> CompletedPart.builder()
                        .partNumber(p.partNumber())
                        .eTag(normalizeEtag(p.etag()))
                        .build())
                .toList();

        s3Client.completeMultipartUpload(CompleteMultipartUploadRequest.builder()
                .bucket(storageProperties.bucket())
                .key(session.getS3Key())
                .uploadId(session.getS3UploadId())
                .multipartUpload(CompletedMultipartUpload.builder().parts(completedParts).build())
                .build());

        HeadObjectResponse head = s3Client.headObject(HeadObjectRequest.builder()
                .bucket(storageProperties.bucket())
                .key(session.getS3Key())
                .build());

        long actualBytes = head.contentLength() != null ? head.contentLength() : session.getSizeBytes();
        UserEntity user = userRepository.findById(userId).orElseThrow();
        boolean isPro = "pro".equalsIgnoreCase(user.getPlan());

        SupportedMediaFormat mediaFormat = SupportedMediaFormat.fromExtension(session.getFilename()).orElse(null);
        if (mediaFormat != null) {
            validateMediaLimitsBeforeUpload(user, isPro, actualBytes, null);
        } else {
            validateDocumentLimitsBeforeUpload(user, isPro, actualBytes);
        }

        Instant now = Instant.now(clock);
        session.setStatus("completed");
        session.setUpdatedAt(now);
        uploadSessionRepository.save(session);

        DocumentEntity doc = new DocumentEntity();
        doc.setId(UUID.randomUUID());
        doc.setUserId(userId);
        doc.setTitle(stripExtension(session.getFilename()));
        doc.setOriginalKey(session.getS3Key());
        doc.setSizeBytes(actualBytes);
        doc.setStatus("uploaded");
        doc.setCreatedAt(now);
        doc.setUpdatedAt(now);

        String jobType;
        if (mediaFormat != null) {
            user.setVideoUsedBytes(user.getVideoUsedBytes() + actualBytes);
            doc.setOriginalFormat(mediaFormat.code());
            doc.setRenderKind("media");
            doc.setMediaSource("upload");
            jobType = MediaPipelineService.JOB_TYPE_PROCESS_MEDIA;
        } else {
            SupportedFormat initialFormat = SupportedFormat.fromExtension(session.getFilename())
                    .orElse(SupportedFormat.TXT);
            user.setStorageUsedBytes(user.getStorageUsedBytes() + actualBytes);
            doc.setOriginalFormat(initialFormat.code());
            doc.setRenderKind(initialFormat.renderKind());
            jobType = DocumentJobWorker.JOB_TYPE_PROCESS_DOCUMENT;
        }

        userRepository.saveAndFlush(user);
        documentRepository.saveAndFlush(doc);

        if (mediaFormat != null
                && request.subtitleContent() != null
                && !request.subtitleContent().isBlank()) {
            List<TranscriptParser.ParsedSegment> subs =
                    TranscriptParser.parse(request.subtitleFilename(), request.subtitleContent(), null);
            mediaTranscriptService.saveParsedSegments(doc, subs, "subtitle_file");
        }

        JobEntity job = new JobEntity();
        job.setId(UUID.randomUUID());
        job.setUserId(userId);
        job.setType(jobType);
        job.setDocumentId(doc.getId());
        job.setStatus("queued");
        job.setAttempts(0);
        job.setMaxAttempts(3);
        job.setRunAfter(now);
        job.setCreatedAt(now);
        job.setUpdatedAt(now);
        jobRepository.save(job);

        DocumentEntity saved = documentRepository.findById(doc.getId()).orElse(doc);
        return LibraryDtos.DocumentResponse.fromEntity(saved, List.of());
    }

    private void validateDocumentLimitsBeforeUpload(UserEntity user, boolean isPro, long sizeBytes) {
        if (sizeBytes > libraryProperties.maxDocumentBytes()) {
            long maxMb = libraryProperties.maxDocumentBytes() / (1024 * 1024);
            throw new ApiProblemException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "file-too-large",
                    "File troppo grande",
                    "Il file supera il limite massimo di " + maxMb + " MB per documento."
            );
        }
        long quota = isPro ? PRO_DOCS_QUOTA_BYTES : FREE_DOCS_QUOTA_BYTES;
        if (user.getStorageUsedBytes() + sizeBytes > quota) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "storage-quota-exceeded",
                    "Spazio documenti esaurito",
                    "Non hai spazio sufficiente nella quota documenti per caricare questo file."
            );
        }
    }

    private void validateMediaLimitsBeforeUpload(
            UserEntity user,
            boolean isPro,
            long sizeBytes,
            Integer durationSeconds
    ) {
        if (sizeBytes > libraryProperties.maxMediaBytes()) {
            long maxGb = Math.max(1L, libraryProperties.maxMediaBytes() / (1024 * 1024 * 1024));
            throw new ApiProblemException(
                    HttpStatus.PAYLOAD_TOO_LARGE,
                    "file-too-large",
                    "File video/audio troppo grande",
                    "Il file supera il limite massimo di " + maxGb + " GB per video e audio (F-72)."
            );
        }
        if (durationSeconds != null && durationSeconds > libraryProperties.maxMediaDurationSeconds()) {
            long maxHours = Math.max(1L, libraryProperties.maxMediaDurationSeconds() / 3600);
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "media-too-long",
                    "Durata massima superata",
                    "Il file supera il limite massimo di " + maxHours + " ore per video e audio (F-72)."
            );
        }
        long videoQuota = isPro ? PRO_VIDEO_QUOTA_BYTES : FREE_VIDEO_QUOTA_BYTES;
        if (user.getVideoUsedBytes() + sizeBytes > videoQuota) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "video-quota-exceeded",
                    "Spazio video e audio esaurito",
                    "Non hai spazio sufficiente nella quota video e audio (5 GB nel piano Free, 30 GB nel Pro)."
            );
        }
    }

    private UploadDtos.InitiateUploadResponse buildSessionState(UploadSessionEntity session, boolean checkExistingParts) {
        List<UploadDtos.CompletedPartInfo> alreadyUploaded = new ArrayList<>();
        Set<Integer> completedNumbers = new HashSet<>();

        if (checkExistingParts) {
            try {
                ListPartsResponse listParts = s3Client.listParts(ListPartsRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(session.getS3Key())
                        .uploadId(session.getS3UploadId())
                        .build());
                if (listParts.hasParts()) {
                    for (Part part : listParts.parts()) {
                        completedNumbers.add(part.partNumber());
                        alreadyUploaded.add(new UploadDtos.CompletedPartInfo(part.partNumber(), part.eTag()));
                    }
                }
            } catch (Exception ignored) {
                // Se l'upload multipart non ha ancora parti caricate
            }
        }

        List<UploadDtos.PresignedPartUrl> remaining = new ArrayList<>();
        for (int partNum = 1; partNum <= session.getTotalParts(); partNum++) {
            if (completedNumbers.contains(partNum)) {
                continue;
            }
            UploadPartRequest partReq = UploadPartRequest.builder()
                    .bucket(storageProperties.bucket())
                    .key(session.getS3Key())
                    .uploadId(session.getS3UploadId())
                    .partNumber(partNum)
                    .build();

            String presignedUrl = s3Presigner.presignUploadPart(UploadPartPresignRequest.builder()
                            .signatureDuration(libraryProperties.uploadUrlTtl())
                            .uploadPartRequest(partReq)
                            .build())
                    .url()
                    .toString();
            remaining.add(new UploadDtos.PresignedPartUrl(partNum, presignedUrl));
        }

        return new UploadDtos.InitiateUploadResponse(
                session.getId(),
                session.getPartSizeBytes(),
                session.getTotalParts(),
                checkExistingParts && !alreadyUploaded.isEmpty(),
                alreadyUploaded,
                remaining,
                session.getExpiresAt()
        );
    }

    private static String normalizeClientFingerprint(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.length() <= 128) {
            return trimmed;
        }
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(trimmed.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return "sha256:" + java.util.HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException e) {
            return trimmed.substring(0, 128);
        }
    }

    private static String sanitizeFilename(String filename) {
        String base = filename.replace('\\', '/');
        int slash = base.lastIndexOf('/');
        if (slash >= 0) {
            base = base.substring(slash + 1);
        }
        String cleaned = base.replaceAll("[^A-Za-z0-9._\\- ()\\[\\]àèéìòùÀÈÉÌÒÙ]", "_").trim();
        if (cleaned.isEmpty()) {
            return "documento.txt";
        }
        if (cleaned.length() <= 200) {
            return cleaned;
        }
        int dot = cleaned.lastIndexOf('.');
        String ext = (dot > 0 && cleaned.length() - dot <= 16) ? cleaned.substring(dot) : "";
        return cleaned.substring(0, Math.max(1, 200 - ext.length())) + ext;
    }

    private static String stripExtension(String filename) {
        int dot = filename.lastIndexOf('.');
        String stem = dot > 0 ? filename.substring(0, dot) : filename;
        return stem.replace('_', ' ').trim();
    }

    private static String normalizeEtag(String etag) {
        String trimmed = etag.trim();
        if (!trimmed.startsWith("\"")) {
            trimmed = "\"" + trimmed + "\"";
        }
        return trimmed;
    }
}
