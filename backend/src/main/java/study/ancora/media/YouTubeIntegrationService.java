package study.ancora.media;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.io.InputStream;
import java.io.Serial;
import java.io.Serializable;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.util.UriComponentsBuilder;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.Delete;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.ObjectIdentifier;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import study.ancora.account.AccountService;
import study.ancora.account.GoogleOAuthProperties;
import study.ancora.account.OAuthAccountEntity;
import study.ancora.account.OAuthAccountRepository;
import study.ancora.account.TokenHasher;
import study.ancora.account.UserEntity;
import study.ancora.account.UserRepository;
import study.ancora.billing.BillingEntitlementService;
import study.ancora.common.crypto.EncryptionService;
import study.ancora.common.error.ApiProblemException;
import study.ancora.common.logging.LogSanitizer;
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.LibraryDtos;
import study.ancora.library.LibraryProperties;
import study.ancora.library.pipeline.CoverWebpGenerator;
import study.ancora.projects.ProjectDtos;
import study.ancora.projects.ProjectService;
import study.ancora.storage.StorageProperties;

/**
 * Consenso OAuth incrementale per il canale YouTube e revoca completa del token presso Google (F-71, NF-14),
 * importazione link YouTube con sottotitoli ufficiali dei video propri e capitoli (F-70, F-71, F-79),
 * e importazione diretta di file video/audio da URL verificando i limiti prima del download (F-72).
 */
@Service
public class YouTubeIntegrationService {

    public static final String SESSION_YOUTUBE_FLOW = "ANCORA_YOUTUBE_OAUTH_FLOW";
    private static final String YOUTUBE_SCOPES =
            "openid email profile https://www.googleapis.com/auth/youtube.force-ssl";
    private static final int MAX_PROJECT_SOURCES = 200;
    private static final int PLAYLIST_CACHE_MAX_ENTRIES = 200;
    private static final Duration PLAYLIST_CACHE_TTL = Duration.ofMinutes(5);
    private static final int MAX_CAPTION_CANDIDATES = 2;
    private static final int MAX_CAPTION_DOWNLOAD_ATTEMPTS = 3;
    private static final int MAX_CAPTION_BODY_BYTES = 2_000_000;
    private static final Set<String> VALID_PROJECT_COLORS = Set.of("ink", "amber", "green", "blue", "pink");
    private static final Logger log = LoggerFactory.getLogger(YouTubeIntegrationService.class);

    private final BillingEntitlementService entitlementService;
    private final GoogleOAuthProperties googleProperties;
    private final MediaProperties mediaProperties;
    private final LibraryProperties libraryProperties;
    private final StorageProperties storageProperties;
    private final AccountService accountService;
    private final UserRepository userRepository;
    private final OAuthAccountRepository oauthRepository;
    private final DocumentRepository documentRepository;
    private final MediaTranscriptService transcriptService;
    private final MediaChapterService chapterService;
    private final ProjectService projectService;
    private final CoverWebpGenerator coverGenerator;
    private final TokenHasher tokenHasher;
    private final EncryptionService encryptionService;
    private final S3Client s3Client;
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;
    private final ObjectMapper objectMapper;
    private final RestClient restClient;
    private final HttpClient httpClient;
    private final Clock clock;
    private final Map<String, CachedPlaylistSnapshot> playlistCache = new ConcurrentHashMap<>();

