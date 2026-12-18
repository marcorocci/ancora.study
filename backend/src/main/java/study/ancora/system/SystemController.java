package study.ancora.system;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Clock;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import study.ancora.account.GitHubOAuthProperties;
import study.ancora.account.GoogleOAuthProperties;
import study.ancora.account.GuestSandboxProperties;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/system")
@Tag(name = "System", description = "Informazioni pubbliche di stato e configurazione dell'istanza")
public class SystemController {

    private final AppProperties appProperties;
    private final GoogleOAuthProperties googleProperties;
    private final GitHubOAuthProperties githubProperties;
    private final GuestSandboxProperties guestSandboxProperties;
    private final Environment environment;
    private final Clock clock;

    public SystemController(
            AppProperties appProperties,
            GoogleOAuthProperties googleProperties,
            GitHubOAuthProperties githubProperties,
            GuestSandboxProperties guestSandboxProperties,
            Environment environment,
            Clock clock
    ) {
        this.appProperties = appProperties;
        this.googleProperties = googleProperties;
        this.githubProperties = githubProperties;
        this.guestSandboxProperties = guestSandboxProperties;
        this.environment = environment;
        this.clock = clock;
    }

    @GetMapping("/status")
    @Operation(
            summary = "Stato e metadati pubblici dell'istanza",
            description = "Restituisce versione, profili attivi, supporto Google/GitHub OAuth, stato sandbox demo e lingue (F-06, F-09, F-67, NF-32, NF-41)."
    )
    public SystemStatusResponse status() {
        String[] activeProfiles = environment.getActiveProfiles();
        List<String> profiles = activeProfiles.length > 0
                ? Arrays.asList(activeProfiles)
                : Arrays.asList(environment.getDefaultProfiles());

        return new SystemStatusResponse(
                "ancora",
                appProperties.version(),
                appProperties.environment(),
                profiles,
                appProperties.supportedLocales(),
                googleProperties.isConfigured(),
                githubProperties.isConfigured(),
                guestSandboxProperties.enabled(),
                Instant.now(clock)
        );
    }
}
