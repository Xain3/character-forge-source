# Model instructions

Keep one JSON file per feature. Group instructions that compose a single request
in the same file so a reviewer can read them together. A future image generation
feature could use `image_generation.json` with its own sections. Only extract
shared text when multiple features need the same wording and should change together.

## How the wand builds its system message

Edit the `assembly` block at the top of [assistance.json](assistance.json).
The default settings join the selected fragments with a single space.

```json
{
  "assembly": {
    "order": ["targets", "operations", "inspiration", "output"],
    "separator": " "
  }
}
```

To lead with the task and separate the sections into paragraphs, change just
these two values in the existing block.

```json
{
  "order": ["operations", "targets", "inspiration", "output"],
  "separator": "\n\n"
}
```

Each of the four names must appear exactly once. Only the array determines
the order. Moving keys around in the JSON object has no effect. The separator
must be a nonempty string and appears only between included fragments.

### How each fragment is selected

| Section | Selection |
| --- | --- |
| `targets` | Request `kind` selects `description`, `personality`, `image` (card prompt), `edit` (image edit request), or `shared` (reusable instructions). |
| `operations` | Add selects `add`. Otherwise, a nonblank draft selects `edit` and an empty draft selects `generate`. Replace sends an empty draft, so it shares the Generate wording. |
| `inspiration` | Included once when any text references or an image are selected. Otherwise skipped, including its separator. |
| `output` | Always included to describe the input and required response format. |

With the default order, generating a personality from a physical description uses
`targets.personality` → `operations.generate` → `inspiration` → `output`.
Editing a card prompt without references uses
`targets.image` → `operations.edit` → `output`.

The catalog holds literal text. User drafts, steering and references go into
the separate user message. Changing the assembly order only affects the system message.

### Making changes

- **Wording, order or spacing** — edit the JSON. Instruction strings must contain nonblank text.
- **New sections or conditions** — update `_assistance_prompts()` to validate the catalog and `system_instruction()` to select the new text in [prompt_suggestions.py](../services/prompt_suggestions.py). Cover both inclusion and omission in the prompt tests.
- **Preview without a provider** — run the following from the repository root. Change the sample request to exercise another field or operation.

```bash
cd backend
../.venv/bin/python - <<'PY'
from app.domain import PromptSuggestionIn
from app.services.prompt_suggestions import system_instruction

request = PromptSuggestionIn(
    kind="personality", operation="generate", prompt="",
    references=[{"field": "description", "text": "A warrior in battered plate armour."}],
)
print(system_instruction(request))
PY
```

The API validates and caches the catalog on first use. Restart the API after
editing. For Docker, rebuild the image and recreate the container.