    public YouTubeIntegrationService(
            BillingEntitlementService entitlementService,
            GoogleOAuthProperties googleProperties,
            MediaProperties mediaProperties,
            LibraryProperties libraryProperties,
            StorageProperties storageProperties,
            AccountService accountService,
            UserRepository userRepository,
            OAuthAccountRepository oauthRepository,
            DocumentRepository documentRepository,
            MediaTranscriptService transcriptService,
            MediaChapterService chapterService,
            ProjectService projectService,
            CoverWebpGenerator coverGenerator,
            TokenHasher tokenHasher,
            EncryptionService encryptionService,
            S3Client s3Client,
            JdbcTemplate jdbcTemplate,
            PlatformTransactionManager transactionManager,
            ObjectMapper objectMapper,
            RestClient.Builder restClientBuilder,
            Clock clock
    ) {
        this.entitlementService = entitlementService;
        this.googleProperties = googleProperties;
        this.mediaProperties = mediaProperties;
        this.libraryProperties = libraryProperties;
        this.storageProperties = storageProperties;
        this.accountService = accountService;
        this.userRepository = userRepository;
        this.oauthRepository = oauthRepository;
        this.documentRepository = documentRepository;
        this.transcriptService = transcriptService;
        this.chapterService = chapterService;
        this.projectService = projectService;
        this.coverGenerator = coverGenerator;
        this.tokenHasher = tokenHasher;
        this.encryptionService = encryptionService;
        this.s3Client = s3Client;
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.objectMapper = objectMapper;
        HttpClient restHttpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(restHttpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(10));
        this.restClient = restClientBuilder.clone().requestFactory(requestFactory).build();
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(12))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        this.clock = clock;
    }

    void clearPlaylistCache() {
        playlistCache.clear();
    }

    @Transactional(readOnly = true)
    public MediaDtos.YouTubeStatusResponse getStatus(UUID userId) {
        OAuthAccountEntity oauth = oauthRepository.findBestYouTubeGoogleAccount(userId).orElse(null);
        boolean connected = isYouTubeOAuthConnected(oauth);
        String channelId = connected ? normalizeStoredChannelId(oauth.getYoutubeChannelId()) : null;
        return new MediaDtos.YouTubeStatusResponse(
                connected,
                channelId,
                connected ? oauth.getYoutubeChannelTitle() : null
        );
    }

    public MediaDtos.YouTubeConnectResponse startConnectFlow(UUID userId, HttpSession session) {
        if (!googleProperties.isConfigured()) {
            throw new ApiProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "google-oauth-not-configured",
                    "Collegamento YouTube non configurato",
                    "Le credenziali Google OAuth non sono configurate su questa istanza."
            );
        }

        String state = tokenHasher.generateRawToken();
        String codeVerifier = tokenHasher.generateRawToken();
        String challenge = computeS256(codeVerifier);

        session.setAttribute(
                SESSION_YOUTUBE_FLOW,
                new YouTubeFlowState(userId, state, codeVerifier, Instant.now(clock).plus(Duration.ofMinutes(15)))
        );

        String authUrl = UriComponentsBuilder.fromUriString(googleProperties.authUrl())
                .queryParam("client_id", googleProperties.clientId())
                .queryParam("redirect_uri", mediaProperties.youtubeRedirectUri())
                .queryParam("response_type", "code")
                .queryParam("scope", YOUTUBE_SCOPES)
                .queryParam("access_type", "offline")
                .queryParam("prompt", "consent")
                .queryParam("include_granted_scopes", "true")
                .queryParam("state", state)
                .queryParam("code_challenge", challenge)
                .queryParam("code_challenge_method", "S256")
                .build()
                .encode()
                .toUriString();

        return new MediaDtos.YouTubeConnectResponse(authUrl);
    }

    @Transactional
    public void completeConnectCallback(UUID sessionUserId, HttpSession session, String code, String state) {
        Instant now = Instant.now(clock);
        Object raw = session != null ? session.getAttribute(SESSION_YOUTUBE_FLOW) : null;
        if (session != null) {
            session.removeAttribute(SESSION_YOUTUBE_FLOW);
        }

        if (!(raw instanceof YouTubeFlowState flow)
                || !flow.userId().equals(sessionUserId)
                || state == null
                || !flow.state().equals(state)
                || flow.expiresAt().isBefore(now)
                || code == null
                || code.isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-youtube-oauth-state",
                    "Sessione YouTube scaduta o non valida",
                    "Ripeti il collegamento del canale YouTube da Profilo."
            );
        }

        TokenExchangeResponse tokens = exchangeAuthCode(code, flow.codeVerifier());
        String refreshToken = tokens.refreshToken();
        if (refreshToken == null || refreshToken.isBlank()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-refresh-token-missing",
                    "Permesso YouTube incompleto",
                    "Google non ha restituito il token di accesso permanente. Riprova confermando il permesso."
            );
        }

        ChannelInfo channel = fetchOwnYouTubeChannel(tokens.accessToken());
        UserEntity user = userRepository.findById(sessionUserId).orElseThrow();
        EncryptionService.EncryptedPayload encrypted = encryptionService.encrypt(refreshToken);

        // Consolida su una sola riga Google preferendo quella OIDC reale (non "yt-*") ed eliminando duplicati yt-* (F-06, NF-14)
        List<OAuthAccountEntity> existingRows =
                oauthRepository.findAllByUserIdAndProviderOrderByUpdatedAtDesc(sessionUserId, "google");
        OAuthAccountEntity oauth = existingRows.stream()
                .filter(row -> row.getSubject() != null && !row.getSubject().startsWith("yt-"))
                .findFirst()
                .orElseGet(() -> existingRows.isEmpty() ? null : existingRows.getFirst());
        if (oauth == null) {
            oauth = new OAuthAccountEntity();
            oauth.setId(UUID.randomUUID());
            oauth.setUserId(sessionUserId);
            oauth.setProvider("google");
            oauth.setSubject("yt-" + sessionUserId);
            oauth.setEmail(user.getEmail());
            oauth.setCreatedAt(now);
        }

        oauth.setScopes(YOUTUBE_SCOPES);
        oauth.setRefreshTokenCiphertext(encrypted.ciphertext());
        oauth.setNonce(encrypted.nonce());
        oauth.setYoutubeChannelId(channel.channelId());
        oauth.setYoutubeChannelTitle(channel.channelTitle());
        oauth.setUpdatedAt(now);
        oauthRepository.save(oauth);

        for (OAuthAccountEntity extra : existingRows) {
            if (!extra.getId().equals(oauth.getId())
                    && extra.getSubject() != null
                    && extra.getSubject().startsWith("yt-")) {
                oauthRepository.delete(extra);
            }
        }
        log.info("Connected YouTube channel via incremental OAuth userId={}", sessionUserId);
    }

    @Transactional
    public void disconnectYouTube(UUID userId) {
        List<OAuthAccountEntity> rows =
                oauthRepository.findAllByUserIdAndProviderOrderByUpdatedAtDesc(userId, "google");
        if (rows.isEmpty()) {
            return;
        }
        Instant now = Instant.now(clock);
        for (OAuthAccountEntity oauth : rows) {
            if (oauth.getRefreshTokenCiphertext() != null && oauth.getNonce() != null) {
                String plainRefresh = encryptionService.decrypt(oauth.getRefreshTokenCiphertext(), oauth.getNonce());
                revokeTokenAtGoogle(plainRefresh);
            }

            oauth.setRefreshTokenCiphertext(null);
            oauth.setNonce(null);
            oauth.setYoutubeChannelId(null);
            oauth.setYoutubeChannelTitle(null);
            oauth.setScopes("openid email profile");
            oauth.setUpdatedAt(now);

            if (oauth.getSubject() != null && oauth.getSubject().startsWith("yt-")) {
                oauthRepository.delete(oauth);
            } else {
                oauthRepository.save(oauth);
            }
        }
        log.info("Disconnected YouTube channel and revoked OAuth token userId={}", userId);
    }

    public LibraryDtos.DocumentResponse addYouTubeVideo(UUID userId, MediaDtos.AddYouTubeRequest request) {
        accountService.requireVerifiedEmail(userId);
        String videoId = TranscriptParser.extractYouTubeVideoId(request.url())
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-youtube-url",
                        "Link YouTube non valido",
                        "Incolla un indirizzo YouTube valido (es. https://www.youtube.com/watch?v=...)."
                ));

        OAuthAccountEntity oauth = oauthRepository.findBestYouTubeGoogleAccount(userId).orElse(null);
        Instant deadline = Instant.now(clock).plusSeconds(25);
        TokenRefreshResult tokenResult = refreshYouTubeAccessTokenDetailed(oauth, deadline);
        String userAccessToken = tokenResult.status() == TokenRefreshStatus.OK ? tokenResult.accessToken() : null;
        String resolvedChannelId = (oauth != null && userAccessToken != null)
                ? ensureResolvedChannelId(oauth, userAccessToken)
                : normalizeStoredChannelId(oauth != null ? oauth.getYoutubeChannelId() : null);

        YouTubeVideoMetadata meta = fetchYouTubeMetadata(videoId, userAccessToken, request.title());

        // Tutto l'I/O S3 e YouTube (caption OAuth) avviene FUORI dalla transazione DB (CLAUDE.md, ADR 0011)
        UUID docId = UUID.randomUUID();
        String coverKey = "users/" + userId + "/documents/" + docId + "/cover.webp";
        byte[] coverWebp = coverGenerator.toWebpCover(null, meta.title(), meta.channelTitle(), "youtube");
        s3Client.putObject(
                PutObjectRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(coverKey)
                        .contentType("image/webp")
                        .build(),
                RequestBody.fromBytes(coverWebp)
        );

        boolean committed = false;
        try {
            List<TranscriptParser.ParsedSegment> ownCaptionSegments = List.of();
            if (userAccessToken != null
                    && resolvedChannelId != null
                    && resolvedChannelId.equals(meta.channelId())) {
                CaptionFetchResult capRes = fetchOwnVideoCaptions(
                        videoId,
                        userAccessToken,
                        meta.defaultLanguage(),
                        meta.durationMs(),
                        deadline
                );
                if (capRes.status() == CaptionFetchStatus.SUCCESS) {
                    ownCaptionSegments = capRes.segments();
                }
            }

            final List<TranscriptParser.ParsedSegment> finalCaptions = ownCaptionSegments;
            LibraryDtos.DocumentResponse response = transactionTemplate.execute(status -> {
                Instant now = Instant.now(clock);
                DocumentEntity doc = new DocumentEntity();
                doc.setId(docId);
                doc.setUserId(userId);
                doc.setTitle(truncate(meta.title(), 500));
                doc.setAuthor(meta.channelTitle() != null ? truncate(meta.channelTitle(), 300) : "YouTube");
                doc.setOriginalFormat("youtube");
                doc.setRenderKind("media");
                doc.setMediaSource("youtube");
                doc.setYoutubeVideoId(videoId);
                doc.setSourceUrl("https://www.youtube.com/watch?v=" + videoId);
                doc.setCoverKey(coverKey);
                doc.setDurationMs(meta.durationMs());
                doc.setSizeBytes(0L);
                doc.setStatus("ready");
                doc.setTranscriptStatus("none");
                doc.setCreatedAt(now);
                doc.setUpdatedAt(now);
                documentRepository.saveAndFlush(doc);

                List<TranscriptParser.ParsedChapter> chapters =
                        TranscriptParser.parseDescriptionChapters(meta.description());
                if (!chapters.isEmpty()) {
                    chapterService.saveYouTubeChapters(userId, docId, chapters, meta.durationMs());
                }
                if (!finalCaptions.isEmpty()) {
                    transcriptService.saveParsedSegments(doc, finalCaptions, "youtube_oauth");
                }

                DocumentEntity saved = documentRepository.findById(docId).orElse(doc);
                return LibraryDtos.DocumentResponse.fromEntity(saved, List.of());
            });
            committed = true;
            return response;
        } finally {
            if (!committed) {
                deleteCoverKeysBestEffort(Set.of(coverKey));
            }
        }
    }

    /**
     * Scarica o ritenta on-demand i sottotitoli ufficiali YouTube (captions.list + captions.download)
     * per un singolo video YouTube appartenente al canale OAuth collegato dall'utente (F-71, F-79, NF-03, NF-14, ADR 0011).
     * Tutto l'I/O di rete avviene fuori dalla transazione DB; la scrittura usa lock FOR UPDATE con hidden_at IS NULL.
     */
    public MediaDtos.TranscriptWindowResponse syncYouTubeVideoCaptions(UUID userId, UUID documentId) {
        accountService.requireVerifiedEmail(userId);
        DocumentEntity initialDoc = transcriptService.requireOwnedMediaDocument(userId, documentId);
        if (!"youtube".equalsIgnoreCase(initialDoc.getMediaSource())
                || !TranscriptParser.isValidYouTubeVideoId(initialDoc.getYoutubeVideoId())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "not-a-youtube-video",
                    "Contenuto non YouTube",
                    "Il download dei sottotitoli ufficiali è disponibile solo per i video YouTube."
            );
        }

        OAuthAccountEntity oauth = oauthRepository.findBestYouTubeGoogleAccount(userId).orElse(null);
        if (!isYouTubeOAuthConnected(oauth)) {
            throw new ApiProblemException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "youtube-not-connected",
                    "Canale YouTube non collegato",
                    "Collega il tuo canale YouTube in Profilo per scaricare i sottotitoli ufficiali dei tuoi video."
            );
        }

        Instant deadline = Instant.now(clock).plusSeconds(22);
        TokenRefreshResult tokenResult = refreshYouTubeAccessTokenDetailed(oauth, deadline);
        if (tokenResult.status() == TokenRefreshStatus.TOKEN_EXPIRED) {
            throw youtubeReconnectRequired();
        }
        if (tokenResult.status() == TokenRefreshStatus.TIMEOUT) {
            throw youtubeUpstreamTimeout();
        }
        if (tokenResult.status() != TokenRefreshStatus.OK || tokenResult.accessToken() == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-upstream-error",
                    "Errore autenticazione YouTube",
                    "Impossibile rinnovare l'accesso al tuo canale YouTube in questo momento. Riprova tra poco."
            );
        }

        String accessToken = tokenResult.accessToken();
        String resolvedChannelId = ensureResolvedChannelId(oauth, accessToken);
        String channelTitle = oauth.getYoutubeChannelTitle();
        String videoId = initialDoc.getYoutubeVideoId().trim();

        // Usa sempre il Bearer OAuth (mai la sola YOUTUBE_API_KEY) così vede anche video privati/non in lista del canale
        YouTubeVideoMetadata meta = fetchYouTubeVideoMetadataWithOAuth(videoId, accessToken, deadline);
        if (meta.channelId() != null
                && resolvedChannelId != null
                && !resolvedChannelId.equals(meta.channelId())) {
            throw youtubeVideoNotOwned(channelTitle);
        }

        Long effectiveDurationMs = initialDoc.getDurationMs() != null ? initialDoc.getDurationMs() : meta.durationMs();
        CaptionFetchResult capRes = fetchOwnVideoCaptions(
                videoId,
                accessToken,
                meta.defaultLanguage(),
                effectiveDurationMs,
                deadline
        );

        switch (capRes.status()) {
            case SUCCESS -> {
                // prosegue al salvataggio in transazione
            }
            case TOKEN_EXPIRED -> throw youtubeReconnectRequired();
            case NOT_OWNED -> throw youtubeVideoNotOwned(channelTitle);
            case QUOTA_EXCEEDED -> throw youtubeQuotaExceeded();
            case NO_CAPTIONS -> throw new ApiProblemException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "youtube-captions-not-found",
                    "Nessun sottotitolo disponibile su YouTube",
                    "YouTube non espone sottotitoli pronti per questo video. Se lo hai caricato da poco attendi l'elaborazione automatica, oppure carica un file .srt/.vtt o incolla la trascrizione."
            );
            case TIMEOUT -> throw youtubeUpstreamTimeout();
            case UPSTREAM_ERROR -> throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-upstream-error",
                    "Errore comunicazione con YouTube",
                    "YouTube ha risposto con un errore temporaneo durante il download dei sottotitoli. Riprova tra poco."
            );
        }

        final List<TranscriptParser.ParsedSegment> parsedSegments = capRes.segments();
        final List<TranscriptParser.ParsedChapter> parsedChapters =
                TranscriptParser.parseDescriptionChapters(meta.description());

        return transactionTemplate.execute(status -> {
            List<UUID> locked = jdbcTemplate.queryForList(
                    "SELECT id FROM documents WHERE id = ? AND user_id = ? AND hidden_at IS NULL FOR UPDATE",
                    UUID.class,
                    documentId,
                    userId
            );
            if (locked.isEmpty()) {
                throw new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "document-not-found",
                        "Contenuto non trovato",
                        "Il contenuto richiesto non esiste nella tua libreria."
                );
            }
            DocumentEntity doc = documentRepository.findByIdAndUserId(documentId, userId)
                    .orElseThrow(() -> new ApiProblemException(
                            HttpStatus.NOT_FOUND,
                            "document-not-found",
                            "Contenuto non trovato",
                            "Il contenuto richiesto non esiste nella tua libreria."
                    ));
            if (doc.getDurationMs() == null && meta.durationMs() != null) {
                doc.setDurationMs(meta.durationMs());
            }
            transcriptService.saveParsedSegments(doc, parsedSegments, "youtube_oauth");

            // F-79: salva capitoli da descrizione YouTube solo se non esistono già capitoli (preserva capitoli AI/manuali)
            if (!parsedChapters.isEmpty()) {
                Integer existingChapters = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM media_chapters WHERE document_id = ? AND user_id = ?",
                        Integer.class,
                        documentId,
                        userId
                );
                if (existingChapters == null || existingChapters == 0) {
                    chapterService.saveYouTubeChapters(userId, documentId, parsedChapters, doc.getDurationMs());
                }
            }

            log.info("Synced YouTube captions on-demand userId={} documentId={} videoId={} segments={}",
                    userId, documentId, videoId, parsedSegments.size());
            return transcriptService.getTranscriptWindow(userId, documentId, 0L, null, null);
        });
    }

    /**
     * Anteprima senza scritture su DB o S3 di una playlist YouTube pubblica o non in lista (F-180, F-184).
     */
    public MediaDtos.YouTubePlaylistPreviewResponse previewYouTubePlaylist(
            UUID userId,
            MediaDtos.PreviewYouTubePlaylistRequest request
    ) {
        accountService.requireVerifiedEmail(userId);
        String playlistId = requireSupportedPlaylistId(request.url());

        OAuthAccountEntity oauth = oauthRepository.findBestYouTubeGoogleAccount(userId).orElse(null);
        String userAccessToken = hasYouTubeApiKey() ? null : refreshYouTubeAccessTokenIfConnected(oauth);
        Instant deadline = Instant.now(clock).plusSeconds(25);
        PlaylistSnapshot snapshot = fetchPlaylistSnapshot(playlistId, userAccessToken, deadline);

        List<String> availableIds = snapshot.orderedVideos().stream().map(PlaylistVideoInfo::videoId).toList();
        ExistingVideoLookup existingLookup = loadExistingUserYouTubeVideos(userId, availableIds);

        List<MediaDtos.PlaylistPreviewItemDto> items = new ArrayList<>();
        int alreadyInLibraryCount = 0;
        int skippedCount = snapshot.skippedUnavailableCount();
        long sumDurationMs = 0L;
        boolean anyDuration = false;
        int displayPos = 1;

        for (PlaylistVideoInfo video : snapshot.orderedVideos()) {
            if (existingLookup.hiddenVideoIds().contains(video.videoId())) {
                skippedCount++;
                continue;
            }
            UUID existingDocId = existingLookup.activeDocIdByVideoId().get(video.videoId());
            boolean already = existingDocId != null;
            if (already) {
                alreadyInLibraryCount++;
            }
            if (video.durationMs() != null && video.durationMs() > 0L) {
                sumDurationMs += video.durationMs();
                anyDuration = true;
            }
            items.add(new MediaDtos.PlaylistPreviewItemDto(
                    displayPos++,
                    video.videoId(),
                    video.title(),
                    video.channelTitle(),
                    video.durationMs(),
                    already,
                    existingDocId
            ));
        }

        if (items.isEmpty()) {
            throw playlistNoAvailableVideos();
        }

        return new MediaDtos.YouTubePlaylistPreviewResponse(
                snapshot.playlistId(),
                snapshot.title(),
                snapshot.description(),
                snapshot.channelTitle(),
                snapshot.privacyStatus(),
                snapshot.totalReportedItems(),
                items.size(),
                alreadyInLibraryCount,
                skippedCount,
                snapshot.truncated(),
                mediaProperties.youtubePlaylistMaxImportItems(),
                mediaProperties.youtubePlaylistConfirmThreshold(),
                anyDuration ? sumDurationMs : null,
                items
        );
    }

    /**
     * Importazione selettiva (1..100 episodi) di una playlist YouTube pubblica o non in lista in un Progetto
     * nuovo/esistente o nella sola Libreria con deduplicazione concorrente e pulizia S3 garantita (F-181, F-182, F-184).
     */
    public MediaDtos.YouTubePlaylistImportResponse importYouTubePlaylist(
            UUID userId,
            MediaDtos.ImportYouTubePlaylistRequest request
    ) {
        accountService.requireVerifiedEmail(userId);
        String playlistId = requireSupportedPlaylistId(request.url());

        List<String> selectedIds = deduplicateAndValidateVideoIds(request.selectedVideoIds());
        int maxImport = mediaProperties.youtubePlaylistMaxImportItems();
        if (selectedIds.isEmpty() || selectedIds.size() > maxImport) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "playlist-selection-out-of-bounds",
                    "Selezione playlist non valida",
                    "Puoi importare tra 1 e " + maxImport + " video per singola richiesta."
            );
        }

        int confirmThreshold = mediaProperties.youtubePlaylistConfirmThreshold();
        if (selectedIds.size() > confirmThreshold && !Boolean.TRUE.equals(request.confirmLargeImport())) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "playlist-confirmation-required",
                    "Conferma richiesta per importazione numerosa",
                    "Stai importando più di " + confirmThreshold + " video: conferma esplicitamente prima di procedere."
            );
        }

        UUID targetProjectId = request.targetProjectId();
        boolean createNewProject = targetProjectId == null && (request.createProject() == null || request.createProject());
        boolean groupInProject = (targetProjectId != null || createNewProject)
                && (request.groupInProject() == null || request.groupInProject());

        String normalizedProjectColor = normalizeProjectColor(request.projectColor());
        Set<UUID> preExistingTargetProjectDocIds = Set.of();
        if (targetProjectId != null) {
            ProjectDtos.ProjectResponse existingProj = projectService.getProject(userId, targetProjectId);
            Set<UUID> existingIds = new LinkedHashSet<>();
            for (ProjectDtos.ProjectSourceDto s : existingProj.sources()) {
                existingIds.add(s.documentId());
            }
            preExistingTargetProjectDocIds = existingIds;
            if (preExistingTargetProjectDocIds.size() > MAX_PROJECT_SOURCES) {
                throw projectSourcesLimitExceeded();
            }
        }

        OAuthAccountEntity oauth = oauthRepository.findBestYouTubeGoogleAccount(userId).orElse(null);
        String apiAccessToken = hasYouTubeApiKey() ? null : refreshYouTubeAccessTokenIfConnected(oauth);
        Instant deadline = Instant.now(clock).plusSeconds(45);
        PlaylistSnapshot snapshot = fetchPlaylistSnapshot(playlistId, apiAccessToken, deadline);

        Map<String, PlaylistVideoInfo> availableById = new LinkedHashMap<>();
        for (PlaylistVideoInfo v : snapshot.orderedVideos()) {
            availableById.put(v.videoId(), v);
        }

        List<PlaylistVideoInfo> orderedCandidates = new ArrayList<>();
        int skippedCount = 0;
        for (String vid : selectedIds) {
            if (!snapshot.allScannedVideoIds().contains(vid)) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "video-not-in-playlist",
                        "Video non appartenente alla playlist",
                        "Uno o più video selezionati non appartengono a questa playlist."
                );
            }
            PlaylistVideoInfo resolved = availableById.get(vid);
            if (resolved == null) {
                skippedCount++;
                continue;
            }
            orderedCandidates.add(resolved);
        }

        List<String> candidateVideoIds = orderedCandidates.stream().map(PlaylistVideoInfo::videoId).toList();
        ExistingVideoLookup preExisting = loadExistingUserYouTubeVideos(userId, candidateVideoIds);

        List<PlaylistVideoInfo> validVideos = new ArrayList<>();
        for (PlaylistVideoInfo video : orderedCandidates) {
            if (preExisting.hiddenVideoIds().contains(video.videoId())) {
                skippedCount++;
                continue;
            }
            validVideos.add(video);
        }
        if (validVideos.isEmpty()) {
            throw playlistNoAvailableVideos();
        }

        if (targetProjectId != null) {
            int projectedUniqueCount = preExistingTargetProjectDocIds.size();
            for (PlaylistVideoInfo v : validVideos) {
                UUID existingDocId = preExisting.activeDocIdByVideoId().get(v.videoId());
                if (existingDocId == null || !preExistingTargetProjectDocIds.contains(existingDocId)) {
                    projectedUniqueCount++;
                }
            }
            if (projectedUniqueCount > MAX_PROJECT_SOURCES) {
                throw projectSourcesLimitExceeded();
            }
        }

        // Prepara copertine WebP su Garage S3 e sottotitoli OAuth canale proprio FUORI transazione DB (CLAUDE.md, F-181, ADR 0011)
        // Anche su playlist con > 5 video tenta comunque i primi youtubePlaylistAutoCaptionsMax (default 5) video propri.
        List<PlaylistVideoInfo> videosNeedingCreation = validVideos.stream()
                .filter(v -> !preExisting.activeDocIdByVideoId().containsKey(v.videoId()))
                .toList();

        String ownCaptionsAccessToken = null;
        String resolvedOwnChannelId = null;
        if (isYouTubeOAuthConnected(oauth) && !videosNeedingCreation.isEmpty()) {
            ownCaptionsAccessToken = apiAccessToken != null
                    ? apiAccessToken
                    : refreshYouTubeAccessTokenIfConnected(oauth);
            if (ownCaptionsAccessToken != null) {
                resolvedOwnChannelId = ensureResolvedChannelId(oauth, ownCaptionsAccessToken);
            }
        }

        int maxAutoCaptions = Math.max(0, mediaProperties.youtubePlaylistAutoCaptionsMax());
        int attemptedOwnCaptions = 0;
        boolean stopCaptionsLoop = false;

        Set<String> uploadedCoverKeys = new LinkedHashSet<>();
        Set<String> committedCoverKeys = new HashSet<>();
        Map<String, PreparedNewVideo> preparedByVideoId = new HashMap<>();

        try {
            for (PlaylistVideoInfo video : videosNeedingCreation) {
                UUID candidateDocId = UUID.randomUUID();
                String coverKey = "users/" + userId + "/documents/" + candidateDocId + "/cover.webp";
                byte[] coverWebp = coverGenerator.toWebpCover(null, video.title(), video.channelTitle(), "youtube");
                s3Client.putObject(
                        PutObjectRequest.builder()
                                .bucket(storageProperties.bucket())
                                .key(coverKey)
                                .contentType("image/webp")
                                .build(),
                        RequestBody.fromBytes(coverWebp)
                );
                uploadedCoverKeys.add(coverKey);

                boolean ownedByConnectedChannel = resolvedOwnChannelId != null
                        && resolvedOwnChannelId.equals(video.channelId());
                List<TranscriptParser.ParsedSegment> ownCaptionSegments = List.of();
                if (ownedByConnectedChannel
                        && ownCaptionsAccessToken != null
                        && !stopCaptionsLoop
                        && attemptedOwnCaptions < maxAutoCaptions
                        && Instant.now(clock).plusSeconds(8).isBefore(deadline)) {
                    attemptedOwnCaptions++;
                    CaptionFetchResult capRes = fetchOwnVideoCaptions(
                            video.videoId(),
                            ownCaptionsAccessToken,
                            video.defaultLanguage(),
                            video.durationMs(),
                            deadline
                    );
                    if (capRes.status() == CaptionFetchStatus.SUCCESS) {
                        ownCaptionSegments = capRes.segments();
                    } else if (capRes.status() == CaptionFetchStatus.QUOTA_EXCEEDED
                            || capRes.status() == CaptionFetchStatus.TOKEN_EXPIRED
                            || capRes.status() == CaptionFetchStatus.TIMEOUT) {
                        stopCaptionsLoop = true;
                    }
                }
                preparedByVideoId.put(
                        video.videoId(),
                        new PreparedNewVideo(candidateDocId, coverKey, ownCaptionSegments, ownedByConnectedChannel)
                );
            }

            final int finalSkipped = skippedCount;
            TxImportOutcome outcome = transactionTemplate.execute(status -> persistPlaylistImportInTransaction(
                    userId,
                    snapshot,
                    validVideos,
                    preparedByVideoId,
                    createNewProject,
                    targetProjectId,
                    groupInProject,
                    request.projectTitle(),
                    request.projectDescription(),
                    normalizedProjectColor,
                    request.autoTagName(),
                    finalSkipped
            ));
            if (outcome == null) {
                throw new IllegalStateException("Transazione importazione playlist terminata senza risultato");
            }
            committedCoverKeys.addAll(outcome.usedCoverKeys());
            return outcome.response();
        } finally {
            Set<String> unusedKeys = new LinkedHashSet<>(uploadedCoverKeys);
            unusedKeys.removeAll(committedCoverKeys);
            deleteCoverKeysBestEffort(unusedKeys);
        }
    }

    private TxImportOutcome persistPlaylistImportInTransaction(
            UUID userId,
            PlaylistSnapshot snapshot,
            List<PlaylistVideoInfo> validVideos,
            Map<String, PreparedNewVideo> preparedByVideoId,
            boolean createNewProject,
            UUID targetProjectId,
            boolean groupInProject,
            String requestedProjectTitle,
            String requestedProjectDescription,
            String projectColor,
            String requestedAutoTagName,
            int initialSkippedCount
    ) {
        // Serializza per utente richieste parallele evitando duplicati in documents (F-181)
        jdbcTemplate.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtext('yt_playlist_import'), hashtext(?))",
                Object.class,
                userId.toString()
        );

        Instant now = Instant.now(clock);
        Timestamp nowTs = Timestamp.from(now);

        List<String> validVideoIds = validVideos.stream().map(PlaylistVideoInfo::videoId).toList();
        ExistingVideoLookup lockedExisting = loadExistingUserYouTubeVideos(userId, validVideoIds);
        Set<UUID> alreadyGroupedDocIds = loadGroupedDocumentIdsForUser(
                userId,
                new ArrayList<>(lockedExisting.activeDocIdByVideoId().values())
        );

        List<UUID> orderedDocIds = new ArrayList<>();
        Map<UUID, Boolean> shouldGroupByDocId = new LinkedHashMap<>();
        List<DocumentEntity> orderedDocs = new ArrayList<>();
        List<String> usedCoverKeys = new ArrayList<>();
        int createdCount = 0;
        int reusedCount = 0;
        int skippedCount = initialSkippedCount;
        int captionsImportedCount = 0;
        int captionsPendingOwnCount = 0;

        for (PlaylistVideoInfo video : validVideos) {
            if (lockedExisting.hiddenVideoIds().contains(video.videoId())) {
                skippedCount++;
                continue;
            }
            UUID existingDocId = lockedExisting.activeDocIdByVideoId().get(video.videoId());
            if (existingDocId != null) {
                DocumentEntity existingEntity = documentRepository.findByIdAndUserId(existingDocId, userId).orElse(null);
                if (existingEntity != null) {
                    orderedDocIds.add(existingEntity.getId());
                    orderedDocs.add(existingEntity);
                    // Video già autonomi in Libreria NON spariscono a sorpresa dalla vista principale (F-182)
                    shouldGroupByDocId.put(
                            existingEntity.getId(),
                            groupInProject && alreadyGroupedDocIds.contains(existingEntity.getId())
                    );
                    reusedCount++;
                    continue;
                }
            }

            PreparedNewVideo prepared = preparedByVideoId.get(video.videoId());
            UUID docId = prepared != null ? prepared.docId() : UUID.randomUUID();
            String coverKey = prepared != null ? prepared.coverKey() : null;

            DocumentEntity doc = new DocumentEntity();
            doc.setId(docId);
            doc.setUserId(userId);
            doc.setTitle(truncate(video.title(), 500));
            doc.setAuthor(video.channelTitle() != null ? truncate(video.channelTitle(), 300) : "YouTube");
            doc.setOriginalFormat("youtube");
            doc.setRenderKind("media");
            doc.setMediaSource("youtube");
            doc.setYoutubeVideoId(video.videoId());
            doc.setSourceUrl("https://www.youtube.com/watch?v=" + video.videoId());
            doc.setCoverKey(coverKey);
            doc.setDurationMs(video.durationMs());
            doc.setSizeBytes(0L);
            doc.setStatus("ready");
            doc.setTranscriptStatus("none");
            doc.setCreatedAt(now);
            doc.setUpdatedAt(now);
            documentRepository.saveAndFlush(doc);

            if (coverKey != null) {
                usedCoverKeys.add(coverKey);
            }

            List<TranscriptParser.ParsedChapter> chapters =
                    TranscriptParser.parseDescriptionChapters(video.description());
            if (!chapters.isEmpty()) {
                chapterService.saveYouTubeChapters(userId, docId, chapters, video.durationMs());
            }
            if (prepared != null && !prepared.ownCaptionSegments().isEmpty()) {
                transcriptService.saveParsedSegments(doc, prepared.ownCaptionSegments(), "youtube_oauth");
                captionsImportedCount++;
            } else if (prepared != null && prepared.ownedByConnectedChannel()) {
                captionsPendingOwnCount++;
            }

            DocumentEntity fresh = documentRepository.findById(docId).orElse(doc);
            orderedDocIds.add(fresh.getId());
            orderedDocs.add(fresh);
            shouldGroupByDocId.put(fresh.getId(), groupInProject);
            createdCount++;
        }

        if (orderedDocIds.isEmpty()) {
            throw playlistNoAvailableVideos();
        }

        // Tag automatico nell'import in sola Libreria oppure esplicito su richiesta (senza cancellare tag esistenti)
        LibraryDtos.TagSummary appliedTag = null;
        boolean standaloneImport = !createNewProject && targetProjectId == null;
        String effectiveTagRaw = (requestedAutoTagName != null && !requestedAutoTagName.isBlank())
                ? requestedAutoTagName
                : (standaloneImport ? snapshot.title() : null);
        if (effectiveTagRaw != null) {
            appliedTag = findOrCreatePlaylistTagAndAttach(userId, effectiveTagRaw, orderedDocIds, nowTs);
        }

        ProjectDtos.ProjectResponse projectResponse = null;
        if (createNewProject) {
            UUID projectId = UUID.randomUUID();
            String finalProjectTitle = (requestedProjectTitle != null && !requestedProjectTitle.isBlank())
                    ? truncate(requestedProjectTitle.trim(), 200)
                    : truncate(snapshot.title(), 200);
            if (finalProjectTitle.isBlank()) {
                finalProjectTitle = "Playlist YouTube";
            }
            String finalDesc = normalizeOptionalText(requestedProjectDescription, 600);

            jdbcTemplate.update(
                    """
                    INSERT INTO study_projects (
                        id, user_id, title, description, color, last_active_document_id, youtube_playlist_id, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    projectId,
                    userId,
                    finalProjectTitle,
                    finalDesc,
                    projectColor,
                    orderedDocIds.getFirst(),
                    truncate(snapshot.playlistId(), 64),
                    nowTs,
                    nowTs
            );

            for (int pos = 0; pos < orderedDocIds.size(); pos++) {
                UUID docId = orderedDocIds.get(pos);
                jdbcTemplate.update(
                        """
                        INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, grouped_in_project, added_at)
                        VALUES (?, ?, ?, TRUE, ?, ?)
                        ON CONFLICT (project_id, document_id) DO NOTHING
                        """,
                        projectId,
                        docId,
                        pos,
                        Boolean.TRUE.equals(shouldGroupByDocId.get(docId)),
                        nowTs
                );
            }
            projectResponse = projectService.getProject(userId, projectId);
        } else if (targetProjectId != null) {
            List<UUID> lockedProj = jdbcTemplate.queryForList(
                    "SELECT id FROM study_projects WHERE id = ? AND user_id = ? FOR UPDATE",
                    UUID.class,
                    targetProjectId,
                    userId
            );
            if (lockedProj.isEmpty()) {
                throw new ApiProblemException(
                        HttpStatus.NOT_FOUND,
                        "project-not-found",
                        "Progetto non trovato",
                        "Il progetto richiesto non esiste nel tuo account."
                );
            }

            List<UUID> existingSourceIds = jdbcTemplate.queryForList(
                    "SELECT document_id FROM study_project_sources WHERE project_id = ?",
                    UUID.class,
                    targetProjectId
            );
            Set<UUID> unionIds = new LinkedHashSet<>(existingSourceIds);
            unionIds.addAll(orderedDocIds);
            if (unionIds.size() > MAX_PROJECT_SOURCES) {
                throw projectSourcesLimitExceeded();
            }

            Integer maxPosObj = jdbcTemplate.queryForObject(
                    "SELECT COALESCE(MAX(position), -1) FROM study_project_sources WHERE project_id = ?",
                    Integer.class,
                    targetProjectId
            );
            int nextPos = (maxPosObj != null ? maxPosObj : -1) + 1;
            Set<UUID> existingSet = new HashSet<>(existingSourceIds);
            for (UUID docId : orderedDocIds) {
                if (existingSet.contains(docId)) {
                    continue;
                }
                jdbcTemplate.update(
                        """
                        INSERT INTO study_project_sources (project_id, document_id, position, ai_enabled, grouped_in_project, added_at)
                        VALUES (?, ?, ?, TRUE, ?, ?)
                        ON CONFLICT (project_id, document_id) DO NOTHING
                        """,
                        targetProjectId,
                        docId,
                        nextPos++,
                        Boolean.TRUE.equals(shouldGroupByDocId.get(docId)),
                        nowTs
                );
                existingSet.add(docId);
            }

            jdbcTemplate.update(
                    """
                    UPDATE study_projects
                    SET last_active_document_id = COALESCE(last_active_document_id, ?),
                        youtube_playlist_id = COALESCE(youtube_playlist_id, ?),
                        updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    orderedDocIds.getFirst(),
                    truncate(snapshot.playlistId(), 64),
                    nowTs,
                    targetProjectId,
                    userId
            );
            projectResponse = projectService.getProject(userId, targetProjectId);
        }

        List<LibraryDtos.TagSummary> appliedTagList = appliedTag != null ? List.of(appliedTag) : List.of();
        List<LibraryDtos.DocumentResponse> docResponses = orderedDocs.stream()
                .map(d -> LibraryDtos.DocumentResponse.fromEntity(d, appliedTagList))
                .toList();

        log.info("Imported YouTube playlist userId={} playlistId={} created={} reused={} skipped={} projectCreated={}",
                userId, snapshot.playlistId(), createdCount, reusedCount, skippedCount, createNewProject);

        MediaDtos.YouTubePlaylistImportResponse response = new MediaDtos.YouTubePlaylistImportResponse(
                snapshot.playlistId(),
                projectResponse,
                docResponses,
                createdCount,
                reusedCount,
                skippedCount,
                appliedTag,
                captionsImportedCount,
                captionsPendingOwnCount
        );
        return new TxImportOutcome(response, usedCoverKeys);
    }

    @Transactional
    public LibraryDtos.DocumentResponse importDirectMediaUrl(UUID userId, MediaDtos.ImportMediaUrlRequest request) {
        accountService.requireVerifiedEmail(userId);
        URI uri = validateDirectMediaUri(request.url());
        SupportedMediaFormat format = SupportedMediaFormat.fromExtension(uri.getPath())
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "unsupported-media-url",
                        "Formato del link non supportato",
                        "Il link diretto deve puntare a un file MP4, WebM, MOV, MP3, M4A, WAV o OGG."
                ));

        UserEntity user = userRepository.findById(userId).orElseThrow();
        long videoQuota = entitlementService.videoQuotaBytes(user);

        Path tempDownload = null;
        try {
            HttpRequest getReq = HttpRequest.newBuilder()
                    .uri(uri)
                    .timeout(Duration.ofSeconds(60))
                    .GET()
                    .build();
            HttpResponse<InputStream> response = httpClient.send(getReq, HttpResponse.BodyHandlers.ofInputStream());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new ApiProblemException(
                        HttpStatus.BAD_GATEWAY,
                        "media-url-download-failed",
                        "Impossibile scaricare il file dal link",
                        "Il server remoto ha risposto con HTTP " + response.statusCode() + "."
                );
            }

            long declaredLen = response.headers().firstValueAsLong("Content-Length").orElse(-1L);
            if (declaredLen > libraryProperties.maxMediaBytes()) {
                response.body().close();
                throw fileTooLargeForMedia();
            }
            if (declaredLen > 0 && user.getVideoUsedBytes() + declaredLen > videoQuota) {
                response.body().close();
                throw videoQuotaExceeded();
            }

            tempDownload = Files.createTempFile("ancora-url-media-", "." + format.code());
            long totalRead = copyBounded(response.body(), tempDownload, libraryProperties.maxMediaBytes());
            if (user.getVideoUsedBytes() + totalRead > videoQuota) {
                throw videoQuotaExceeded();
            }

            UUID docId = UUID.randomUUID();
            String originalKey = "users/" + userId + "/documents/" + docId + "/original." + format.code();
            s3Client.putObject(
                    PutObjectRequest.builder()
                            .bucket(storageProperties.bucket())
                            .key(originalKey)
                            .contentType(format.contentType())
                            .build(),
                    RequestBody.fromFile(tempDownload)
            );

            Instant now = Instant.now(clock);
            user.setVideoUsedBytes(user.getVideoUsedBytes() + totalRead);
            userRepository.save(user);

            String fallbackTitle = deriveTitleFromUri(uri);
            String title = (request.title() != null && !request.title().isBlank())
                    ? request.title().trim()
                    : fallbackTitle;

            DocumentEntity doc = new DocumentEntity();
            doc.setId(docId);
            doc.setUserId(userId);
            doc.setTitle(truncate(title, 500));
            doc.setOriginalFormat(format.code());
            doc.setRenderKind("media");
            doc.setMediaSource("url");
            doc.setSourceUrl(uri.toString());
            doc.setOriginalKey(originalKey);
            doc.setSizeBytes(totalRead);
            doc.setStatus("uploaded");
            doc.setCreatedAt(now);
            doc.setUpdatedAt(now);
            documentRepository.saveAndFlush(doc);

            if (request.subtitleContent() != null && !request.subtitleContent().isBlank()) {
                List<TranscriptParser.ParsedSegment> subs =
                        TranscriptParser.parse(request.subtitleFormat(), request.subtitleContent(), null);
                transcriptService.saveParsedSegments(doc, subs, "subtitle_file");
            }

            Timestamp ts = Timestamp.from(now);
            jdbcTemplate.update(
                    """
                    INSERT INTO jobs (id, user_id, type, document_id, status, attempts, max_attempts, run_after, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'queued', 0, 3, ?, ?, ?)
                    """,
                    UUID.randomUUID(),
                    userId,
                    MediaPipelineService.JOB_TYPE_PROCESS_MEDIA,
                    docId,
                    ts,
                    ts,
                    ts
            );

            DocumentEntity saved = documentRepository.findById(docId).orElse(doc);
            return LibraryDtos.DocumentResponse.fromEntity(saved, List.of());
        } catch (ApiProblemException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ApiProblemException(HttpStatus.BAD_GATEWAY, "media-url-interrupted", "Download interrotto", "Riprova.");
        } catch (IOException ex) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "media-url-unreachable",
                    "Link non raggiungibile",
                    "Impossibile scaricare il file multimediale dall'indirizzo indicato."
            );
        } finally {
            if (tempDownload != null) {
                try {
                    Files.deleteIfExists(tempDownload);
                } catch (IOException ignored) {
                }
            }
        }
    }

    private TokenExchangeResponse exchangeAuthCode(String code, String codeVerifier) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("code", code);
        form.add("client_id", googleProperties.clientId());
        form.add("client_secret", googleProperties.clientSecret());
        form.add("redirect_uri", mediaProperties.youtubeRedirectUri());
        form.add("grant_type", "authorization_code");
        form.add("code_verifier", codeVerifier);

        TokenExchangeResponse res = restClient.post()
                .uri(googleProperties.tokenUrl())
                .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body(form)
                .retrieve()
                .body(TokenExchangeResponse.class);
        if (res == null || res.accessToken() == null) {
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-token-error",
                    "Errore autenticazione YouTube",
                    "Impossibile scambiare il codice di autorizzazione con Google."
            );
        }
        return res;
    }

    private boolean isYouTubeOAuthConnected(OAuthAccountEntity oauth) {
        return oauth != null
                && oauth.getRefreshTokenCiphertext() != null
                && oauth.getNonce() != null
                && oauth.getScopes() != null
                && oauth.getScopes().contains("youtube");
    }

    private static String normalizeStoredChannelId(String channelId) {
        if (channelId == null) {
            return null;
        }
        String trimmed = channelId.trim();
        if (trimmed.isEmpty() || "mine".equalsIgnoreCase(trimmed)) {
            return null;
        }
        return trimmed;
    }

    private String refreshYouTubeAccessTokenIfConnected(OAuthAccountEntity oauth) {
        TokenRefreshResult res = refreshYouTubeAccessTokenDetailed(oauth, Instant.now(clock).plusSeconds(15));
        return res.status() == TokenRefreshStatus.OK ? res.accessToken() : null;
    }

    private TokenRefreshResult refreshYouTubeAccessTokenDetailed(OAuthAccountEntity oauth, Instant deadline) {
        if (!isYouTubeOAuthConnected(oauth) || !googleProperties.isConfigured()) {
            return new TokenRefreshResult(TokenRefreshStatus.NOT_CONNECTED, null);
        }
        if (Instant.now(clock).isAfter(deadline)) {
            return new TokenRefreshResult(TokenRefreshStatus.TIMEOUT, null);
        }
        try {
            String refreshToken = encryptionService.decrypt(oauth.getRefreshTokenCiphertext(), oauth.getNonce());
            MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
            form.add("client_id", googleProperties.clientId());
            form.add("client_secret", googleProperties.clientSecret());
            form.add("refresh_token", refreshToken);
            form.add("grant_type", "refresh_token");

            TokenExchangeResponse res = restClient.post()
                    .uri(googleProperties.tokenUrl())
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .body(TokenExchangeResponse.class);
            if (res == null || res.accessToken() == null || res.accessToken().isBlank()) {
                return new TokenRefreshResult(TokenRefreshStatus.UPSTREAM_ERROR, null);
            }
            return new TokenRefreshResult(TokenRefreshStatus.OK, res.accessToken());
        } catch (RestClientResponseException ex) {
            int code = ex.getStatusCode().value();
            String reason = extractGoogleErrorReason(ex.getResponseBodyAsString());
            log.warn("Could not refresh YouTube OAuth token status={} reason={}", code, reason);
            if (code == 400 || code == 401) {
                if ("invalid_grant".equalsIgnoreCase(reason)
                        || "unauthorized_client".equalsIgnoreCase(reason)
                        || code == 401) {
                    return new TokenRefreshResult(TokenRefreshStatus.TOKEN_EXPIRED, null);
                }
            }
            return new TokenRefreshResult(TokenRefreshStatus.UPSTREAM_ERROR, null);
        } catch (ResourceAccessException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof HttpTimeoutException || cause instanceof SocketTimeoutException) {
                log.warn("Timeout refreshing YouTube OAuth token");
                return new TokenRefreshResult(TokenRefreshStatus.TIMEOUT, null);
            }
            log.warn("Could not refresh YouTube OAuth token reason={}", ex.getClass().getSimpleName());
            return new TokenRefreshResult(TokenRefreshStatus.UPSTREAM_ERROR, null);
        } catch (Exception ex) {
            log.warn("Could not refresh YouTube OAuth token reason={}", ex.getClass().getSimpleName());
            return new TokenRefreshResult(TokenRefreshStatus.UPSTREAM_ERROR, null);
        }
    }

    private String ensureResolvedChannelId(OAuthAccountEntity oauth, String accessToken) {
        if (oauth == null) {
            return null;
        }
        String existing = normalizeStoredChannelId(oauth.getYoutubeChannelId());
        if (existing != null) {
            return existing;
        }
        if (accessToken == null || accessToken.isBlank()) {
            return null;
        }
        try {
            ChannelInfo fetched = fetchOwnYouTubeChannel(accessToken);
            String resolvedId = normalizeStoredChannelId(fetched.channelId());
            if (resolvedId != null) {
                String resolvedTitle = fetched.channelTitle();
                oauth.setYoutubeChannelId(resolvedId);
                if (resolvedTitle != null && !resolvedTitle.isBlank()) {
                    oauth.setYoutubeChannelTitle(resolvedTitle);
                }
                Instant now = Instant.now(clock);
                transactionTemplate.executeWithoutResult(status -> jdbcTemplate.update(
                        """
                        UPDATE oauth_accounts
                        SET youtube_channel_id = ?,
                            youtube_channel_title = COALESCE(?, youtube_channel_title),
                            updated_at = ?
                        WHERE id = ?
                        """,
                        resolvedId,
                        resolvedTitle,
                        Timestamp.from(now),
                        oauth.getId()
                ));
                log.info("Repaired stored YouTube channelId for userId={}", oauth.getUserId());
                return resolvedId;
            }
        } catch (Exception ex) {
            log.warn("Could not resolve own YouTube channelId reason={}", ex.getClass().getSimpleName());
        }
        return null;
    }

    private void revokeTokenAtGoogle(String token) {
        try {
            MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
            form.add("token", token);
            restClient.post()
                    .uri(mediaProperties.googleRevokeUrl())
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .toBodilessEntity();
        } catch (Exception ex) {
            log.warn("Google token revoke endpoint returned warning: {}", ex.getClass().getSimpleName());
        }
    }

    private ChannelInfo fetchOwnYouTubeChannel(String accessToken) {
        String url = trimSlash(mediaProperties.youtubeApiBaseUrl()) + "/channels?part=id,snippet&mine=true";
        String body = restClient.get()
                .uri(url)
                .headers(h -> h.setBearerAuth(accessToken))
                .retrieve()
                .body(String.class);
        try {
            JsonNode root = objectMapper.readTree(body != null ? body : "{}");
            JsonNode items = root.path("items");
            if (items.isArray() && !items.isEmpty()) {
                JsonNode first = items.get(0);
                String id = normalizeStoredChannelId(first.path("id").asText(null));
                String title = first.path("snippet").path("title").asText("").trim();
                return new ChannelInfo(id, title.isEmpty() ? "Canale YouTube" : title);
            }
        } catch (Exception ignored) {
        }
        return new ChannelInfo(null, null);
    }

    private YouTubeVideoMetadata fetchYouTubeVideoMetadataWithOAuth(
            String videoId,
            String accessToken,
            Instant deadline
    ) {
        if (Instant.now(clock).isAfter(deadline)) {
            throw youtubeUpstreamTimeout();
        }
        try {
            URI uri = UriComponentsBuilder
                    .fromUriString(trimSlash(mediaProperties.youtubeApiBaseUrl()) + "/videos")
                    .queryParam("part", "snippet,contentDetails")
                    .queryParam("id", videoId)
                    .build()
                    .encode()
                    .toUri();
            String json = restClient.get()
                    .uri(uri)
                    .headers(h -> h.setBearerAuth(accessToken))
                    .retrieve()
                    .body(String.class);
            JsonNode root = objectMapper.readTree(json != null ? json : "{}");
            JsonNode items = root.path("items");
            if (items.isArray() && !items.isEmpty()) {
                JsonNode v = items.get(0);
                JsonNode snippet = v.path("snippet");
                String title = snippet.path("title").asText("").trim();
                String channelId = snippet.path("channelId").asText(null);
                String channelTitle = snippet.path("channelTitle").asText("YouTube");
                String description = snippet.path("description").asText(null);
                String defaultLang = firstNonBlank(
                        snippet.path("defaultAudioLanguage").asText(null),
                        snippet.path("defaultLanguage").asText(null)
                );
                Long durationMs = TranscriptParser.parseIso8601DurationMs(
                        v.path("contentDetails").path("duration").asText(null)
                );
                return new YouTubeVideoMetadata(
                        title.isEmpty() ? null : title,
                        channelId,
                        channelTitle,
                        description,
                        durationMs,
                        defaultLang
                );
            }
            return new YouTubeVideoMetadata(null, null, null, null, null, null);
        } catch (RestClientResponseException ex) {
            int code = ex.getStatusCode().value();
            String respBody = ex.getResponseBodyAsString();
            String reason = extractGoogleErrorReason(respBody);
            log.warn("YouTube OAuth video metadata error videoId={} status={} reason={}", videoId, code, reason);
            if (code == 401) {
                throw youtubeReconnectRequired();
            }
            if (code == 403 && isQuotaExceededReason(respBody, reason)) {
                throw youtubeQuotaExceeded();
            }
            if (code == 404) {
                return new YouTubeVideoMetadata(null, null, null, null, null, null);
            }
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-upstream-error",
                    "Errore comunicazione con YouTube",
                    "YouTube ha risposto con un errore temporaneo (HTTP " + code + "). Riprova tra poco."
            );
        } catch (ResourceAccessException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof HttpTimeoutException || cause instanceof SocketTimeoutException) {
                throw youtubeUpstreamTimeout();
            }
            log.warn("YouTube OAuth video metadata unreachable videoId={} reason={}",
                    videoId, ex.getClass().getSimpleName());
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-upstream-unreachable",
                    "YouTube non raggiungibile",
                    "Impossibile contattare YouTube in questo momento. Riprova."
            );
        } catch (ApiProblemException ex) {
            throw ex;
        } catch (Exception ex) {
            log.warn("YouTube OAuth video metadata parsing error videoId={} reason={}",
                    videoId, ex.getClass().getSimpleName());
            return new YouTubeVideoMetadata(null, null, null, null, null, null);
        }
    }

    private YouTubeVideoMetadata fetchYouTubeMetadata(String videoId, String accessToken, String fallbackTitle) {
        String title = (fallbackTitle != null && !fallbackTitle.isBlank())
                ? fallbackTitle.trim()
                : "Video YouTube (" + videoId + ")";
        String channelId = null;
        String channelTitle = "YouTube";
        String description = null;
        Long durationMs = null;

        boolean hasApiKey = mediaProperties.youtubeApiKey() != null && !mediaProperties.youtubeApiKey().isBlank();
        if (accessToken != null || hasApiKey) {
            try {
                UriComponentsBuilder b = UriComponentsBuilder
                        .fromUriString(trimSlash(mediaProperties.youtubeApiBaseUrl()) + "/videos")
                        .queryParam("part", "snippet,contentDetails")
                        .queryParam("id", videoId);
                if (accessToken == null && hasApiKey) {
                    b.queryParam("key", mediaProperties.youtubeApiKey());
                }
                RestClient.RequestHeadersSpec<?> spec = restClient.get().uri(b.build().encode().toUri());
                if (accessToken != null) {
                    spec = spec.headers(h -> h.setBearerAuth(accessToken));
                }
                String json = spec.retrieve().body(String.class);
                JsonNode root = objectMapper.readTree(json != null ? json : "{}");
                JsonNode items = root.path("items");
                if (items.isArray() && !items.isEmpty()) {
                    JsonNode v = items.get(0);
                    JsonNode snippet = v.path("snippet");
                    String apiTitle = snippet.path("title").asText("").trim();
                    if (!apiTitle.isEmpty()) {
                        title = apiTitle;
                    }
                    channelId = snippet.path("channelId").asText(null);
                    channelTitle = snippet.path("channelTitle").asText("YouTube");
                    description = snippet.path("description").asText(null);
                    String defaultLang = firstNonBlank(
                            snippet.path("defaultAudioLanguage").asText(null),
                            snippet.path("defaultLanguage").asText(null)
                    );
                    durationMs = TranscriptParser.parseIso8601DurationMs(
                            v.path("contentDetails").path("duration").asText(null)
                    );
                    return new YouTubeVideoMetadata(title, channelId, channelTitle, description, durationMs, defaultLang);
                }
            } catch (Exception ex) {
                log.warn("YouTube Data API metadata lookup fallback videoId={}: {}",
                        videoId, ex.getClass().getSimpleName());
            }
        }

        // Fallback oEmbed pubblico senza download di media (F-70)
        try {
            URI oembedUri = UriComponentsBuilder.fromUriString(mediaProperties.youtubeOembedUrl())
                    .queryParam("url", "https://www.youtube.com/watch?v=" + videoId)
                    .queryParam("format", "json")
                    .build()
                    .encode()
                    .toUri();
            HttpRequest req = HttpRequest.newBuilder().uri(oembedUri).timeout(Duration.ofSeconds(5)).GET().build();
            HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (res.statusCode() == 200) {
                JsonNode node = objectMapper.readTree(res.body());
                String oeTitle = node.path("title").asText("").trim();
                String oeAuthor = node.path("author_name").asText("").trim();
                if (!oeTitle.isEmpty() && (fallbackTitle == null || fallbackTitle.isBlank())) {
                    title = oeTitle;
                }
                if (!oeAuthor.isEmpty()) {
                    channelTitle = oeAuthor;
                }
            }
        } catch (Exception ignored) {
        }

        return new YouTubeVideoMetadata(title, channelId, channelTitle, description, durationMs, null);
    }

    /**
     * Scarica i sottotitoli ufficiali di un video del proprio canale con protezione quota (ADR 0011):
     * max 2 tracce candidate e max 3 chiamate captions.download totali (<= 600 unità worst-case),
     * fallback tfmt=vtt -> tfmt=srt -> nativo (.sbv) solo su 400 o errore di parsing, body <= 2 MB.
     */
    private CaptionFetchResult fetchOwnVideoCaptions(
            String videoId,
            String accessToken,
            String preferredLanguage,
            Long durationMs,
            Instant deadline
    ) {
        if (Instant.now(clock).isAfter(deadline)) {
            return CaptionFetchResult.of(CaptionFetchStatus.TIMEOUT);
        }

        List<String> candidateIds;
        try {
            String listUrl = trimSlash(mediaProperties.youtubeApiBaseUrl())
                    + "/captions?part=snippet&videoId=" + videoId;
            String listBody = restClient.get()
                    .uri(listUrl)
                    .headers(h -> h.setBearerAuth(accessToken))
                    .retrieve()
                    .body(String.class);
            JsonNode root = objectMapper.readTree(listBody != null ? listBody : "{}");
            candidateIds = rankCaptionCandidates(root.path("items"), preferredLanguage);
        } catch (RestClientResponseException ex) {
            int code = ex.getStatusCode().value();
            String respBody = ex.getResponseBodyAsString();
            String reason = extractGoogleErrorReason(respBody);
            log.warn("Official YouTube captions.list failed videoId={} status={} reason={}", videoId, code, reason);
            if (code == 401) {
                return CaptionFetchResult.of(CaptionFetchStatus.TOKEN_EXPIRED);
            }
            if (code == 403) {
                return isQuotaExceededReason(respBody, reason)
                        ? CaptionFetchResult.of(CaptionFetchStatus.QUOTA_EXCEEDED)
                        : CaptionFetchResult.of(CaptionFetchStatus.NOT_OWNED);
            }
            if (code == 404) {
                return CaptionFetchResult.of(CaptionFetchStatus.NO_CAPTIONS);
            }
            return CaptionFetchResult.of(CaptionFetchStatus.UPSTREAM_ERROR);
        } catch (ResourceAccessException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof HttpTimeoutException || cause instanceof SocketTimeoutException) {
                log.warn("Timeout in YouTube captions.list videoId={}", videoId);
                return CaptionFetchResult.of(CaptionFetchStatus.TIMEOUT);
            }
            log.warn("YouTube captions.list unreachable videoId={} reason={}", videoId, ex.getClass().getSimpleName());
            return CaptionFetchResult.of(CaptionFetchStatus.UPSTREAM_ERROR);
        } catch (Exception ex) {
            log.warn("YouTube captions.list parse error videoId={} reason={}", videoId, ex.getClass().getSimpleName());
            return CaptionFetchResult.of(CaptionFetchStatus.UPSTREAM_ERROR);
        }

        if (candidateIds.isEmpty()) {
            log.info("No serving YouTube caption tracks found videoId={}", videoId);
            return CaptionFetchResult.of(CaptionFetchStatus.NO_CAPTIONS);
        }

        int downloadAttempts = 0;
        boolean sawUpstreamError = false;
        List<String> formatOrder = List.of("vtt", "srt", "");

        for (String captionId : candidateIds) {
            if (downloadAttempts >= MAX_CAPTION_DOWNLOAD_ATTEMPTS) {
                break;
            }
            for (String tfmt : formatOrder) {
                if (downloadAttempts >= MAX_CAPTION_DOWNLOAD_ATTEMPTS) {
                    break;
                }
                if (Instant.now(clock).isAfter(deadline)) {
                    return CaptionFetchResult.of(CaptionFetchStatus.TIMEOUT);
                }
                downloadAttempts++;
                String downloadUrl = trimSlash(mediaProperties.youtubeApiBaseUrl())
                        + "/captions/" + captionId
                        + (tfmt.isEmpty() ? "" : "?tfmt=" + tfmt);
                try {
                    String rawCaption = restClient.get()
                            .uri(downloadUrl)
                            .headers(h -> h.setBearerAuth(accessToken))
                            .retrieve()
                            .body(String.class);
                    if (rawCaption == null || rawCaption.isBlank()) {
                        continue;
                    }
                    if (rawCaption.getBytes(StandardCharsets.UTF_8).length > MAX_CAPTION_BODY_BYTES) {
                        log.warn("YouTube captions.download exceeded 2MB cap videoId={} tfmt={}",
                                videoId, tfmt.isEmpty() ? "native" : tfmt);
                        continue;
                    }
                    try {
                        List<TranscriptParser.ParsedSegment> parsed =
                                TranscriptParser.parse("auto", rawCaption, durationMs);
                        if (!parsed.isEmpty()) {
                            return new CaptionFetchResult(CaptionFetchStatus.SUCCESS, parsed);
                        }
                    } catch (ApiProblemException parseEx) {
                        log.warn("YouTube captions.download parse fallback videoId={} tfmt={}",
                                videoId, tfmt.isEmpty() ? "native" : tfmt);
                    }
                } catch (RestClientResponseException ex) {
                    int code = ex.getStatusCode().value();
                    String respBody = ex.getResponseBodyAsString();
                    String reason = extractGoogleErrorReason(respBody);
                    log.warn("Official YouTube captions.download failed videoId={} tfmt={} status={} reason={}",
                            videoId, tfmt.isEmpty() ? "native" : tfmt, code, reason);
                    if (code == 401) {
                        return CaptionFetchResult.of(CaptionFetchStatus.TOKEN_EXPIRED);
                    }
                    if (code == 403) {
                        return isQuotaExceededReason(respBody, reason)
                                ? CaptionFetchResult.of(CaptionFetchStatus.QUOTA_EXCEEDED)
                                : CaptionFetchResult.of(CaptionFetchStatus.NOT_OWNED);
                    }
                    if (code == 404) {
                        // Traccia non trovata o non pronta: passa direttamente all'eventuale 2ª traccia candidata
                        break;
                    }
                    if (code == 400) {
                        // Es. couldNotConvert / invalidFormat su tfmt=vtt: prova il formato successivo
                        continue;
                    }
                    sawUpstreamError = true;
                    break;
                } catch (ResourceAccessException ex) {
                    Throwable cause = ex.getCause();
                    if (cause instanceof HttpTimeoutException || cause instanceof SocketTimeoutException) {
                        log.warn("Timeout in YouTube captions.download videoId={}", videoId);
                        return CaptionFetchResult.of(CaptionFetchStatus.TIMEOUT);
                    }
                    log.warn("YouTube captions.download unreachable videoId={} reason={}",
                            videoId, ex.getClass().getSimpleName());
                    return CaptionFetchResult.of(CaptionFetchStatus.UPSTREAM_ERROR);
                } catch (Exception ex) {
                    log.warn("YouTube captions.download error videoId={} reason={}",
                            videoId, ex.getClass().getSimpleName());
                    sawUpstreamError = true;
                    break;
                }
            }
        }

        return sawUpstreamError
                ? CaptionFetchResult.of(CaptionFetchStatus.UPSTREAM_ERROR)
                : CaptionFetchResult.of(CaptionFetchStatus.NO_CAPTIONS);
    }

    static List<String> rankCaptionCandidates(JsonNode items, String preferredLanguage) {
        if (items == null || !items.isArray() || items.isEmpty()) {
            return List.of();
        }
        String prefNorm = preferredLanguage == null ? "" : preferredLanguage.trim().toLowerCase(Locale.ROOT);
        String prefPrimary = primaryLanguageSubtag(prefNorm);

        List<ScoredCaptionTrack> scored = new ArrayList<>();
        int order = 0;
        for (JsonNode item : items) {
            String id = item.path("id").asText("").trim();
            if (id.isEmpty()) {
                continue;
            }
            JsonNode snippet = item.path("snippet");
            if (snippet.path("isDraft").asBoolean(false)) {
                continue;
            }
            String status = snippet.path("status").asText("").trim();
            if (!status.isEmpty() && !"serving".equalsIgnoreCase(status)) {
                continue;
            }

            String trackKind = snippet.path("trackKind").asText("").trim().toLowerCase(Locale.ROOT);
            int score;
            if (trackKind.isEmpty() || "standard".equals(trackKind)) {
                score = 100;
            } else if ("asr".equals(trackKind)) {
                score = 50;
            } else {
                score = 10;
            }

            String trackLang = snippet.path("language").asText("").trim().toLowerCase(Locale.ROOT);
            if (!prefNorm.isEmpty() && !trackLang.isEmpty()) {
                if (trackLang.equals(prefNorm)) {
                    score += 20;
                } else if (!prefPrimary.isEmpty() && prefPrimary.equals(primaryLanguageSubtag(trackLang))) {
                    score += 10;
                }
            }

            scored.add(new ScoredCaptionTrack(id, score, order++));
        }

        scored.sort((a, b) -> {
            int cmp = Integer.compare(b.score(), a.score());
            return cmp != 0 ? cmp : Integer.compare(a.order(), b.order());
        });

        List<String> top = new ArrayList<>(Math.min(MAX_CAPTION_CANDIDATES, scored.size()));
        for (int i = 0; i < scored.size() && top.size() < MAX_CAPTION_CANDIDATES; i++) {
            String id = scored.get(i).id();
            if (!top.contains(id)) {
                top.add(id);
            }
        }
        return top;
    }

    static String selectBestCaptionId(JsonNode items, String preferredLanguage) {
        List<String> ranked = rankCaptionCandidates(items, preferredLanguage);
        return ranked.isEmpty() ? null : ranked.getFirst();
    }

    private String extractGoogleErrorReason(String responseBody) {
        if (responseBody == null || responseBody.isBlank()) {
            return "unknown";
        }
        try {
            JsonNode root = objectMapper.readTree(responseBody);
            JsonNode errNode = root.path("error");
            if (errNode.isTextual() && !errNode.asText().isBlank()) {
                return truncate(LogSanitizer.sanitizeText(errNode.asText().trim()), 64);
            }
            if (errNode.isObject()) {
                JsonNode errors = errNode.path("errors");
                if (errors.isArray() && !errors.isEmpty()) {
                    String reason = errors.get(0).path("reason").asText("").trim();
                    if (!reason.isEmpty()) {
                        return truncate(LogSanitizer.sanitizeText(reason), 64);
                    }
                }
                String status = errNode.path("status").asText("").trim();
                if (!status.isEmpty()) {
                    return truncate(LogSanitizer.sanitizeText(status), 64);
                }
            }
        } catch (Exception ignored) {
        }
        return "unknown";
    }

    private static boolean isQuotaExceededReason(String responseBody, String reason) {
        if ("quotaExceeded".equalsIgnoreCase(reason) || "dailyLimitExceeded".equalsIgnoreCase(reason)) {
            return true;
        }
        return responseBody != null
                && (responseBody.contains("quotaExceeded") || responseBody.contains("dailyLimitExceeded"));
    }

    private static ApiProblemException youtubeReconnectRequired() {
        return new ApiProblemException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "youtube-reconnect-required",
                "Collegamento YouTube scaduto",
                "L'autorizzazione del tuo canale YouTube è scaduta o è stata revocata. Apri Profilo, scollega e ricollega YouTube per riprovare."
        );
    }

    private static ApiProblemException youtubeVideoNotOwned(String channelTitle) {
        String chSuffix = (channelTitle != null && !channelTitle.isBlank())
                ? " («" + channelTitle.trim() + "»)"
                : "";
        return new ApiProblemException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "youtube-video-not-owned",
                "Video non appartenente al canale collegato",
                "Per limiti delle API Google, i sottotitoli ufficiali si possono scaricare solo per i video caricati sul tuo canale collegato"
                        + chSuffix
                        + ". Per altri video usa «Incolla trascrizione» o carica un file .srt/.vtt."
        );
    }

    private static ApiProblemException youtubeQuotaExceeded() {
        return new ApiProblemException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "youtube-quota-exceeded",
                "Quota YouTube momentaneamente esaurita",
                "La quota giornaliera di YouTube Data API è stata raggiunta. Riprova più tardi oppure carica un file .srt/.vtt."
        );
    }

    private static String primaryLanguageSubtag(String lang) {
        if (lang == null || lang.isBlank()) {
            return "";
        }
        int sep = lang.indexOf('-');
        int under = lang.indexOf('_');
        int cut = (sep >= 0 && under >= 0) ? Math.min(sep, under) : Math.max(sep, under);
        return (cut >= 0 ? lang.substring(0, cut) : lang).trim().toLowerCase(Locale.ROOT);
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) {
            return a.trim();
        }
        if (b != null && !b.isBlank()) {
            return b.trim();
        }
        return null;
    }

    private URI validateDirectMediaUri(String rawUrl) {
        URI uri;
        try {
            uri = URI.create(rawUrl.trim());
        } catch (Exception ex) {
            throw new ApiProblemException(HttpStatus.BAD_REQUEST, "invalid-url", "Indirizzo non valido", "Inserisci un URL valido.");
        }
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        if (!"https".equals(scheme) && !(mediaProperties.allowLocalMediaUrls() && "http".equals(scheme))) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "insecure-media-url",
                    "URL non sicuro",
                    "Sono ammessi solo link diretti HTTPS."
            );
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new ApiProblemException(HttpStatus.BAD_REQUEST, "invalid-url", "Host mancante", "Indirizzo non valido.");
        }
        if (!mediaProperties.allowLocalMediaUrls()) {
            try {
                InetAddress addr = InetAddress.getByName(host);
                if (addr.isLoopbackAddress() || addr.isSiteLocalAddress() || addr.isLinkLocalAddress() || addr.isAnyLocalAddress()) {
                    throw new ApiProblemException(
                            HttpStatus.BAD_REQUEST,
                            "forbidden-media-host",
                            "Indirizzo non consentito",
                            "Non è consentito importare indirizzi di rete privata o locale."
                    );
                }
            } catch (ApiProblemException ex) {
                throw ex;
            } catch (Exception ex) {
                throw new ApiProblemException(HttpStatus.BAD_REQUEST, "unresolvable-host", "Host non raggiungibile", "Verifica il link.");
            }
        }
        return uri;
    }

    private static long copyBounded(InputStream in, Path target, long maxBytes) throws IOException {
        long total = 0L;
        byte[] buf = new byte[65536];
        try (InputStream src = in; var out = Files.newOutputStream(target)) {
            int n;
            while ((n = src.read(buf)) >= 0) {
                total += n;
                if (total > maxBytes) {
                    throw fileTooLargeForMedia();
                }
                out.write(buf, 0, n);
            }
        }
        if (total == 0L) {
            throw new ApiProblemException(HttpStatus.BAD_REQUEST, "empty-media-file", "File vuoto", "Il link punta a un file vuoto.");
        }
        return total;
    }

    private static ApiProblemException fileTooLargeForMedia() {
        return new ApiProblemException(
                HttpStatus.PAYLOAD_TOO_LARGE,
                "file-too-large",
                "File oltre il limite di 2 GB",
                "Il file supera il limite massimo di 2 GB per video e audio (F-72)."
        );
    }

    private static ApiProblemException videoQuotaExceeded() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "video-quota-exceeded",
                "Spazio video e audio esaurito",
                "Non hai spazio sufficiente nella quota video (5 GB nel piano Free, 50 GB nel Pro)."
        );
    }

    private static String deriveTitleFromUri(URI uri) {
        String path = uri.getPath() != null ? uri.getPath() : "";
        int slash = path.lastIndexOf('/');
        String name = slash >= 0 ? path.substring(slash + 1) : path;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String clean = stem.replace('_', ' ').replace('-', ' ').trim();
        return clean.isEmpty() ? "Lezione multimediale" : clean;
    }

    private static String computeS256(String verifier) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256")
                    .digest(verifier.getBytes(StandardCharsets.US_ASCII));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (Exception ex) {
            throw new IllegalStateException("SHA-256 non disponibile", ex);
        }
    }

    private static String trimSlash(String s) {
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
    }

    private static String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }

    public record YouTubeFlowState(UUID userId, String state, String codeVerifier, Instant expiresAt)
            implements Serializable {
        @Serial
        private static final long serialVersionUID = 1L;
    }

    record TokenExchangeResponse(
            @JsonProperty("access_token") String accessToken,
            @JsonProperty("refresh_token") String refreshToken
    ) {
    }

    record ChannelInfo(String channelId, String channelTitle) {
    }

    record YouTubeVideoMetadata(
            String title,
            String channelId,
            String channelTitle,
            String description,
            Long durationMs,
            String defaultLanguage
    ) {
    }

    private record PlaylistVideoInfo(
            String videoId,
            String title,
            String channelId,
            String channelTitle,
            String description,
            Long durationMs,
            String defaultLanguage
    ) {
    }

    private record PlaylistSnapshot(
            String playlistId,
            String title,
            String description,
            String channelTitle,
            String privacyStatus,
            int totalReportedItems,
            boolean truncated,
            int skippedUnavailableCount,
            Set<String> allScannedVideoIds,
            List<PlaylistVideoInfo> orderedVideos
    ) {
    }

    private record CachedPlaylistSnapshot(PlaylistSnapshot snapshot, Instant expiresAt) {
    }

    private record ExistingVideoLookup(
            Map<String, UUID> activeDocIdByVideoId,
            Set<String> hiddenVideoIds
    ) {
    }

    private record PreparedNewVideo(
            UUID docId,
            String coverKey,
            List<TranscriptParser.ParsedSegment> ownCaptionSegments,
            boolean ownedByConnectedChannel
    ) {
    }

    private record ScoredCaptionTrack(String id, int score, int order) {
    }

    private enum TokenRefreshStatus {
        OK,
        NOT_CONNECTED,
        TOKEN_EXPIRED,
        UPSTREAM_ERROR,
        TIMEOUT
    }

    private record TokenRefreshResult(TokenRefreshStatus status, String accessToken) {
    }

    private enum CaptionFetchStatus {
        SUCCESS,
        TOKEN_EXPIRED,
        NOT_OWNED,
        QUOTA_EXCEEDED,
        NO_CAPTIONS,
        UPSTREAM_ERROR,
        TIMEOUT
    }

    private record CaptionFetchResult(CaptionFetchStatus status, List<TranscriptParser.ParsedSegment> segments) {
        static CaptionFetchResult of(CaptionFetchStatus status) {
            return new CaptionFetchResult(status, List.of());
        }
    }

    private record TxImportOutcome(
            MediaDtos.YouTubePlaylistImportResponse response,
            List<String> usedCoverKeys
    ) {
    }

    private boolean hasYouTubeApiKey() {
        return mediaProperties.youtubeApiKey() != null && !mediaProperties.youtubeApiKey().isBlank();
    }

    private static String requireSupportedPlaylistId(String rawUrl) {
        TranscriptParser.YouTubeLinkInfo info = TranscriptParser.extractYouTubeLinkInfo(rawUrl);
        if (info.specialUnsupportedPlaylist()) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "unsupported-youtube-playlist",
                    "Playlist YouTube non supportata",
                    "Le raccolte personali («Guarda più tardi», «Video piaciuti») e i Mix automatici di YouTube non possono essere importati come playlist."
            );
        }
        return info.playlistId().orElseThrow(() -> new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "invalid-youtube-playlist-url",
                "Link playlist YouTube non valido",
                "Incolla l'indirizzo valido di una playlist YouTube pubblica o non in lista (es. https://www.youtube.com/playlist?list=...)."
        ));
    }

    private static List<String> deduplicateAndValidateVideoIds(List<String> rawIds) {
        if (rawIds == null || rawIds.isEmpty()) {
            return List.of();
        }
        Set<String> dedup = new LinkedHashSet<>();
        for (String raw : rawIds) {
            String trimmed = raw == null ? "" : raw.trim();
            if (!TranscriptParser.isValidYouTubeVideoId(trimmed)) {
                throw new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-youtube-video-id",
                        "ID video YouTube non valido",
                        "Uno degli identificativi video selezionati non è valido."
                );
            }
            dedup.add(trimmed);
        }
        return new ArrayList<>(dedup);
    }

    private PlaylistSnapshot fetchPlaylistSnapshot(String playlistId, String userAccessToken, Instant deadline) {
        boolean useApiKey = hasYouTubeApiKey();
        if (!useApiKey && (userAccessToken == null || userAccessToken.isBlank())) {
            throw new ApiProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "youtube-api-not-configured",
                    "Importazione playlist non configurata",
                    "Per importare playlist YouTube configura YOUTUBE_API_KEY sull'istanza oppure collega il tuo canale YouTube in Profilo."
            );
        }

        Instant now = Instant.now(clock);
        String cacheKey = playlistId + "|" + trimSlash(mediaProperties.youtubeApiBaseUrl());
        if (useApiKey) {
            CachedPlaylistSnapshot cached = playlistCache.get(cacheKey);
            if (cached != null && cached.expiresAt().isAfter(now)) {
                return cached.snapshot();
            }
        }

        String bearer = useApiKey ? null : userAccessToken;
        String base = trimSlash(mediaProperties.youtubeApiBaseUrl());

        // 1. Metadati playlist + privacyStatus (1 unità)
        UriComponentsBuilder plBuilder = UriComponentsBuilder.fromUriString(base + "/playlists")
                .queryParam("part", "snippet,contentDetails,status")
                .queryParam("id", playlistId);
        if (useApiKey) {
            plBuilder.queryParam("key", mediaProperties.youtubeApiKey());
        }
        JsonNode plRoot = readYouTubeJson(plBuilder.build().encode().toUri(), bearer, deadline);
        JsonNode plItems = plRoot.path("items");
        if (!plItems.isArray() || plItems.isEmpty()) {
            throw playlistPrivateOrNotFound();
        }
        JsonNode plNode = plItems.get(0);
        String privacyStatus = plNode.path("status").path("privacyStatus").asText("").trim().toLowerCase(Locale.ROOT);
        if ("private".equals(privacyStatus)) {
            throw playlistPrivateOrNotFound();
        }
        if (privacyStatus.isEmpty()) {
            privacyStatus = "public";
        }

        JsonNode plSnippet = plNode.path("snippet");
        String playlistTitle = plSnippet.path("title").asText("").trim();
        if (playlistTitle.isEmpty()) {
            playlistTitle = "Playlist YouTube";
        }
        String playlistDescription = normalizeOptionalText(plSnippet.path("description").asText(null), 600);
        String playlistChannelTitle = plSnippet.path("channelTitle").asText("YouTube").trim();
        if (playlistChannelTitle.isEmpty()) {
            playlistChannelTitle = "YouTube";
        }
        int totalReportedItems = Math.max(0, plNode.path("contentDetails").path("itemCount").asInt(0));

        // 2. Scansione paginata playlistItems (50 per pagina, max youtubePlaylistMaxScanItems = 250)
        int maxScan = Math.max(1, mediaProperties.youtubePlaylistMaxScanItems());
        Set<String> scannedVideoIds = new LinkedHashSet<>();
        int rawScannedCount = 0;
        String nextPageToken = null;
        boolean truncated = false;

        do {
            int pageLimit = Math.min(50, maxScan - rawScannedCount);
            if (pageLimit <= 0) {
                break;
            }
            UriComponentsBuilder itemsBuilder = UriComponentsBuilder.fromUriString(base + "/playlistItems")
                    .queryParam("part", "snippet,contentDetails")
                    .queryParam("playlistId", playlistId)
                    .queryParam("maxResults", pageLimit);
            if (nextPageToken != null && !nextPageToken.isBlank()) {
                itemsBuilder.queryParam("pageToken", nextPageToken);
            }
            if (useApiKey) {
                itemsBuilder.queryParam("key", mediaProperties.youtubeApiKey());
            }

            JsonNode pageRoot = readYouTubeJson(itemsBuilder.build().encode().toUri(), bearer, deadline);
            JsonNode pageItems = pageRoot.path("items");
            if (!pageItems.isArray() || pageItems.isEmpty()) {
                nextPageToken = null;
                break;
            }
            for (JsonNode item : pageItems) {
                rawScannedCount++;
                String vid = item.path("contentDetails").path("videoId").asText("").trim();
                if (vid.isEmpty()) {
                    vid = item.path("snippet").path("resourceId").path("videoId").asText("").trim();
                }
                if (TranscriptParser.isValidYouTubeVideoId(vid)) {
                    scannedVideoIds.add(vid);
                }
                if (rawScannedCount >= maxScan) {
                    break;
                }
            }
            nextPageToken = pageRoot.path("nextPageToken").asText(null);
            if (rawScannedCount >= maxScan && nextPageToken != null && !nextPageToken.isBlank()) {
                truncated = true;
                break;
            }
        } while (nextPageToken != null && !nextPageToken.isBlank());

        if (totalReportedItems > rawScannedCount && rawScannedCount >= maxScan) {
            truncated = true;
        }

        // 3. Risoluzione metadati e stato reale via videos.list a blocchi da 50 (1 unità per 50 video)
        List<String> uniqueScannedList = new ArrayList<>(scannedVideoIds);
        Map<String, PlaylistVideoInfo> resolvedByVideoId = new HashMap<>();

        for (int start = 0; start < uniqueScannedList.size(); start += 50) {
            List<String> batch = uniqueScannedList.subList(start, Math.min(start + 50, uniqueScannedList.size()));
            UriComponentsBuilder vidBuilder = UriComponentsBuilder.fromUriString(base + "/videos")
                    .queryParam("part", "snippet,contentDetails,status")
                    .queryParam("id", String.join(",", batch));
            if (useApiKey) {
                vidBuilder.queryParam("key", mediaProperties.youtubeApiKey());
            }

            JsonNode vidRoot = readYouTubeJson(vidBuilder.build().encode().toUri(), bearer, deadline);
            JsonNode vidItems = vidRoot.path("items");
            if (!vidItems.isArray()) {
                continue;
            }
            for (JsonNode v : vidItems) {
                String vid = v.path("id").asText("").trim();
                if (!TranscriptParser.isValidYouTubeVideoId(vid)) {
                    continue;
                }
                String vPrivacy = v.path("status").path("privacyStatus").asText("").trim().toLowerCase(Locale.ROOT);
                if ("private".equals(vPrivacy)) {
                    continue;
                }
                JsonNode snippet = v.path("snippet");
                String vTitle = snippet.path("title").asText("").trim();
                if (vTitle.isEmpty()) {
                    vTitle = "Video YouTube (" + vid + ")";
                }
                String vChannelId = snippet.path("channelId").asText(null);
                String vChannelTitle = snippet.path("channelTitle").asText("YouTube").trim();
                if (vChannelTitle.isEmpty()) {
                    vChannelTitle = "YouTube";
                }
                String vDescription = snippet.path("description").asText(null);
                String vDefaultLang = firstNonBlank(
                        snippet.path("defaultAudioLanguage").asText(null),
                        snippet.path("defaultLanguage").asText(null)
                );
                Long vDurationMs = TranscriptParser.parseIso8601DurationMs(
                        v.path("contentDetails").path("duration").asText(null)
                );
                resolvedByVideoId.put(
                        vid,
                        new PlaylistVideoInfo(vid, vTitle, vChannelId, vChannelTitle, vDescription, vDurationMs, vDefaultLang)
                );
            }
        }

        List<PlaylistVideoInfo> orderedAvailable = new ArrayList<>();
        int skippedUnavailable = 0;
        for (String vid : uniqueScannedList) {
            PlaylistVideoInfo resolved = resolvedByVideoId.get(vid);
            if (resolved == null) {
                skippedUnavailable++;
            } else {
                orderedAvailable.add(resolved);
            }
        }

        PlaylistSnapshot snapshot = new PlaylistSnapshot(
                playlistId,
                playlistTitle,
                playlistDescription,
                playlistChannelTitle,
                privacyStatus,
                Math.max(totalReportedItems, uniqueScannedList.size()),
                truncated,
                skippedUnavailable,
                Collections.unmodifiableSet(scannedVideoIds),
                Collections.unmodifiableList(orderedAvailable)
        );

        if (useApiKey) {
            putPlaylistCacheEntry(cacheKey, snapshot, now);
        }
        return snapshot;
    }

    private void putPlaylistCacheEntry(String cacheKey, PlaylistSnapshot snapshot, Instant now) {
        playlistCache.entrySet().removeIf(e -> !e.getValue().expiresAt().isAfter(now));
        if (playlistCache.size() >= PLAYLIST_CACHE_MAX_ENTRIES) {
            String oldestKey = null;
            Instant oldestExpiry = null;
            for (Map.Entry<String, CachedPlaylistSnapshot> entry : playlistCache.entrySet()) {
                if (oldestExpiry == null || entry.getValue().expiresAt().isBefore(oldestExpiry)) {
                    oldestExpiry = entry.getValue().expiresAt();
                    oldestKey = entry.getKey();
                }
            }
            if (oldestKey != null) {
                playlistCache.remove(oldestKey);
            }
        }
        playlistCache.put(cacheKey, new CachedPlaylistSnapshot(snapshot, now.plus(PLAYLIST_CACHE_TTL)));
    }

    private JsonNode readYouTubeJson(URI uri, String bearerToken, Instant deadline) {
        if (Instant.now(clock).isAfter(deadline)) {
            throw youtubeUpstreamTimeout();
        }
        try {
            RestClient.RequestHeadersSpec<?> spec = restClient.get().uri(uri);
            if (bearerToken != null && !bearerToken.isBlank()) {
                spec = spec.headers(h -> h.setBearerAuth(bearerToken));
            }
            String body = spec.retrieve().body(String.class);
            return objectMapper.readTree(body != null && !body.isBlank() ? body : "{}");
        } catch (RestClientResponseException ex) {
            int code = ex.getStatusCode().value();
            String respBody = ex.getResponseBodyAsString();
            if (code == 403 && respBody != null
                    && (respBody.contains("quotaExceeded") || respBody.contains("dailyLimitExceeded"))) {
                log.warn("YouTube Data API daily quota exceeded");
                throw new ApiProblemException(
                        HttpStatus.SERVICE_UNAVAILABLE,
                        "youtube-quota-exceeded",
                        "Quota YouTube momentaneamente esaurita",
                        "La quota giornaliera di YouTube Data API è stata raggiunta. Riprova più tardi."
                );
            }
            if (code == 404) {
                return objectMapper.createObjectNode();
            }
            if ((code == 401 || code == 403) && bearerToken != null && !bearerToken.isBlank() && hasYouTubeApiKey()) {
                // Fallback automatico da OAuth scaduto/ristretto a YOUTUBE_API_KEY su playlist pubbliche/unlisted
                URI withKey = UriComponentsBuilder.fromUri(uri)
                        .replaceQueryParam("key", mediaProperties.youtubeApiKey())
                        .build(true)
                        .toUri();
                return readYouTubeJson(withKey, null, deadline);
            }
            log.warn("YouTube Data API error status={} type={}",
                    code, LogSanitizer.sanitizeText(ex.getClass().getSimpleName()));
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-upstream-error",
                    "Errore comunicazione con YouTube",
                    "YouTube ha risposto con un errore temporaneo (HTTP " + code + "). Riprova tra poco."
            );
        } catch (ResourceAccessException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof HttpTimeoutException || cause instanceof SocketTimeoutException) {
                throw youtubeUpstreamTimeout();
            }
            log.warn("YouTube Data API unreachable reason={}",
                    LogSanitizer.sanitizeText(ex.getClass().getSimpleName()));
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-upstream-unreachable",
                    "YouTube non raggiungibile",
                    "Impossibile contattare YouTube Data API in questo momento. Riprova."
            );
        } catch (ApiProblemException ex) {
            throw ex;
        } catch (Exception ex) {
            log.warn("Unexpected YouTube Data API parsing error reason={}",
                    LogSanitizer.sanitizeText(ex.getClass().getSimpleName()));
            throw new ApiProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "youtube-upstream-error",
                    "Risposta YouTube non valida",
                    "Impossibile leggere i dati della playlist da YouTube."
            );
        }
    }

    private ExistingVideoLookup loadExistingUserYouTubeVideos(UUID userId, List<String> videoIds) {
        if (videoIds == null || videoIds.isEmpty()) {
            return new ExistingVideoLookup(Map.of(), Set.of());
        }
        String placeholders = String.join(",", Collections.nCopies(videoIds.size(), "?"));
        List<Object> args = new ArrayList<>(videoIds.size() + 1);
        args.add(userId);
        args.addAll(videoIds);

        Map<String, UUID> activeByVid = new LinkedHashMap<>();
        Set<String> hiddenVids = new HashSet<>();
        jdbcTemplate.query(
                """
                SELECT id, youtube_video_id, hidden_at
                FROM documents
                WHERE user_id = ? AND youtube_video_id IN (%s)
                ORDER BY created_at ASC, id ASC
                """.formatted(placeholders),
                rs -> {
                    String vid = rs.getString("youtube_video_id");
                    if (vid == null) {
                        return;
                    }
                    if (rs.getTimestamp("hidden_at") != null) {
                        hiddenVids.add(vid);
                        activeByVid.remove(vid);
                    } else if (!hiddenVids.contains(vid)) {
                        activeByVid.putIfAbsent(vid, rs.getObject("id", UUID.class));
                    }
                },
                args.toArray()
        );
        return new ExistingVideoLookup(activeByVid, hiddenVids);
    }

    private Set<UUID> loadGroupedDocumentIdsForUser(UUID userId, List<UUID> docIds) {
        if (docIds == null || docIds.isEmpty()) {
            return Set.of();
        }
        String placeholders = String.join(",", Collections.nCopies(docIds.size(), "?"));
        List<Object> args = new ArrayList<>(docIds.size() + 1);
        args.add(userId);
        args.addAll(docIds);
        Set<UUID> grouped = new HashSet<>();
        jdbcTemplate.query(
                """
                SELECT DISTINCT sps.document_id
                FROM study_project_sources sps
                JOIN study_projects sp ON sp.id = sps.project_id AND sp.user_id = ?
                WHERE sps.grouped_in_project = TRUE AND sps.document_id IN (%s)
                """.formatted(placeholders),
                rs -> {
                    grouped.add(rs.getObject("document_id", UUID.class));
                },
                args.toArray()
        );
        return grouped;
    }

    private LibraryDtos.TagSummary findOrCreatePlaylistTagAndAttach(
            UUID userId,
            String rawTagName,
            List<UUID> documentIds,
            Timestamp nowTs
    ) {
        String cleanName = normalizePlaylistTagName(rawTagName);
        List<LibraryDtos.TagSummary> found = jdbcTemplate.query(
                "SELECT id, name FROM tags WHERE user_id = ? AND LOWER(name) = LOWER(?) LIMIT 1",
                (rs, rowNum) -> new LibraryDtos.TagSummary(rs.getObject("id", UUID.class), rs.getString("name")),
                userId,
                cleanName
        );
        LibraryDtos.TagSummary tag;
        if (!found.isEmpty()) {
            tag = found.getFirst();
        } else {
            UUID tagId = UUID.randomUUID();
            jdbcTemplate.update(
                    "INSERT INTO tags (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                    tagId,
                    userId,
                    cleanName,
                    nowTs,
                    nowTs
            );
            tag = new LibraryDtos.TagSummary(tagId, cleanName);
        }

        for (UUID docId : documentIds) {
            jdbcTemplate.update(
                    "INSERT INTO document_tags (document_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    docId,
                    tag.id()
            );
        }
        return tag;
    }

    private void deleteCoverKeysBestEffort(Set<String> keys) {
        if (keys == null || keys.isEmpty()) {
            return;
        }
        List<String> list = new ArrayList<>(keys);
        for (int start = 0; start < list.size(); start += 1000) {
            List<ObjectIdentifier> batch = list.subList(start, Math.min(start + 1000, list.size())).stream()
                    .map(k -> ObjectIdentifier.builder().key(k).build())
                    .toList();
            try {
                s3Client.deleteObjects(DeleteObjectsRequest.builder()
                        .bucket(storageProperties.bucket())
                        .delete(Delete.builder().objects(batch).quiet(true).build())
                        .build());
            } catch (Exception ex) {
                log.warn("S3 playlist cover cleanup warning count={} reason={}",
                        batch.size(), ex.getClass().getSimpleName());
            }
        }
    }

    private static String normalizePlaylistTagName(String raw) {
        if (raw == null) {
            return "Playlist YouTube";
        }
        String cleaned = raw.trim()
                .replaceAll("^#+\\s*", "")
                .replaceAll("\\s+", " ")
                .trim();
        if (cleaned.isEmpty()) {
            return "Playlist YouTube";
        }
        return truncate(cleaned, 80);
    }

    private static String normalizeOptionalText(String raw, int maxLen) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : truncate(trimmed, maxLen);
    }

    private static String normalizeProjectColor(String raw) {
        if (raw == null || raw.isBlank()) {
            return "ink";
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        if (!VALID_PROJECT_COLORS.contains(norm)) {
            throw new ApiProblemException(
                    HttpStatus.BAD_REQUEST,
                    "invalid-project-color",
                    "Colore non valido",
                    "Scegli un colore valido: ink, amber, green, blue oppure pink."
            );
        }
        return norm;
    }

    private static ApiProblemException playlistPrivateOrNotFound() {
        return new ApiProblemException(
                HttpStatus.NOT_FOUND,
                "playlist-private-or-not-found",
                "Playlist non trovata o privata",
                "Playlist non trovata oppure impostata come privata su YouTube. Sono supportate le playlist pubbliche e non in lista."
        );
    }

    private static ApiProblemException playlistNoAvailableVideos() {
        return new ApiProblemException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "playlist-no-available-videos",
                "Nessun video disponibile nella playlist",
                "Questa playlist non contiene video pubblici o non in lista disponibili per l'importazione."
        );
    }

    private static ApiProblemException projectSourcesLimitExceeded() {
        return new ApiProblemException(
                HttpStatus.BAD_REQUEST,
                "project-sources-limit-exceeded",
                "Limite sorgenti progetto superato",
                "Un progetto può contenere al massimo " + MAX_PROJECT_SOURCES + " sorgenti."
        );
    }

    private static ApiProblemException youtubeUpstreamTimeout() {
        return new ApiProblemException(
                HttpStatus.GATEWAY_TIMEOUT,
                "youtube-upstream-timeout",
                "Timeout comunicazione con YouTube",
                "YouTube non ha risposto entro il tempo massimo. Riprova tra qualche istante."
        );
    }
}
