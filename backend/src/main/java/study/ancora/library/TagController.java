package study.ancora.library;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import study.ancora.common.security.CurrentUser;

@RestController
@Profile("!worker")
@RequestMapping("/api/v1/tags")
@Tag(name = "Tags", description = "Gestione dei tag personali per organizzare la libreria (F-14)")
public class TagController {

    private final TagService tagService;

    public TagController(TagService tagService) {
        this.tagService = tagService;
    }

    @GetMapping
    @Operation(summary = "Elenca i tag dell'utente con il numero di contenuti associati (F-14)")
    public List<LibraryDtos.TagResponse> getTags() {
        return tagService.listTags(CurrentUser.requireUserId());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Crea un nuovo tag personale (F-14)")
    public LibraryDtos.TagResponse createNewTag(
            @Valid @RequestBody LibraryDtos.CreateOrUpdateTagRequest body
    ) {
        return tagService.createTag(CurrentUser.requireUserId(), body);
    }

    @PatchMapping("/{id}")
    @Operation(summary = "Rinomina un tag personale (F-14)")
    public LibraryDtos.TagResponse updateTag(
            @PathVariable UUID id,
            @Valid @RequestBody LibraryDtos.CreateOrUpdateTagRequest body
    ) {
        return tagService.renameTag(CurrentUser.requireUserId(), id, body);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Elimina un tag personale (F-14)")
    public void removeTag(@PathVariable UUID id) {
        tagService.deleteTag(CurrentUser.requireUserId(), id);
    }
}
