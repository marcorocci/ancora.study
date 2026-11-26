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
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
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
import study.ancora.library.DocumentEntity;
import study.ancora.library.DocumentRepository;
import study.ancora.library.LibraryDtos;
import study.ancora.library.LibraryProperties;
import study.ancora.library.pipeline.CoverWebpGenerator;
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
    private final CoverWebpGenerator coverGenerator;
    private final TokenHasher tokenHasher;
    private final EncryptionService encryptionService;
    private final S3Client s3Client;
    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final RestClient restClient;
    private final HttpClient httpClient;
    private final Clock clock;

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
            CoverWebpGenerator coverGenerator,
            TokenHasher tokenHasher,
            EncryptionService encryptionService,
            S3Client s3Client,
            JdbcTemplate jdbcTemplate,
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
        this.coverGenerator = coverGenerator;
        this.tokenHasher = tokenHasher;
        this.encryptionService = encryptionService;
        this.s3Client = s3Client;
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
        this.restClient = restClientBuilder.build();
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(12))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public MediaDtos.YouTubeStatusResponse getStatus(UUID userId) {
        OAuthAccountEntity oauth = oauthRepository.findFirstByUserIdAndProvider(userId, "google").orElse(null);
        boolean connected = oauth != null
                && oauth.getScopes() != null
                && oauth.getScopes().contains("youtube")
                && oauth.getRefreshTokenCiphertext() != null;
        return new MediaDtos.YouTubeStatusResponse(
                connected,
                connected ? oauth.getYoutubeChannelId() : null,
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

        OAuthAccountEntity oauth = oauthRepository.findFirstByUserIdAndProvider(sessionUserId, "google")
                .orElseGet(() -> {
                    OAuthAccountEntity created = new OAuthAccountEntity();
                    created.setId(UUID.randomUUID());
                    created.setUserId(sessionUserId);
                    created.setProvider("google");
                    created.setSubject("yt-" + sessionUserId);
                    created.setEmail(user.getEmail());
                    created.setCreatedAt(now);
                    return created;
                });

        oauth.setScopes(YOUTUBE_SCOPES);
        oauth.setRefreshTokenCiphertext(encrypted.ciphertext());
        oauth.setNonce(encrypted.nonce());
        oauth.setYoutubeChannelId(channel.channelId());
        oauth.setYoutubeChannelTitle(channel.channelTitle());
        oauth.setUpdatedAt(now);
        oauthRepository.save(oauth);
        log.info("Connected YouTube channel via incremental OAuth userId={}", sessionUserId);
    }

    @Transactional
    public void disconnectYouTube(UUID userId) {
        OAuthAccountEntity oauth = oauthRepository.findFirstByUserIdAndProvider(userId, "google").orElse(null);
        if (oauth == null) {
            return;
        }

        if (oauth.getRefreshTokenCiphertext() != null && oauth.getNonce() != null) {
            String plainRefresh = encryptionService.decrypt(oauth.getRefreshTokenCiphertext(), oauth.getNonce());
            revokeTokenAtGoogle(plainRefresh);
        }

        oauth.setRefreshTokenCiphertext(null);
        oauth.setNonce(null);
        oauth.setYoutubeChannelId(null);
        oauth.setYoutubeChannelTitle(null);
        oauth.setScopes("openid email profile");
        oauth.setUpdatedAt(Instant.now(clock));

        if (oauth.getSubject() != null && oauth.getSubject().startsWith("yt-")) {
            oauthRepository.delete(oauth);
        } else {
            oauthRepository.save(oauth);
        }
        log.info("Disconnected YouTube channel and revoked OAuth token userId={}", userId);
    }

    @Transactional
    public LibraryDtos.DocumentResponse addYouTubeVideo(UUID userId, MediaDtos.AddYouTubeRequest request) {
        accountService.requireVerifiedEmail(userId);
        String videoId = TranscriptParser.extractYouTubeVideoId(request.url())
                .orElseThrow(() -> new ApiProblemException(
                        HttpStatus.BAD_REQUEST,
                        "invalid-youtube-url",
                        "Link YouTube non valido",
                        "Incolla un indirizzo YouTube valido (es. https://www.youtube.com/watch?v=...)."
                ));

        OAuthAccountEntity oauth = oauthRepository.findFirstByUserIdAndProvider(userId, "google").orElse(null);
        String userAccessToken = refreshYouTubeAccessTokenIfConnected(oauth);

        YouTubeVideoMetadata meta = fetchYouTubeMetadata(videoId, userAccessToken, request.title());
        Instant now = Instant.now(clock);

        byte[] coverWebp = coverGenerator.toWebpCover(null, meta.title(), meta.channelTitle(), "youtube");
        UUID docId = UUID.randomUUID();
        String coverKey = "users/" + userId + "/documents/" + docId + "/cover.webp";
        s3Client.putObject(
                PutObjectRequest.builder()
                        .bucket(storageProperties.bucket())
                        .key(coverKey)
                        .contentType("image/webp")
                        .build(),
                RequestBody.fromBytes(coverWebp)
        );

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

        List<TranscriptParser.ParsedChapter> chapters = TranscriptParser.parseDescriptionChapters(meta.description());
        if (!chapters.isEmpty()) {
            chapterService.saveYouTubeChapters(userId, docId, chapters, meta.durationMs());
        }

        // F-71: Se il video appartiene al canale collegato dell'utente, scarica i sottotitoli ufficiali via API
        if (userAccessToken != null
                && oauth != null
                && oauth.getYoutubeChannelId() != null
                && oauth.getYoutubeChannelId().equals(meta.channelId())) {
            String captionVtt = downloadOwnVideoCaptionsOrNull(videoId, userAccessToken);
            if (captionVtt != null && !captionVtt.isBlank()) {
                List<TranscriptParser.ParsedSegment> parsed =
                        TranscriptParser.parse("auto", captionVtt, meta.durationMs());
                transcriptService.saveParsedSegments(doc, parsed, "youtube_oauth");
            }
        }

        DocumentEntity saved = documentRepository.findById(docId).orElse(doc);
        return LibraryDtos.DocumentResponse.fromEntity(saved, List.of());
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

    private String refreshYouTubeAccessTokenIfConnected(OAuthAccountEntity oauth) {
        if (oauth == null
                || oauth.getRefreshTokenCiphertext() == null
                || oauth.getNonce() == null
                || oauth.getScopes() == null
                || !oauth.getScopes().contains("youtube")
                || !googleProperties.isConfigured()) {
            return null;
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
            return res != null ? res.accessToken() : null;
        } catch (Exception ex) {
            log.warn("Could not refresh YouTube OAuth token: {}", ex.getClass().getSimpleName());
            return null;
        }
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
                String id = first.path("id").asText("mine");
                String title = first.path("snippet").path("title").asText("Canale YouTube");
                return new ChannelInfo(id, title);
            }
        } catch (Exception ignored) {
        }
        return new ChannelInfo("mine", "Canale YouTube");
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
                    durationMs = TranscriptParser.parseIso8601DurationMs(
                            v.path("contentDetails").path("duration").asText(null)
                    );
                    return new YouTubeVideoMetadata(title, channelId, channelTitle, description, durationMs);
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

        return new YouTubeVideoMetadata(title, channelId, channelTitle, description, durationMs);
    }

    private String downloadOwnVideoCaptionsOrNull(String videoId, String accessToken) {
        try {
            String listUrl = trimSlash(mediaProperties.youtubeApiBaseUrl())
                    + "/captions?part=snippet&videoId=" + videoId;
            String listBody = restClient.get()
                    .uri(listUrl)
                    .headers(h -> h.setBearerAuth(accessToken))
                    .retrieve()
                    .body(String.class);
            JsonNode root = objectMapper.readTree(listBody != null ? listBody : "{}");
            JsonNode items = root.path("items");
            if (!items.isArray() || items.isEmpty()) {
                return null;
            }
            String captionId = items.get(0).path("id").asText("");
            if (captionId.isEmpty()) {
                return null;
            }
            String downloadUrl = trimSlash(mediaProperties.youtubeApiBaseUrl())
                    + "/captions/" + captionId + "?tfmt=vtt";
            return restClient.get()
                    .uri(downloadUrl)
                    .headers(h -> h.setBearerAuth(accessToken))
                    .retrieve()
                    .body(String.class);
        } catch (Exception ex) {
            log.warn("Official YouTube captions download skipped videoId={}: {}",
                    videoId, ex.getClass().getSimpleName());
            return null;
        }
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
            Long durationMs
    ) {
    }
}
