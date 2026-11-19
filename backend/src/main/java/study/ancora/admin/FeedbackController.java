package study.ancora.admin;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/feedback")
@Tag(name = "Feedback", description = "Segnalazione di un problema con screenshot facoltativo (F-63)")
public class FeedbackController {

    private final FeedbackService feedbackService;

    public FeedbackController(FeedbackService feedbackService) {
        this.feedbackService = feedbackService;
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Invia una segnalazione problema in JSON (con screenshot opzionale in base64, F-63)")
    public AdminDtos.FeedbackResponse submitJson(
            @Valid @RequestBody AdminDtos.CreateFeedbackJsonRequest request,
            HttpServletRequest servletReq
    ) {
        return feedbackService.submitJson(
                CurrentUser.requireUserId(),
                request,
                servletReq.getHeader(HttpHeaders.USER_AGENT)
        );
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Invia una segnalazione problema in multipart/form-data con file screenshot opzionale (F-63)")
    public AdminDtos.FeedbackResponse submitMultipart(
            @RequestParam(name = "category", required = false) String category,
            @RequestParam(name = "body") String body,
            @RequestParam(name = "page", required = false) String page,
            @RequestParam(name = "platform", required = false) String platform,
            @RequestPart(name = "screenshot", required = false) MultipartFile screenshot,
            HttpServletRequest servletReq
    ) {
        return feedbackService.submitMultipart(
                CurrentUser.requireUserId(),
                category,
                body,
                page,
                platform,
                servletReq.getHeader(HttpHeaders.USER_AGENT),
                screenshot
        );
    }
}
