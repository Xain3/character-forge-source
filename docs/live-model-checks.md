# Manual checks for writing and image models

Use this checklist when changing models, authentication, request serialization,
response parsing or provider capabilities. Choose one affected case at a time.
Keep live commands out of CI, pytest, startup scripts and scheduled jobs.

## Check access first

From the repository root after `uv sync`, open an interactive terminal outside
CI. Supply the selected provider's credentials through the backend environment
or root `.env.local`. Never pass secrets as command arguments. The runner uses
the backend registry with a temporary data directory, independent of Studio's
saved projects and preferences.

| Provider | Operations | Configuration and read-only check |
| --- | --- | --- |
| `google` | text, image | `GEMINI_API_KEY`. Checks model identity and support for generateContent. |
| `openai` | text, image | `OPENAI_API_KEY`. Retrieves the requested model from the OpenAI API. |
| `custom_chat` | text | `PROMPT_BASE_URL` including the API prefix and a separate `PROMPT_API_KEY`. Requires the exact model ID in the base URL's `/models` list. |
| `comfyui` | image | Local `COMFYUI_URL` (default `http://127.0.0.1:8188`). Checks workflow mappings and node availability via `/object_info`. The app uses no API key for this local adapter. |

These examples perform read-only checks. Replace example IDs with models you
can access. Use only a trusted custom endpoint and a reviewed workflow.

```sh
.venv/bin/python backend/manual_provider.py google text gemini-3.8-flash
.venv/bin/python backend/manual_provider.py google image gemini-nano-banana-3
.venv/bin/python backend/manual_provider.py openai text gpt-4o-mini
.venv/bin/python backend/manual_provider.py openai image gpt-image-1 --size 1024x1024
.venv/bin/python backend/manual_provider.py custom_chat text your-model-id
.venv/bin/python backend/manual_provider.py comfyui image ./workflow.json
```

For ComfyUI, supply a Character Forge workflow JSON object with `name`,
`graph` (API format), `mappings` (including a `prompt` node and field pair),
and `outputs` (node IDs). Use a text-to-image graph with no required image
inputs. Check the batch size and any external services used by custom nodes.
One submitted workflow can produce several images or incur additional charges.

Missing hosted credentials, inaccessible metadata and unverified model IDs
stop the check before submission. Metadata access cannot prove generation
permissions, API compatibility, billing or remaining quota. Custom servers
must reject an anonymous model lookup with HTTP 401 or 403 before the runner
tries the configured key. Public model lists cannot authenticate a key.
Stop on authentication or quota errors. Check usage before retrying a timeout.

## One optional paid submission

Add `--generate` and type the exact model ID or workflow path when prompted.
The runner repeats the read-only check first. It submits only once and does
not retry generation. ComfyUI also polls job status and downloads outputs.
Choose a small supported size first. Higher resolutions can cost more.

```sh
.venv/bin/python backend/manual_provider.py google text gemini-3.8-flash --generate
.venv/bin/python backend/manual_provider.py google image gemini-3.1-flash-image --size 512 --ratio 9:16 --generate
.venv/bin/python backend/manual_provider.py openai image gpt-image-1 --size 1024x1024 --generate
```

Google accepts resolution tiers and aspect ratios where supported. OpenAI
uses pixel dimensions. Configure ComfyUI dimensions in the workflow. Omitted
settings use provider defaults. Existing `manual_gemini.py` commands still work.

Check the printed sentence for the fox and red scarf, or inspect the decoded
image at the printed temporary path. Compare its dimensions with the provider's
resolution tier and aspect ratio. Delete local samples when finished.
Never include keys, request headers or private assets in reports.

For a new provider, register its adapters in the backend and add a read-only
preflight to `CHECKS` in `backend/manual_provider.py`. Verify with mocked
transports that missing or rejected credentials, metadata-only runs and
cancelled confirmation never dispatch generation. Confirm that one approved
run submits exactly once. Keep the tests offline.

## Additional checks in an isolated Studio project

These are separate manual checks. Every submission or revision may incur a
charge. Use synthetic data, start with mocked tests, and skip unrelated cases.

- **Writing** — Append to an existing draft and verify the original survives.
  Replace using a reference field and a simple JPEG with recognizable colors.
  Confirm the response uses both, and that accepting or discarding a revision
  leaves the image model unchanged.
- **Images** — Compare the Studio default with a card override. Check a portrait
  or wide ratio and a supported nondefault size. Retrieve the gallery image,
  export at full size and as a 1024-pixel JPEG, and confirm the source is unchanged.
  For 8K support, check the 8192 × 8192 case explicitly.
- **Editing** — Change one detail with source-only editing. For a contextual
  edit, verify the selected parent comes first, followed by character and style
  references. Check resolution, subject continuity and the requested change.
- **Offline only** — Mock blocked, incomplete, unauthorized, rate-limited and
  malformed responses. Check cancellation, reference limits, unsupported settings,
  mixed providers and credential redaction without sending paid requests.

Record the commit, model ID, settings, request count, result, dimensions or
text observations, and any skipped checks. Distinguish metadata access, live
generation and local export results.

## Qwen on ComfyUI

Install the files listed in the [Qwen guide](qwen.md) first. No API key is
needed and nothing is billed by a hosted provider, but generation uses your GPU.
The read-only check reports missing nodes and model files without submitting:

```sh
.venv/bin/python backend/manual_provider.py comfyui image backend/app/workflow_presets/qwen-image-2512.json
```

Add `--generate` for one opt-in submission. The runner only covers
text-to-image. Check the rest in an isolated Studio project:

- **Multilingual prompt** — Generate `A red fox mascot holding a wooden sign that
  reads “欢迎 / Welcome / Bienvenue”, watercolor`. Record which text is legible
  and correct.
- **Character consistency** — Generate one character with distinctive features,
  such as a fox with one white ear and a striped green scarf. Use it as the
  parent of a source edit that changes only the pose, then add it as the
  character reference of a second edit in a new setting. Compare the ear,
  scarf, palette and proportions across all three images.
- **Order and retry** — Use the two-character preset with visibly different
  references. Check that the instructions apply to the intended picture, then
  retry a cancelled revision and compare its saved references, settings and seed.
- **Output and failures** — Open the results in the gallery and export the
  project. Temporarily rename one model file and confirm the run names it.
  Record peak memory use and timing, and any out-of-memory message.

Record the ComfyUI version, model files, GPU and results. Passing the read-only
check does not show that the GPU has enough memory or that output is acceptable.
