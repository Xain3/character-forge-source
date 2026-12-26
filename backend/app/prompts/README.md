# Model instructions

Keep one JSON file per feature. Group instructions that compose a single request
in the same file so a reviewer can read them together. A future image generation
feature could use `image_generation.json` with its own sections. Only extract
shared text when multiple features need the same wording and should change together.

## Prompt assistance

[assistance.json](assistance.json) supplies the wand's system message.
[system_instruction()](../services/prompt_suggestions.py) joins these parts in order.

| Section | Selection |
| --- | --- |
| `targets` | One entry for the destination field. Here `edit` means an image edit request. |
| `operations` | Generate and Replace use `generate`. Edit uses `edit` to revise a draft. Add uses `add` for the continuation that the backend appends. |
| `inspiration` | Included when the user selects text references or an image. |
| `output` | Always included to describe the input and required response format. |

Edit the string values to change wording. Keep the keys stable unless updating
the corresponding backend logic. Each value must contain nonblank text.
The service loads and validates the catalog on first use and caches it for
the process lifetime. Restart the API after editing. Rebuild the image for Docker.

Keep user drafts, steering and reference content in the separate user message.
The catalog contains literal text and does not expand template variables.
