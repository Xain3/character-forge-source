# Character Forge

[![Community License 1.0](https://img.shields.io/badge/license-Community%201.0-blue)](LICENSE.md)

A local FastAPI + React studio for tabletop character variations, expressions, equipment, portraits, tokens, and 2D miniature artwork. Supports OpenAI Images, Google Gemini and Nano Banana, and imported ComfyUI API workflows, including Flux. No credentials are shipped or required to start the application.

The app is currently usable but is not optimised for mobile. Mobile responsiveness and usability will be improved in a later follow-up; see [issue #27](https://github.com/Xain3/character-forge-source/issues/27).

## License and commercial use

Character Forge is source-available and free to run and modify privately for personal use or inside a commercial studio. The [Community License 1.0](LICENSE.md) governs these permissions.

- **Selling artwork** is allowed. You can deliver commissions or sell tokens and portraits without paying Character Forge royalties. Check the rights in your references and the terms of your models and providers first.
- **Sharing the application** requires separate written permission outside the license's limited exceptions. This includes distributing a renamed build, publishing a standalone fork or offering a hosted generator or API, even for free.
- **Commercial licensing** is available by arrangement. [Email Andrea Pandolfo](mailto:andrea.pandolfo@gmail.com) for private inquiries or [ask a general licensing question publicly](https://github.com/Xain3/character-forge-source/issues/new?template=licensing.yml).

## Contributing

Most of Character Forge was built with AI assistance. We welcome everything from
small AI-assisted edits to entire features written by coding agents. Review what
you submit and briefly [describe what AI contributed](CONTRIBUTING.md#ai-use-and-disclosure)
in your pull request.

Bug reports, feature requests and discussions are welcome without paperwork.
To propose a change, fork the [official repository](https://github.com/Xain3/character-forge-source).
External contributors sign the [Contributor License Agreement](CLA.md) once per pull request, publicly or by [private email](mailto:andrea.pandolfo@gmail.com).
You keep ownership and allow the project owner to relicense your contribution, including in paid, closed-source editions.

Follow the [contribution checklist](CONTRIBUTING.md) for third-party materials, AI disclosures and employer or client permissions.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/) for commit subjects: `type(scope): description`, with an optional scope. Common types include `feat`, `fix`, `docs`, `test`, `refactor`, `build`, `ci`, and `chore`. Describe breaking changes with `!` after the type or scope and explain them in the commit body or a `BREAKING CHANGE:` footer. For example: `feat(models): add model aliases`.

## Run locally

Requires Python 3.12+ and Node.js 20.19+.

For a fresh checkout or worktree, first install dependencies into that
checkout/worktree:

```bash
make worktree-setup
```

This creates the checkout’s own `.venv` and `frontend/node_modules`; it does not
reuse or replace environments in another checkout. Choose one command to
start the API and generation worker together:

```bash
make start        # Use the existing frontend build
make start-build  # Build the frontend, including when dependencies were just installed
```

Both commands migrate the database, wait for the API to become ready, then launch the worker. Logs appear in the same terminal. Ctrl+C or SIGTERM stops both processes; if either exits unexpectedly, the launcher stops the other and returns an error. Stop any separately running API and worker before using these commands. Starting the worker processes any queued runs, which may incur provider charges.

Developer mode is off by default. Set `CHARFORGE_DEVELOPER_MODE=true` in the
environment or root `.env.local` to enable it; use `false` to disable it.
`make start`, `make start-build`, and `make build` also accept
`DEVELOPER_MODE=true` or `DEVELOPER_MODE=false`. The launcher flags
`--developer-mode` and `--no-developer-mode` take precedence over exported
environment variables, which take precedence over `.env.local`. Values accept
`true`/`false`, `yes`/`no`, `on`/`off`, or `1`/`0`. The interface displays a
developer mode indicator when enabled by the backend; changing the mode requires
restarting the backend.
When enabled, the header's gold wrench opens Developer tools, which provide a
toggle for seeding 10 reusable sample characters and permanently removing those
seeded characters and their project data. Their original profiles and starter
cards are stored in `backend/app/developer_sample_characters.json`.

On Linux, run `make stop` from another terminal to stop this checkout's launcher, API, worker, and Vite frontend development server, including separately launched processes. It sends SIGTERM and waits up to 15 seconds; it reports a failure if a process does not exit. It only targets processes owned by the current user with the documented commands and working directories, not containers or unrelated processes. Do not start new instances while stopping. Stopping a worker can interrupt generation; a provider may continue processing or charge for an already submitted request.

The launcher is `common/scripts/studio.py`; for custom options, run `.venv/bin/python common/scripts/studio.py --with-worker --skip-build --port 8002`. Omit `--skip-build` to build first. `--env-file` is shared by the supervised API and worker, with exported environment variables taking precedence.

The original separate-terminal commands remain available:

```bash
uv sync
cd frontend
npm ci
npm run build
cd ../backend
../.venv/bin/alembic upgrade head
../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

For separately run development processes, set `CHARFORGE_DEVELOPER_MODE=true`
in the backend process environment before launching Uvicorn (or set it to
`false` to explicitly disable the mode), for example:

```bash
CHARFORGE_DEVELOPER_MODE=true ../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The frontend reads the active mode from that backend; setting a frontend-only
variable does not enable it.

In a second terminal, from `backend/`:

```bash
../.venv/bin/python -m app.worker
```

Alternatively, run `make run` from the project root to start the worker.

Open <http://127.0.0.1:8000>. Interactive API documentation is at `/docs`.

Alternatively, run `make build` or `.venv/bin/python common/scripts/studio.py` to build the frontend, migrate the database, and start the backend. The script resolves host and port in this order: `--host=...` and `--port=...` flags, exported `CHARFORGE_DEFAULT_HOST` and `CHARFORGE_DEFAULT_PORT`, then those same variables in the root `.env.local`. Unset or empty selected values fall back to `127.0.0.1` and `8000`. For example, set `CHARFORGE_DEFAULT_PORT=8002` in `.env.local` if port 8000 is occupied. `make build` keeps the backend running, so start the worker with `make run` in a separate terminal rather than chaining the commands with `&&`. Binding to a non-loopback address can expose this unauthenticated application to other machines.

For frontend development, run `npm run dev` in `frontend/`; its `/api` proxy connects to port 8000. Restart FastAPI after a production frontend build if it was started before `dist/` existed.

### Worktrees

Run `make worktree-setup` in each worktree to install Python and frontend
dependencies from its lockfiles. Run it again after changing dependencies or
switching to a branch with different lockfiles. The command replaces old
`.venv` and `frontend/node_modules` symlinks with local installations, without
changing their targets. `npm ci` replaces the worktree's installed Node packages.

In WSL, activate a Linux Node.js installation in the shell before running
setup or tests. For example, with nvm: `export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"`,
`. "$NVM_DIR/nvm.sh"`, then `nvm use 20.19.6` (or select another installed
Node.js version meeting the requirement above). Worktree dependencies do not
include the Node.js runtime; Windows npm on PATH cannot reliably run tests from
a WSL directory.

If the repository's `.githooks` directory is configured as Git's hooks path and
`charforge.worktreeSource` names the source checkout, the checkout hook copies
missing `.env.local` and `.env.gcloud` files from that checkout and reminds you
to run setup. It also assigns a port to the worktree in `.env.local`, replacing
any existing `CHARFORGE_DEFAULT_PORT` on its first assignment. Assignments are
shared between worktrees, avoid configured and currently occupied ports, and
remain stable on later checkouts. When a worktree is removed, its assignment is
released on the next checkout hook invocation. An explicitly exported port or
`--port` still overrides the assignment. A port can become occupied after it is
assigned; if startup fails, choose another port explicitly. The hook refuses to
modify a symlinked `.env.local` and reports assignment errors as warnings.

The hook requires `python3` and does not install dependencies. These settings
are local Git configuration; copying the environment files can include
credentials.

## Theme colors

Shared theme colors are defined in `:root` in
[`frontend/src/styles/palette.css`](frontend/src/styles/palette.css), imported by
[`frontend/src/styles/style.css`](frontend/src/styles/style.css), in two layers:

- `--palette-*` primitives contain literal colors, grouped into charcoal, gold,
  sand, coral, sage, and translucent shades. Shade numbers increase toward darker
  colors; they identify the existing shades, not a standardized color scale.
- `--color-*` semantic tokens reference those primitives for interface roles
  such as surfaces, text, borders, and status colors. Component styles should
  use semantic tokens rather than primitives.

Change a primitive to update every semantic token referencing that shade, or
remap a semantic token to change only that role. Component-specific colors that
have not been tokenized remain in their stylesheets.

## Localization

The frontend interface uses i18next. Catalogs are grouped by language under
`frontend/src/locales/`, using language-neutral filenames. The English interface
catalog files are `interface.json`, `workspace.json`, and `components.json` in
`frontend/src/locales/en/`;
components use `useTranslation` with
the instance in `frontend/src/i18n/i18n.ts`. Use complete messages with named
interpolation and i18next plural forms for new interface text, including
accessible labels and errors displayed to users. Frontend console and log
messages use the separate `frontend/src/i18n/diagnosticsI18n.ts` instance and
`frontend/src/locales/en/diagnostics.json` catalog. Interface and frontend
diagnostic languages are stored independently in the browser and take effect
immediately.
Backend-generated errors and messages remain in the backend language even when
displayed by the interface. English is the only shipped interface locale;
missing interface translations fall back to English. Dates, numbers and lists
use the selected interface locale through the helpers in `frontend/src/i18n/i18n.ts`.
Frontend-generated failures use interface messages; arbitrary backend/provider
error details are displayed verbatim, never interpreted as translation keys.
Store frontend failures as `InterfaceError(key, values)` and render them with
`interfaceError` so an existing alert updates when the interface locale changes.
For rich-text messages, pass user-authored content as React text children in
named components, not as values interpolated into parsed translation markup.

Intentionally untranslated content includes user-authored names, tags, aliases,
instructions and prompts; built-in generation prompts; saved request snapshots;
model IDs and product names; file formats, workflow node IDs/class names and
custom parameter names; and external/provider descriptions and run messages.
Browser-native file pickers and form-validation messages follow the browser/OS locale.
Known application-controlled catalog parameter descriptions and status labels
are mapped explicitly to interface messages. Unknown metadata stays verbatim.
Backend messages currently remain as supplied (backend localization is not yet
implemented); a missing/unreadable error detail uses an English-fallback
interface error. Changing the interface language does not change backend or
diagnostic preferences, prompts, request payloads or saved data.

Configure `backend_language` and the default `frontend_language` in
`common/config/config.json`; see `common/config/config.example.json`. If the
file is absent both default to English. A browser's interface-language choice
overrides the configured frontend default. The backend language is not editable
through the interface or studio settings API. Restart both the API and worker
after changing the file. Set `CHARFORGE_CONFIG_PATH` to an absolute path or a
path relative to the project root to use a different file; an explicitly
specified missing file or an invalid configuration stops startup.
For containers, mount a config file into both services and set
`CHARFORGE_CONFIG_PATH` to its container path. Backend localization itself is
not yet implemented.

## Credentials and model configuration

Configure `OPENAI_API_KEY` in the backend environment or an ignored `.env.local` in the repository root. Never put keys in frontend code, chat, commits, or browser forms. The one exception is the write-only advanced provider setup page described below. See `.env.example` for the supported variables.

For a local model server or a custom OpenAI-compatible API, use **Studio settings → Advanced providers → Set up providers**. See [Local and custom API providers](docs/custom-providers.md) for supported requests, network rules, Docker restrictions, key storage and troubleshooting.

Use **Studio settings → Models** to choose a writing model, the provider for new cards, default OpenAI and Google image models and a default imported ComfyUI workflow. Save to apply these settings across projects. **Follow server default** returns OpenAI to `OPENAI_IMAGE_MODEL` or the catalog fallback. **Choose on each card** clears the workflow default. Changing the new-card provider leaves existing cards and presets with their own providers intact.

Card and saved-card settings show the provider and let you select an override or return to its Studio default. Before generating, check the destination and image settings on the card. Open **Model capabilities** to see supported operations and reference limits. Adding references requires image editing support. If the destination cannot accept all the inputs, change the card settings or adjust the references before submitting.

The JSON model catalog at `backend/app/model_catalog.json` records OpenAI model capabilities and parameter schemas based on the [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting?model=gpt-image-2.6). Each model entry has a lifecycle `status` (`current`, `retiring`, or `deprecated`) and a default `active` boolean: active models appear in the model picker; hidden models remain recorded but are omitted from it. Deprecated entries default to `active: false` and can be reactivated in Manage models. Saved activation preferences take precedence over catalog defaults. Each model also has an `id`, display `label`, `capabilities`, and `parameters`; parameters support `integer`, `number`, `string`, `boolean`, and `enum` types, with `default`, `minimum`, `maximum`, `values`, `pattern`, `format`, `requires`, and `description` metadata as applicable. These are app/adapter declarations, not live verification of upstream model access or compatibility. `custom_model_parameters` defines adapter-level validation for OpenAI IDs not listed in the catalog. The UI reads the catalog through `/api/providers`, and the backend validates OpenAI parameters against it. OpenAI run snapshots retain the selected model metadata as well as parameter values, so retries and edits using the original model retain the same capability definition. Set `MODEL_CATALOG_PATH` to an alternate JSON catalog (relative paths are rooted at the repository); restart the application and worker after changing the catalog. Unknown/custom model IDs remain usable with the configured generic OpenAI adapter parameters, but their model-specific capabilities are shown as unknown and are not inferred. ComfyUI capabilities and exposed parameters come from each imported workflow’s graph and mappings rather than the static model catalog.

In **Settings → Manage models**, search catalogued OpenAI models by name, alias, ID, or maker, filter by capability, and save their order, visibility, and friendly aliases. These preferences are stored in the studio database, independently of the catalog, and survive catalog updates. At least one catalogued OpenAI model must remain active. If the studio or environment default is hidden, the next available default is used; existing card overrides and saved run snapshots are not changed. Custom model IDs and ComfyUI workflows are configured separately and are not managed in this submenu.

Reference uploads, gallery reuse, and generation allow OpenAI models with unknown editing support. An explicit `image_editing: false` blocks image inputs, and `max_reference_images` limits the combined inputs for each affected card in addition to the application limits. A catalog change does not prevent opening an existing character. If its references are no longer compatible, change the model or remove references before generating.

The application and worker read the same environment file at startup; restart both after changes. OpenAI requests use the standard hosted API, not a ChatGPT subscription. Image generation incurs provider usage charges. No live calls are made by the test suite.

### Shared provider and model resolution

Wand requests, card generations, and image edits share one backend resolver (`backend/app/model_resolution.py`) while keeping provider-specific HTTP payload construction in `backend/app/providers.py`. Each request resolves against an explicit operation:

- `text_output` — wand prompt generation, editing, and continuation without image inspiration.
- `text_with_image_input` — wand requests with an inspiration image (requires both `text_output` and `image_input` capabilities, plus `PROMPT_ALLOW_IMAGES=true`).
- `image_generation` — card runs with no reference images (requires `text_to_image`).
- `image_editing` — card runs with reference images and gallery revisions/edits (requires `image_editing` and respects `max_reference_images`, workflow reference role mappings, and app reference limits).

Before you run a card, check the provider pricing links in Studio settings or the generation dialog. Higher resolutions, quality and image counts can increase cost. For OpenAI, expand **Other parameters** to change **Number of images** or **Image quality**. **Run all** includes cards hidden by filters. Select specific cards and use **Run selected** to limit the scope. Check the hidden selection count before submitting.

The output cost labels are rough comparisons within the selected model. For Google, the comparison point is 1K. For OpenAI, it is one medium-quality 1024 × 1024 image. The label updates with the requested size, image count and quality. Automatic settings can make costs variable. Labels exclude input costs, retries, discounts and account-specific rates. Check provider pricing for actual charges.

If an OpenAI or Google card has incompatible settings, open **Card settings** to review them. Edit the values or choose **Clear incompatible settings**, then save the card. This keeps compatible overrides. Google cards created from the Basic set inherit model defaults at generation time. Earlier runs keep the resolved settings for retries.

Unsupported operations, unmapped workflow parameters/roles, and invalid model parameters fail before any provider call with an actionable explanation. OpenAI image requests reserve `model`, `prompt`, `image` and `image[]` for the resolved model, assembled prompt and reference files. Runs and retries reject these card parameters even when a custom catalog allows them.

**Resolution precedence for hosted image providers (e.g. OpenAI):**

1. **Stored run snapshot** — queued runs, worker execution, retries, and edits without a replacement reuse the snapshot’s recorded `provider`, `model`, `model_metadata`, and `workflow`. Changing a default later does not alter existing runs.
2. **Card override** (`model_override`) — explicit per-card model ID. Preserved even if the model is later disabled or deprecated.
3. **Studio preference** (`openai_model` or `google_model` in Studio settings) — used when active; ignored if hidden in Manage models.
4. **Environment setting** (`OPENAI_IMAGE_MODEL`) — used when active; skipped if hidden in Manage models.
5. **Catalog default** (`default_model` in `model_catalog.json`) — used when active.
6. **First active managed model** — fallback in user preference order. If no eligible default exists, choose an explicit image model or activate one in Manage models before submitting a run.

**Revision review for API clients**

When previewing an edit with `GET /api/runs/{id}/edit-options`, pass the same `request_only` value you plan to submit. Include the returned `review_version` in `POST /api/runs/{id}/revise`. For a replacement, use the chosen entry’s `review_version` and send its `target` as `replacement`. If the server returns HTTP 409, fetch the choices again and review them before resubmitting. Direct submissions without a version still resolve at submission time.

**Missing, disabled, retiring, and deprecated models:**

- **Missing / uncatalogued OpenAI model IDs** remain usable with the provider’s `custom_model_parameters`; capabilities are not guessed beyond adapter defaults.
- **Disabled / hidden models** cannot be saved as the Studio default and are skipped when evaluating environment or catalog defaults, while existing card overrides and historical run snapshots remain reproducible.
- **Retiring models** remain selectable while active and carry a safe lifecycle notice in `/api/providers`.
- **Deprecated models** default to `active: false` and can be reactivated in Manage models when needed.
- **Imported ComfyUI workflows** do not require a hosted model ID; every mapped image is required, so only workflows without image mappings support prompt-only generation. Leave the ComfyUI server URL blank to disable it without affecting other settings.

For providers that support both text and images, `/api/providers` lists image choices in `models` and lists approved writing choices in `prompt_models`. The server default remains available in `prompt_model` and `prompt_capabilities`. An uncatalogued wand model is reserved for text. To use a single model for both, declare its text and image capabilities in the catalog. Saving image preferences updates only the submitted providers.

**Credential isolation and safe inventory:** Secrets are resolved only on the server and are never returned by `/api/providers`, `/api/frontend-config`, or run snapshots. OpenAI credentials (`OPENAI_API_KEY`) are sent only to `https://api.openai.com/v1`; custom Chat Completions endpoints (`PROMPT_BASE_URL`) always require their own `PROMPT_API_KEY` and must use HTTPS outside `localhost`/loopback. `/api/providers` reports each registered provider’s `configured` flag, per-operation availability, models/workflows, capabilities, and safe `availability_reason` strings.

### Google Nano Banana images

Set the same `GEMINI_API_KEY` for the API and worker, restart both, then choose **Google Nano Banana** on a card or under **Studio settings → Models**. No writing model or wand image permission is required for cards. Select a model override or inherit the Studio default. Choose **Aspect ratio** and, on models with configurable resolution, **Image size** directly below the model. The catalog default is Nano Banana 3. Custom catalogs must include the Google entries to use them.

Google lists these [image models](https://ai.google.dev/gemini-api/docs/image-generation) as stable. Account, billing and regional availability vary. The table shows the adapter's reference ceilings before Studio's own role and total limits (five images by default).

| Model | API ID | References | Ratios | Size |
| --- | --- | ---: | --- | --- |
| [Nano Banana 3](https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-3) | `gemini-nano-banana-3` | 14 | Extended | 1K, 2K, 4K, 8K |
| [Nano Banana 2.1](https://ai.google.dev/gemini-api/docs/models/gemini-nano-banana-2.1) | `gemini-nano-banana-2.1` | 14 | Extended | 1K, 2K, 4K |
| [Nano Banana 2](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-image) | `gemini-3.1-flash-image` | 14 | Extended | 512, 1K, 2K, 4K |
| [Nano Banana 2 Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite-image) | `gemini-3.1-flash-lite-image` | 1 | Standard | Fixed 1K |
| [Nano Banana Pro](https://ai.google.dev/gemini-api/docs/models/gemini-3-pro-image) | `gemini-3-pro-image` | 14 | Standard | 1K, 2K, 4K |
| [Nano Banana](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash-image) | `gemini-2.5-flash-image` | 3 | Standard | Fixed ~1K |

Standard ratios are 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9 and 21:9. Extended adds 1:4, 4:1, 1:8 and 8:1. Auto leaves framing to Google. The original model's three-reference recommendation and Lite's single-reference focus are conservative app limits. Use Pro with up to five references for higher fidelity.

Each run sends one native request for an image with text and optional role-labelled references. Reused WebP tokens retain their original format. The worker preserves snapshot order. **Edit image** sends the selected output and edit instructions. Gallery revisions also send the saved prompt context and other references. A dependent card uses its parent's selected result as the source. Each edit is a fresh request. The adapter does not retain a conversation with Google.

All six models can return text alongside images. Output count is not guaranteed. The worker saves every final image, ignores text and thinking parts, and fails if there is no usable image. Choose a result to continue a pipeline when several arrive. Cancelling discards results but remote work can still incur charges. Check [Google pricing](https://ai.google.dev/gemini-api/docs/pricing) before retrying, especially at high resolutions. Model IDs and capabilities were checked against documentation. Worker, gallery and edit tests used mocked Google responses only.

For manual verification of writing and image models, see [Live model checks](docs/live-model-checks.md).

### Google Gemini writing

Set `GEMINI_API_KEY` in the backend environment or root `.env.local`. For a Gemini server default, set `PROMPT_PROVIDER=google` and `PROMPT_MODEL=gemini-3.8-flash`. Restart the API and reload Studio. With any configured writing default you can also choose Gemini in Studio or just for one wand session. The image provider stays independent. Set `PROMPT_ALLOW_IMAGES=true` to allow a selected JPEG inspiration.

The bundled writing choices are [gemini-3.8-flash](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash), [gemini-3.5-flash-lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) and [gemini-3.1-flash-lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite). All accept text and images and document 65,536 output tokens. The wand requests up to 8,192 tokens and accepts up to 20,000 characters including the original draft for Add.

Google's [Chat Completions compatibility layer](https://ai.google.dev/gemini-api/docs/openai) can handle basic text and vision. We use native [generateContent](https://ai.google.dev/api/generate-content) for explicit prompt blocking, finish reasons and multimodal parts. Only the Google backend adapter sends this key, in `x-goog-api-key` to `generativelanguage.googleapis.com`. It sends system instructions separately from steering, applicable draft, selected fields and optional JPEG. Replace omits the prior draft. Try again repeats the previous input and can incur another charge. Check [Google pricing](https://ai.google.dev/gemini-api/docs/pricing) for input, image and output costs. Verification used mocked requests. Live access and qualitative examples from #159 remain unverified.

### Optional AI prompt assistance

The wand’s system instructions live in [assistance.json](backend/app/prompts/assistance.json).
See the [prompt catalog guide](backend/app/prompts/README.md) for how the backend combines them.

Set `PROMPT_MODEL` to a text model available to your account and restart the API, then reload the page. Leave it blank to disable assistance. By default the backend uses OpenAI Chat Completions and `OPENAI_API_KEY`. For a compatible provider, set `PROMPT_BASE_URL` (including the API prefix, e.g. `http://127.0.0.1:8080/v1`) and a separate `PROMPT_API_KEY`. Use HTTPS except on loopback. The endpoint must support `max_completion_tokens`; set `PROMPT_REASONING_EFFORT` to `none` or `low` only if supported, otherwise leave it blank. Availability indicates configuration, not a live access check.

To offer additional choices, add active entries to the relevant registered provider’s `models` list in the catalog selected by `MODEL_CATALOG_PATH`. For example, replace the example ID below with one supported by that provider.

```json
{
  "id": "example-writer",
  "label": "Story writer",
  "status": "current",
  "active": true,
  "capabilities": {"text_output": true, "image_input": false},
  "parameters": {}
}
```

The server approves the configured `PROMPT_MODEL` and active models declaring `text_output`. A blank `PROMPT_MODEL` disables the wand for all providers. Set `PROMPT_PROVIDER=openai` to keep OpenAI as the server default while offering a configured `custom_chat` endpoint as an alternative. Each choice includes both the provider and model ID. The browser cannot supply an endpoint or key.

**Writing model** in Studio sets the default for future drafts. Changing it inside the wand lasts until the dialog closes. Switching preserves the draft and inspiration. If a model cannot describe an attached image, switch back or remove the image before sending. Describing an image and editing one are separate capabilities.

Select the wand beside Undo to open a working draft. For an empty field, describe your idea or choose **Inspiration**, then select **Generate**. With both empty, **Surprise me** creates a fresh idea. Opening the dialog and editing by hand are free of provider requests.

- **Edit** revises the draft. **Add** appends a continuation, preserving your text. **Replace** starts fresh without sending the old draft.
- **Try again** repeats the previous request with its original input and destination. Changing the model, draft, mode, instructions or inspiration starts a new turn. Undo and redo inside the dialog let you compare versions.
- **Accept** applies the draft as one undoable edit to the field. **Cancel** discards the session.

Select up to eight populated profile fields and card prompts from the active character. For a writing model that supports image input, set `PROMPT_ALLOW_IMAGES=true` and restart the API. Choose one source or reference image, or upload a PNG, JPEG or WebP up to 25 MB. The browser sends a JPEG copy up to 1,280 pixels on its longest side. The upload is temporary and does not enter the character library.

Each AI request sends the task instructions, optional steering (2,000 characters), selected inspiration and, for Edit and Add, the draft. Each text reference and the resulting draft are limited to 20,000 characters. The provider may charge for each request even if you cancel. The backend limits completions to 8,192 tokens, rejects incomplete results and times out after 30 seconds.

**Model selection (issue #34):** No text model is selected by default. At the issue's quoted rates, 1,000 input and 500 billed output tokens would cost $0.00004 for DeepInfra Llama 3.1 8B Turbo, $0.000225 for Groq GPT-OSS 20B and $0.00035 for OpenAI GPT-6 Luna. These are estimates, not measured costs or evidence of rewrite quality. No live comparison or blinded review has been completed.

Before choosing a default, verify access, settings and licenses for these candidates (Luna `none` and `low`), local Prompt Fungineer v2 and, if eligible and equipped, Qwen PE. Compare unmodified prompts against rewrites using the same image generators, references and multiple matched seeds. Score blank generation separately. Include steered and unsteered short and long prompts, multilingual copy, quoted text, character identity, negative constraints and localized edits. Blind reviewers to the source of each text and image pair; score intent, constraints, locality, steering, relevance and invention. Record failures, cold/warm median and p95 end-to-end latency, visible and reasoning tokens, billed cost and local hardware/power or hosting costs.

## Card prompt variables

Type `<Hero> holding <Weapon>` in a card prompt. When adding the card or applying a card set, enter `An elven ranger` and `a silver bow`. Include articles in the values when they vary. The board and generation request will use `An elven ranger holding a silver bow`.

- Labels are case sensitive. Start with a letter and use letters, numbers, spaces, underscores or hyphens. Trailing spaces are ignored.
- Matching labels across selected cards ask for one value. After import, edit or reset values on each character card independently. Saving a reusable card or set keeps the placeholders and omits the character's answers.
- Blank values leave the placeholder in the prompt. Write `\<Weapon>` to send literal `<Weapon>` without asking for a value. Escape tag names the same way when including markup. Values are inserted once as plain text.

## Workflow

Characters can share a name. Each gets a persistent marker, including copies
and variants. Use **Choose marker** in the character menu to change its shape
or color. Smaller symbols distinguish repeated shapes, even without color.
Renaming a character keeps its marker, and Trash reserves it for restore.

When creating or renaming a character, set an optional **Display name** (up to 30 characters) for compact controls. For example, use “Alex Smith” for “Alexandra Smith of the Western Highlands”. Clear the field to use the full name again. The character library shows and searches both names. The workspace heading, deletion confirmations and exports keep the full name. Copies and variants have their own display names, initially blank.

The Character Forge logo returns to the home page; select a character in the library to reopen its workspace. In Settings, **On startup** offers the home page, the last opened character (the default, remembered in this browser), or the last edited character. Edits include character instructions, cards, references, saved tokens, and result selections; viewing a workspace or background generation does not count as an edit. Existing characters without edit history use their creation date until edited. If the last opened character is unavailable, the first available character opens instead.

Use a character's three-dot menu to rename it, duplicate it, or move it to trash. **Duplicate** creates an independent working copy of its instructions, cards, connections, active references, and custom frames; reference and frame files are copied independently. **Create new from** copies the instructions, cards, settings, and connections without references or frames. Neither action copies generated or finished images, runs, result selections, preview state, detached references, or queued work, and neither starts generation. Workflow selections still refer to the shared workflows. **Create variant** offers independent copies and linked variants that inherit settings and references until overridden or detached.

Moving a character to trash hides it from the library and startup choices but retains its cards, images, references, history, and preview state. Open Trash from the library to restore it. Linked characters offer restoration of their source chain or independent recovery from the snapshot captured when they entered trash. If a snapshot tag has been deleted, choose whether to recreate it, use a same-name tag, or omit it. Independent recovery is available only when a complete snapshot was captured. Trash has no automatic expiry or permanent deletion in this version. Finish or explicitly cancel any queued, waiting, blocked, or running generations before trashing; moving a character to trash does not cancel provider work. After cancellation, trash remains blocked until the local worker finishes handling the run. An already active ComfyUI job may continue on the shared server even after local cancellation. Saved cards, card sets, and global preferences are independent and remain available.

In the character library, tick the checkbox for each character and use **Review N characters** to move the selected characters to trash together. The review shows linked descendants that will survive: their current settings, cards, and active references are detached into independent storage before the selected characters are trashed. Descendants below them stay linked. Already-trashed descendants retain their source links; if their source is also trashed, restore the source before restoring them. A missing reference or active run blocks the operation, and a changed review must be opened again. The same linked review applies when deleting characters as part of a folder deletion.

In the full character library, open a character’s menu and choose **Edit character tags**. Search and check existing tags, or type a new label and press Enter. Choose **Save tags** to apply your selections. Expand **Tags** in the library toolbar to use **Match all tags**, **Match any tag**, or **Untagged** alongside folders and name search. **Manage character tags** shows active and trashed counts, including unused labels. Renaming to an existing label offers a merge. Changes also apply to characters in trash. Copies and variants start untagged. Character tags are independent of image and card tags.

The character library and each character's asset gallery have independent, flat folders. Use **All**, **Unfiled**, or a folder to browse; new and duplicated characters and new images start unfiled. Managing an item's folders can move it to one folder or add memberships without removing existing ones. Deleting a folder keeps its items by default. When deleting its contents, review shared items individually: character deletion uses trash, and images referenced by saved generations or needed by pending work are protected. If any selected item is blocked, nothing in the batch is deleted.

Use **Image tags and search** in an asset gallery to create and manage shared lowercase image tags, filter images, and select images for confirmed batch tag additions or removals. **Search all images** searches across characters; trashed characters are excluded unless selected. Match all or any tags, find untagged images, or build nested AND, OR and NOT rules. Image tags are separate from card tags. Existing and newly generated images start untagged; a finished image starts with a copy of its source image’s tags and can then be tagged independently. Renaming a shared tag updates its meaning everywhere; merging or deleting it requires confirmation.

1. Create a character. Expand **Character profile** to add a **Description** and **Personality**. Both guide every card, even when collapsed. Use **Generation instructions** for shared visual details. Linked variants inherit each field separately until you override or freeze it. Duplicates copy the profile. All three fields are optional.
   Add optional source, character, style, and composition references. Text-only starts are supported. Use a composition image to guide framing, layout, and spatial arrangement. Each card can use one composition image; a card-specific image overrides the shared one. It counts toward the five-image default total and any lower model limit. Application reference limits are declared in `common/config/reference_limits.json`, independently of model capabilities; restart the app after changing them.
2. Add cards from starting presets, select a backend, and customize prompts and parameters. Use **Card sets** to inspect and apply the built-in Basic card set (one card per built-in preset), or save all current cards as a reusable card set. Applying a card set appends independent copies in order, preserving their internal pipeline connections and workflow and model selections; it does not copy images, runs, or character instructions. Use **Saved cards** to save, add, or delete reusable individual cards. For a connected card, choose whether to save its connection as metadata or omit it. Connection metadata is informational only: adding a saved card never restores the connection; connect it manually if needed. Both card sets and saved cards retain workflow and model selections.
   For models with image size metadata, choose a resolution by aspect ratio or enter custom dimensions with an optional enforced ratio. Presets follow the selected model's rules; existing sizes that do not meet those rules are preserved until changed. For models with a fixed size list, edited sizes must be listed for the selected model.
3. Run cards independently with project references, or connect parent cards and choose **Run all**. If images already exist, choose to run missing cards (recommended), export a ZIP and run all, or run all without exporting. Regenerating changes the card preview but keeps older images in the gallery and run history. Running missing cards reuses existing parent results; select a parent result in the gallery first if it has multiple outputs. Newly generated parents with multiple outputs pause dependent cards until a result is selected.
4. Review status in Run history, retry failures explicitly, or enter feedback below a gallery image to create a revision with the original prompt context and reference images. Generated images are labelled v1, v2, and so on within each card's generation series; alternatives from the same run share a version. Click a card's version badge to browse thumbnails across all series, including images cleared from its preview. Unavailable images are labelled rather than removed from history. **Use as main image** persistently changes only the card preview, not its prompt, images, or pipeline result selections. A new generation or edit resumes automatic previews. Click a card image to view and download it. **Clear** removes existing images from that card's preview but keeps them in the gallery; later generations appear normally. **Delete** permanently removes the displayed image. Images used by saved generations or needed by pending dependent runs cannot be deleted.
5. Use Token tools to crop/zoom, adjust placement, apply circular masks and frames, and save transparent PNG/WebP images. Download individual images or a character ZIP for manual Foundry import.

Select cards on the board to run them or use the arrow beside **Run selected** to tag, save, or delete them. **Save cards** adds the selected cards to Saved cards, with an option to retain connection metadata. **Save cards as new card set** also saves each card to Saved cards and preserves connections within the card set. If a parent is not selected, choose whether to include it and its ancestors or disconnect it in the card set. Saved cards remain independent snapshots, and their connection metadata is informational; card sets remain usable even if saved cards or original cards are deleted. Tags appear on each card and can be removed there. Deleting cards keeps generated images and run history; dependent cards must also be selected or disconnected first. Tags are retained in saved cards and card sets.

In **Card sets**, inspect a card set's ordered cards and connections before applying all or part of the displayed revision. Start a blank draft or edit a card set in the independent editor, where cards can be configured, reordered, and connected. Use **Add from character** or **Add from saved** to pick multiple cards. Search by title, model, workflow, or #tag without losing selections. For saved cards, you can choose a revision for each selected card. Saving changes creates a new revision; saving as a new card set creates a separate history. Inspect an older revision and restore it as a new current revision when needed. Basic is read-only but can be copied. Renaming, editing, restoring, or deleting a card set does not change cards already applied to a character.

In **Saved cards**, use **Add from character** or **Add from card set** to pick cards without leaving the library. For character cards, you can include connection metadata. For card sets, choose the set and revision before selecting cards; changing either clears the selection.

**Settings → Manage card presets** manages the starting points for new cards. Inspect or duplicate a built-in preset, create a custom one, or edit a custom preset to save a new revision. Archived custom presets are hidden from new-card choices and can be restored from the manager. Presets require a title and prompt; optional model, provider, workflow, parameter, tag, and export settings override the applicable defaults when a card is created. Existing cards, saved cards, and card sets do not change when a preset is edited or archived. Saved cards are configured reusable snapshots, while card sets are reusable groups of cards; neither is a preset.

When a newer preset revision is available, **Preset update available** lets you review changes for the project card, saved card, or card in a saved card set. The review compares the original preset, current card, and latest preset per setting. It keeps independent edits and settings whose earlier inherited defaults are unknown unless you explicitly select a replacement. When the latest preset omits a setting, the card's value remains an override. Applying an update to a saved card or card set creates a new revision of that library item; updating a project card does not revise its saved-card source.

Existing cards keep their preset source. Use the card's **Duplicate card** action to start a separate copy and, if desired, choose a different preset; the editor asks before replacing the copied configuration. A custom preset can propose compatibility resets when a revision is saved. Each proposal identifies a setting, explains the reason, and either supplies a replacement value or requests the inherited default. Updates include proposals from skipped revisions, leave them unselected, and require a separate confirmation before applying them. For parameters, inheriting a default removes the parameter override; for the model or workflow it clears the override, and for the provider it restores the application default.

Archive is the normal way to remove a preset from new-card choices. The separate **Permanently clean up** action is available for archived custom presets and asks for confirmation. If any card, saved revision, card set, or run still references a preset, its history remains available for those references; otherwise it is removed. Built-in presets are read-only in normal mode. In developer mode, a writable source checkout permits confirmed edits, archival, restoration, and promotion of a custom preset to the reviewable `backend/app/builtin_presets.json` catalog. These operations keep earlier built-in versions and reject stale edits. They are unavailable in installed or read-only deployments without a writable source checkout. Basic uses the active built-ins and their current settings for future applications; existing cards and saved card sets do not change automatically.

Use the three-dot menu on an individual card to save it to Saved cards or delete it. Deletion requires confirmation and is blocked if another card still depends on it.

Version history shows each version and attempted run's creation date and time in your local timezone. Failed and cancelled attempts are grouped in a collapsed section below the other runs.

In **Run history**, **Clear history** hides finished attempts for the current character after confirmation; active runs stay visible. Use **Show cleared** to restore individual attempts or **Restore all**. Clearing history does not delete runs, their generated images, or saved snapshots.

The full-size image viewer has a **Change background** toggle for inspecting transparency on a checkerboard; toggle it off to return to a dark background. This changes only the preview, not the image or download. Its toolbar also provides **Edit image** beside **Download**, using the image currently being viewed. Click the history icon and version text beside the title to open version history. Selecting a main image in history does not replace the image you are currently inspecting.

In the **Asset gallery** and **Version history**, open a generation's three-dot menu for **View prompt** or **View Metadata**. The prompt view shows the saved effective request prompt, original card prompt, and edit instructions when available, rather than the card's current text. The read-only metadata view includes the full saved run/request snapshot and, in the gallery, the asset record. Finished tokens link back to their source generation; imported artwork without a generation shows its asset metadata and explicitly reports that no saved prompt is available. These details are stored in the application database, not embedded in downloaded images.

On each card, **Regenerate** (labelled **Generate** when no image is displayed, including after clearing the preview) clears the preview and starts a new series at v1 using the current card prompt and project references. It does not delete older series or change dependent runs. **Edit image** asks for edit instructions and uses the displayed image as its only reference, with its saved generation settings; it does not reapply the card prompt or shared instructions. The result is a new version in the source image's series, leaving existing images intact. Edits to uploaded images start from the current card. If the destination or inputs change after review, Studio keeps your instructions and refreshes the choices. Check the updated details and submit again. If the destination cannot perform the edit, review the compatible replacements, image inputs and parameter changes. An explicit replacement uses the new model’s defaults or imported workflow for this revision only. Gallery feedback keeps the contextual inputs. Earlier versions, card settings and Studio defaults stay unchanged. Batch runs retain their existing pipeline behavior and continue the latest series. Hover, focus, or tap a card's prompt to read its full text without expanding the card or opening a modal; Escape dismisses the preview.

No automatic background-removal algorithm is bundled. Ask a capable generation model for transparency, or map a background-removal workflow in ComfyUI. Framing preserves existing alpha; it cannot remove an opaque image background.

## ComfyUI

Set the server URL in Studio settings. In Docker, use `http://host.docker.internal:8188` and configure ComfyUI to accept connections from the container.

Export **API-format** workflow JSON from ComfyUI. Import it in Studio settings and map:

- `prompt` → a text input (required).
- `source`, `character1`–`character3`, `style`, `composition` → image filename inputs used by the workflow.
- `param:<name>` → an exposed workflow field, such as seed, steps, or guidance.
- Output nodes → nodes whose history outputs contain images (typically SaveImage).

Only connect actual image-conditioning inputs to image roles; the application cannot add reference support to a text-only graph. Every supplied reference must have a mapping. Workflows requiring a source cannot run text-only. When selecting ComfyUI on a card its parameters start empty; add only mapped parameter names. Validate the workflow against the running server to detect missing custom nodes and unavailable model selections. The importer stores versions immutably: import again to make a changed workflow available to new cards.

The worker follows ComfyUI WebSocket events for node progress and available image previews, with history polling for output retrieval and as a fallback if WebSockets are unavailable. Reported percentages describe the current node, not the entire workflow. Cancelling removes queued ComfyUI jobs by ID, but does not interrupt a shared server’s active generation. Cancelling hosted work also cannot guarantee the provider stops billing/execution.

## Image downloads and export options

The project page's **Export assets** action downloads all generated and finished
images in their original form. Its adjacent menu offers **Export assets as…**,
which opens a per-card table for a one-time batch export. Each row starts with
that card's saved export options and applies its edited choices to its selected
generated and finished images. Expand a row's versions to choose individual
images, or use the shortcuts to select all images, all images from each card's
latest generation, or only the image currently shown on each card. Finished
images are included in the latest-generation shortcut when derived from that
generation; the shown shortcut selects only the displayed image. These batch choices are not saved;
images no longer associated with a current card stay unchanged.

On the generation board, **Download selected** exports a single ZIP of the saved
images currently shown on the selected cards. Cards showing live previews or no
image are skipped and reported. **Download as…** opens a selection dialog:
saved images shown on the cards are preselected, but live previews are not.
You can select other saved outputs or finished images and apply shared format
and size overrides without changing saved card settings. If an image fails to
export, the dialog remains open so you can adjust the settings or remove that
image and retry.

**Download** in the gallery and image viewer uses the card's saved export
settings, or the Studio default for images without a card override. The Studio
default format is Original format and can be changed in Studio settings. With
original format and unchanged size and encoding settings, Download preserves the
stored file byte-for-byte. The adjacent menu always offers **Download original
file**, plus **Download as…** for a one-time export initialized from the
applicable settings. **Export options** edits the card's persistent settings in
a separate dialog, also available from Card settings. Saving export options
does not save other unsaved card changes or change the stored original or
generation history. One-time settings are never saved.

- Choose PNG, JPEG, WebP, or Original format. Converted exports always
  re-encode the image, including Original format, which retains the detected
  PNG/JPEG/WebP format rather than the source filename extension. Other source
  formats cannot be retained: choose PNG, JPEG, or WebP instead.
- Maximum width and height are optional positive whole numbers, up to 8192
  pixels each. Leave either blank for no constraint on that axis, or both blank
  to keep the oriented image's dimensions. Resizing fits the entire image
  within the supplied bounds while preserving aspect ratio, without cropping,
  distortion, or upscaling. For example, a 1200×800 image bounded by 600×600
  exports at 600×400; a 400×800 image bounded by width 1000 stays 400×800.
- JPEG and lossy WebP use a quality setting from 1–100 (default 90). WebP also
  offers lossless encoding. PNG is lossless. JPEG composites transparency over
  white by default; use the background color picker to choose another color.
  PNG and WebP retain transparency.
- Exports apply EXIF orientation, remove personal metadata (including EXIF,
  XMP, and comments), and retain the ICC color profile where the encoder
  supports it. An export of an animated/multi-frame source uses only its first
  frame. Original downloads retain all original metadata and frames.
- Export filenames use `<name>-export-<width>x<height>.png`, `.jpg`, or `.webp`,
  with unsafe filename characters removed. The response's media type and
  extension match the encoded file.

The backend converts images locally. Single-frame RGBA PNGs, including generated
outputs, can be up to 8192 × 8192 pixels. Other inputs have a 40-million-pixel
limit. All sources are limited to 8192 pixels per side. Source and output files
are each limited to 64 MiB.
Only one conversion runs at a time per API process; a busy response asks you to
retry. Invalid settings, unsupported
original formats, corrupt/missing images, resource limits, and encoder failures
are reported without replacing the original download or modifying source data.
The options remain available to correct settings and retry.

`backend/app/main.py` assembles the application, middleware, startup cleanup, and
shared dependencies. Feature HTTP boundaries live in `backend/app/routes/`, with
operations grouped by function in `backend/app/services/`. Routers resolve session,
asset-directory, and shared
operation providers at request time so isolated test configuration continues to
apply. `backend/app/service.py` continues to own run submission and snapshots.

The reusable conversion service is `backend/app/image_export.py`; the single-image
HTTP entry point is `POST /api/assets/{id}/export`, with JSON fields `format`,
`max_width`, `max_height`, `quality`, `lossless`, and `background`. Omitted bounds
default to `null`; other defaults are PNG, 90, false, and `#ffffff`.
The batch endpoint is `POST /api/projects/{id}/export` with per-card export
settings for included cards in `card_options`, optional `excluded_card_ids`, and
optional `included_asset_ids` (omitted means all card images). Set
`include_unassigned` to `false` to omit images not associated with a card. In the export
options dialog, uncheck cards to omit their generated and finished images;
unassigned images remain included unchanged. Both project export endpoints name ZIP downloads
`<character>_YYYY-MM-DD_HH-MM-SSZ_<count>-cards.zip` (singular `card` for one).
The timestamp is UTC; unsafe filename characters are replaced with underscores.
The count is distinct cards with exported images, not image files or cards without
results; unassigned images do not increase it.
Both project archives label associated filenames with their series and version
(`S1-v2`), and mark the latest generation and displayed image with `latest` and
`shown` respectively. Unassigned images have no version label.
`GET /api/assets/{id}/file?download=true` behavior is unchanged. Generative
upscaling is not implemented.

## Persistence and operation

SQLite metadata and uploaded/generated images live in `data/` (override using `DATA_DIR`). Back up this entire directory while the app and worker are stopped. It includes any [custom provider keys](docs/custom-providers.md#credential-handling). Snapshots store inputs and parameters without API keys. Detached references remain on disk so historical runs stay usable. Alembic owns schema upgrades. Run only one worker per data directory; an exclusive filesystem lock enforces this. In-flight runs become interrupted after a worker restart and require explicit retry. Pending runs resume.

The app is intended for localhost use only, without accounts. Container ports bind to loopback and cross-origin mutation requests are rejected. Do not expose it publicly without authentication and network controls.

## Docker

```bash
docker compose up --build
```

Open <http://127.0.0.1:8000>. The optional `.env.local` is not copied into images. Both services share a named data volume. Requires modern Docker Compose supporting optional env files.

## Checks

```bash
cd backend
../.venv/bin/python -m pytest -q
cd ../frontend
npm test
npm run build
```

Or use the wrapper: `make test` runs everything, and `ARGS` selects what to run or passes extra options to the runners:

```bash
make test ARGS="--backend"
make test ARGS="backend/tests/test_studio.py frontend/src/shared/SizeControl.test.tsx"
make test ARGS='--backend --pytest-args "-k lifecycle -x"'
make test ARGS='--frontend --vitest-args "-t size"'
make test ARGS='--backend --pytest-args "-x"'
```

Runner-specific arguments are quoted strings split and forwarded to pytest or vitest; single flags such as `-x` work too. Files are grouped by extension: `.py` goes to pytest and frontend files go to vitest. Source files map to their matching tests.

Provider generation is mocked in backend tests. Live OpenAI/ComfyUI smoke tests require credentials/a running server and are intentionally deferred.

## Current boundaries

Single-user local use; one active generation job; 2D output only; manual Foundry import. 3D meshes, public hosting, authentication, billing, a ComfyUI node editor, and full image painting are outside this release.

### Saved-card history

Saved cards keep a stable identity and numbered revisions. Existing saved cards start at revision 1;
existing independent copies stay unlinked. Use **Edit card and saved history** in a character card's
menu or a card set draft's card menu to load a revision into a draft, apply changes to that copy,
save a new revision, or save a separate card. Applying a revision keeps the card's connection,
images and run history. Saving to the library advances only the initiating copy; other copies
retain their selected revisions. Connections are excluded from override indicators.

The Saved cards view lets you choose revisions when adding copies, edit library cards, and restore
an older revision as a new latest revision. Deleting a saved card archives it with its history;
turn on **Show archived cards** to recover it. Linked copies can still inspect and load archived
revisions. Restore the source before saving a new revision.

Saving a library revision from a card set draft takes effect immediately, even if the card set draft
is later discarded. Concurrent revision or character-card changes are rejected while the editor
keeps the draft available. History and provenance use the existing JSON records; no database schema
migration is required.

## Acknowledgments

Thanks to [TurnSheet](https://turnsheet.ai/) for inspiring Character Forge's approach to character views and poses. The projects are independent and unaffiliated.
