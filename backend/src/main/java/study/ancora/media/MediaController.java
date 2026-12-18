package study.ancora.media;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.account.GuestGuard;
import study.ancora.common.security.CurrentUser;
import study.ancora.library.LibraryDtos;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/media")
@Tag(name = "AncoraMedia", description = "Video, audio, trascrizioni sincronizzate e capitoli (F-70..F-80)")
public class MediaController {

    private final YouTubeIntegrationService youtubeService;
    private final MediaTranscriptService transcriptService;
    private final MediaTranscriptionService transcriptionService;
    private final MediaChapterService chapterService;
    private final GuestGuard guestGuard;

    public MediaController(
            YouTubeIntegrationService youtubeService,
            MediaTranscriptService transcriptService,
            MediaTranscriptionService transcriptionService,
            MediaChapterService chapterService,
            GuestGuard guestGuard
    ) {
        this.youtubeService = youtubeService;
        this.transcriptService = transcriptService;
        this.transcriptionService = transcriptionService;
        this.chapterService = chapterService;
        this.guestGuard = guestGuard;
    }

    @PostMapping("/youtube")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Aggiunge un video YouTube e scarica i sottotitoli ufficiali se del canale utente (F-70, F-71)")
    public LibraryDtos.DocumentResponse addYouTube(@Valid @RequestBody MediaDtos.AddYouTubeRequest request) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return youtubeService.addYouTubeVideo(userId, request);
    }

    @PostMapping("/youtube/playlist/preview")
    @Operation(summary = "Anteprima senza scritture di una playlist YouTube pubblica o non in lista (F-180, F-184)")
    public MediaDtos.YouTubePlaylistPreviewResponse previewYouTubePlaylist(
            @Valid @RequestBody MediaDtos.PreviewYouTubePlaylistRequest request
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return youtubeService.previewYouTubePlaylist(userId, request);
    }

    @PostMapping("/youtube/playlist/import")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Importa selettivamente fino a 100 video da una playlist YouTube in un Progetto o in Libreria (F-181, F-182, F-184)")
    public MediaDtos.YouTubePlaylistImportResponse importYouTubePlaylist(
            @Valid @RequestBody MediaDtos.ImportYouTubePlaylistRequest request
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return youtubeService.importYouTubePlaylist(userId, request);
    }

    @PostMapping("/url")
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Importa un file video o audio da link diretto verificando i limiti (F-72)")
    public LibraryDtos.DocumentResponse importDirectUrl(@Valid @RequestBody MediaDtos.ImportMediaUrlRequest request) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return youtubeService.importDirectMediaUrl(userId, request);
    }

    @PostMapping("/{id}/transcript")
    @Operation(summary = "Salva trascrizione incollata o sottotitoli .srt/.vtt/.sbv (F-71, F-73)")
    public MediaDtos.TranscriptWindowResponse saveTranscript(
            @PathVariable UUID id,
            @Valid @RequestBody MediaDtos.UploadTranscriptRequest request
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return transcriptService.uploadManualOrSubtitleTranscript(userId, id, request);
    }

    @PostMapping("/{id}/transcript/youtube")
    @Operation(summary = "Scarica o ritenta i sottotitoli ufficiali YouTube per un video del proprio canale (F-71, F-79, NF-14)")
    public MediaDtos.TranscriptWindowResponse syncYouTubeTranscript(@PathVariable UUID id) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return youtubeService.syncYouTubeVideoCaptions(userId, id);
    }

    @GetMapping("/{id}/transcript")
    @Operation(summary = "Legge i segmenti della trascrizione a blocchi di minutaggio (F-76, NF-24)")
    public MediaDtos.TranscriptWindowResponse getTranscriptWindow(
            @PathVariable UUID id,
            @RequestParam(required = false) Long fromMs,
            @RequestParam(required = false) Long toMs,
            @RequestParam(required = false) Integer limit
    ) {
        return transcriptService.getTranscriptWindow(CurrentUser.requireUserId(), id, fromMs, toMs, limit);
    }

    @GetMapping("/{id}/transcript/search")
    @Operation(summary = "Cerca parole o frasi nell'intera trascrizione del video o audio (F-76, NF-12, NF-34, ADR 0012)")
    public MediaDtos.TranscriptSearchResponse searchTranscript(
            @PathVariable UUID id,
            @RequestParam(name = "q", required = false) String q
    ) {
        return transcriptService.searchTranscriptSegments(CurrentUser.requireUserId(), id, q);
    }

    @PostMapping("/{id}/transcribe")
    @Operation(summary = "Stima costo (dryRun=true) o avvia trascrizione automatica con gpt-transcribe (F-74, F-75, NF-13)")
    public ResponseEntity<MediaDtos.TranscribeResponse> transcribe(
            @PathVariable UUID id,
            @RequestParam(defaultValue = "false") boolean dryRun,
            @RequestBody(required = false) MediaDtos.TranscribeRequest request
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        MediaDtos.TranscribeResponse res = transcriptionService.requestOrEstimateTranscription(
                userId, id, dryRun, request);
        HttpStatus status = dryRun ? HttpStatus.OK : HttpStatus.ACCEPTED;
        return ResponseEntity.status(status).body(res);
    }

    @GetMapping("/{id}/chapters")
    @Operation(summary = "Elenco dei capitoli del video o audio (F-79)")
    public MediaDtos.MediaChaptersResponse listChapters(@PathVariable UUID id) {
        return chapterService.listChapters(CurrentUser.requireUserId(), id);
    }

    @PostMapping("/{id}/chapters/suggest")
    @Operation(summary = "Propone i capitoli e i riassunti con l'AI a partire dalla trascrizione (F-79)")
    public MediaDtos.MediaChaptersResponse suggestChapters(
            @PathVariable UUID id,
            @RequestBody(required = false) MediaDtos.SuggestChaptersRequest request
    ) {
        UUID userId = CurrentUser.requireUserId();
        guestGuard.requireNonGuest(userId);
        return chapterService.suggestChaptersWithAi(userId, id, request);
    }

    @GetMapping("/{id}/content")
    @Operation(summary = "Redirect 302 o JSON con URL firmato, dimensione ed ETag per original, low (480p) o audio (Opus) (F-77, F-80, F-140, NF-05, NF-27)")
    public ResponseEntity<?> getMediaVariantContent(
            @PathVariable UUID id,
            @RequestParam(defaultValue = "low") String variant,
            @RequestParam(defaultValue = "true") boolean redirect,
            @RequestParam(name = "intent", required = false) String intent
    ) {
        boolean recordOpen = !"offline".equalsIgnoreCase(intent);
        MediaDtos.SignedMediaVariantResponse signed =
                transcriptService.resolveSignedMediaVariant(CurrentUser.requireUserId(), id, variant, recordOpen);
        if (redirect) {
            return ResponseEntity.status(HttpStatus.FOUND)
                    .header(HttpHeaders.LOCATION, URI.create(signed.url()).toASCIIString())
                    .build();
        }
        return ResponseEntity.ok(signed);
    }
}
