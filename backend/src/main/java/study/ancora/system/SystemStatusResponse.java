package study.ancora.system;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

@Schema(description = "Stato operativo pubblico dell'istanza Ancora")
public record SystemStatusResponse(
        @Schema(description = "Nome dell'applicazione", example = "ancora")
        String application,
        @Schema(description = "Versione distribuita", example = "0.1.0-SNAPSHOT")
        String version,
        @Schema(description = "Ambiente corrente", example = "production")
        String environment,
        @Schema(description = "Profili Spring attivi", example = "[\"api\"]")
        List<String> profiles,
        @Schema(description = "Lingue dell'interfaccia supportate (NF-32)", example = "[\"it\", \"en\"]")
        List<String> supportedLocales,
        @Schema(description = "Indica se l'accesso con Google è configurato (F-06)")
        boolean googleOAuthEnabled,
        @Schema(description = "Indica se l'accesso con GitHub è configurato (F-09)")
        boolean githubOAuthEnabled,
        @Schema(description = "Indica se la sandbox demo ospite senza account è attiva (F-67)")
        boolean guestDemoEnabled,
        @Schema(description = "Timestamp UTC del server")
        Instant serverTime
) {
}
