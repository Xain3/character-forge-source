# Character Forge

A local FastAPI + React studio for tabletop character variations, expressions, equipment, portraits, tokens, and 2D miniature artwork. Supports OpenAI Images and imported ComfyUI API workflows, including Flux. No credentials are shipped or required to start the application.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/) for commit subjects: `type(scope): description`, with an optional scope. Common types include `feat`, `fix`, `docs`, `test`, `refactor`, `build`, `ci`, and `chore`. Describe breaking changes with `!` after the type or scope and explain them in the commit body or a `BREAKING CHANGE:` footer. For example: `feat(models): add model aliases`.

## Run locally

Requires Python 3.12+ and Node.js 20.19+.

After installing dependencies, start the API and generation worker together from one terminal:

```bash
make start        # Use the existing frontend build
make start-build  # Install frontend dependencies and build first
```

Both commands migrate the database, wait for the API to become ready, then launch the worker. Logs appear in the same terminal. Ctrl+C or SIGTERM stops both processes; if either exits unexpectedly, the launcher stops the other and returns an error. Stop any separately running API and worker before using these commands. Starting the worker processes any queued runs, which may incur provider charges.

On Linux, run `make stop` from another terminal to stop this checkout's launcher, API, worker, and Vite frontend development server, including separately launched processes. It sends SIGTERM and waits up to 15 seconds; it reports a failure if a process does not exit. It only targets processes owned by the current user with the documented commands and working directories, not containers or unrelated processes. Do not start new instances while stopping. Stopping a worker can interrupt generation; a provider may continue processing or charge for an already submitted request.

The launcher is `common/scripts/studio.py`; for custom options, run `.venv/bin/python common/scripts/studio.py --with-worker --skip-build --port 8002`. Omit `--skip-build` to build first. `--env-file` is shared by the supervised API and worker, with exported environment variables taking precedence.

The original separate-terminal commands remain available:

```bash
python -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
cd frontend
npm ci
npm run build
cd ../backend
../.venv/bin/alembic upgrade head
../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In a second terminal, from `backend/`:

```bash
../.venv/bin/python -m app.worker
```

Alternatively, run `make run` from the project root to start the worker.

Open http://127.0.0.1:8000. Interactive API documentation is at `/docs`.

Alternatively, run `make build` or `.venv/bin/python common/scripts/studio.py` to build the frontend, migrate the database, and start the backend. The script resolves host and port in this order: `--host=...` and `--port=...` flags, exported `CHARFORGE_DEFAULT_HOST` and `CHARFORGE_DEFAULT_PORT`, then those same variables in the root `.env.local`. Unset or empty selected values fall back to `127.0.0.1` and `8000`. For example, set `CHARFORGE_DEFAULT_PORT=8002` in `.env.local` if port 8000 is occupied. `make build` keeps the backend running, so start the worker with `make run` in a separate terminal rather than chaining the commands with `&&`. Binding to a non-loopback address can expose this unauthenticated application to other machines.

For frontend development, run `npm run dev` in `frontend/`; its `/api` proxy connects to port 8000. Restart FastAPI after a production frontend build if it was started before `dist/` existed.

## Credentials and model configuration

Credentials have deliberately been deferred. When ready, configure `OPENAI_API_KEY` in the backend environment or an ignored `.env.local` in the repository root. Never put keys in frontend code, chat, commits, or browser forms. `.env.example` documents available variables without credentials. The model dropdown lists GPT Image 2.6 Flare for faster workflows and GPT Image 2.6 Sunburst for more detail and precise edits. Choose an active studio-wide model in Settings or the top bar; individual OpenAI cards may override it. Select the default option in the top bar to use `OPENAI_IMAGE_MODEL` (or `gpt-image-2.6-sunburst`). A custom environment default or previously saved custom model remains available in the selector. Cards with a blank override use the studio setting.

The JSON model catalog at `backend/app/model_catalog.json` records OpenAI model capabilities and parameter schemas based on the [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting?model=gpt-image-2.6). Each model entry has a lifecycle `status` (`current`, `retiring`, or `deprecated`) and a default `active` boolean: active models appear in the model picker; hidden models remain recorded but are omitted from it. Deprecated entries default to `active: false` and can be reactivated in Manage models. Saved activation preferences take precedence over catalog defaults. Each model also has an `id`, display `label`, `capabilities`, and `parameters`; parameters support `integer`, `number`, `string`, `boolean`, and `enum` types, with `default`, `minimum`, `maximum`, `values`, `pattern`, `format`, `requires`, and `description` metadata as applicable. These are app/adapter declarations, not live verification of upstream model access or compatibility. `custom_model_parameters` defines adapter-level validation for OpenAI IDs not listed in the catalog. The UI reads the catalog through `/api/providers`, and the backend validates OpenAI parameters against it. OpenAI run snapshots retain the selected model metadata as well as parameter values, so retries and revisions use the same capability definition. Set `MODEL_CATALOG_PATH` to an alternate JSON catalog (relative paths are rooted at the repository); restart the application and worker after changing the catalog. Unknown/custom model IDs remain usable with the configured generic OpenAI adapter parameters, but their model-specific capabilities are shown as unknown and are not inferred. ComfyUI capabilities and exposed parameters come from each imported workflow’s graph and mappings rather than the static model catalog.

In **Settings → Manage models**, search catalogued OpenAI models by name, alias, ID, or maker, filter by capability, and save their order, visibility, and friendly aliases. These preferences are stored in the studio database, independently of the catalog, and survive catalog updates. At least one catalogued OpenAI model must remain active. If the studio or environment default is hidden, the next available default is used; existing card overrides and saved run snapshots are not changed. Custom model IDs and ComfyUI workflows are configured separately and are not managed in this submenu.

The application and worker read the same environment file at startup; restart both after changes. OpenAI requests use the standard hosted API, not a ChatGPT subscription. Image generation incurs provider usage charges. No live calls are made by the test suite.

## Workflow

The Character Forge logo returns to the home page; select a character in the library to reopen its workspace. In Settings, **On startup** offers the home page, the last opened character (the default, remembered in this browser), or the last edited character. Edits include character instructions, cards, references, saved tokens, and result selections; viewing a workspace or background generation does not count as an edit. Existing characters without edit history use their creation date until edited. If the last opened character is unavailable, the first available character opens instead.

1. Create a character. Add character instructions and optional source, character (up to three), and style references. Text-only starts are supported.
2. Add cards from editable presets, select a backend, and customize prompts and parameters. Use **Layout templates** to add the built-in Basic set (one card per preset), or save all current cards as a reusable set. Applying a layout adds cards without replacing existing ones and preserves pipeline connections between its cards; it does not copy images, runs, or character instructions. Use **Saved cards** to save, add, or delete reusable individual cards. For a connected card, choose whether to save its connection as metadata or omit it. Connection metadata is informational only: adding a saved card never restores the connection; connect it manually if needed. Both layouts and saved cards retain workflow and model selections.
3. Run cards independently with project references, or connect a parent card and run a pipeline. Running the whole pipeline regenerates all cards; it does not reuse old outputs. A dependent card uses its parent’s chosen result as its source. Multiple parent outputs pause until you select one in the gallery.
4. Review status in Run history, retry failures explicitly, or enter feedback below a gallery image to create a revision using the original saved configuration.
5. Use Token tools to crop/zoom, adjust placement, apply circular masks and frames, and save transparent PNG/WebP images. Download individual images or a character ZIP for manual Foundry import.

No automatic background-removal algorithm is bundled. Ask a capable generation model for transparency, or map a background-removal workflow in ComfyUI. Framing preserves existing alpha; it cannot remove an opaque image background.

## ComfyUI

Set the server URL in Studio settings. In Docker, use `http://host.docker.internal:8188` and configure ComfyUI to accept connections from the container.

Export **API-format** workflow JSON from ComfyUI. Import it in Studio settings and map:

- `prompt` → a text input (required).
- `source`, `character1`–`character3`, `style` → image filename inputs used by the workflow.
- `param:<name>` → an exposed workflow field, such as seed, steps, or guidance.
- Output nodes → nodes whose history outputs contain images (typically SaveImage).

Only connect actual image-conditioning inputs to image roles; the application cannot add reference support to a text-only graph. Every supplied reference must have a mapping. Workflows requiring a source cannot run text-only. When selecting ComfyUI on a card its parameters start empty; add only mapped parameter names. Validate the workflow against the running server to detect missing custom nodes and unavailable model selections. The importer stores versions immutably: import again to make a changed workflow available to new cards.

The worker follows ComfyUI WebSocket events for node progress and available image previews, with history polling for output retrieval and as a fallback if WebSockets are unavailable. Reported percentages describe the current node, not the entire workflow. Cancelling removes queued ComfyUI jobs by ID, but does not interrupt a shared server’s active generation. Cancelling hosted work also cannot guarantee the provider stops billing/execution.

## Persistence and operation

SQLite metadata and uploaded/generated images live in `data/` (override using `DATA_DIR`). Back up this entire directory while the app and worker are stopped. Snapshots store inputs and parameters without API keys. Detached references remain on disk so historical runs stay usable. Alembic owns schema upgrades. Run only one worker per data directory; an exclusive filesystem lock enforces this. In-flight runs become interrupted after a worker restart and require explicit retry. Pending runs resume.

The app is intended for localhost use only, without accounts. Container ports bind to loopback and cross-origin mutation requests are rejected. Do not expose it publicly without authentication and network controls.

## Docker

```bash
docker compose up --build
```

Open http://127.0.0.1:8000. The optional `.env.local` is not copied into images. Both services share a named data volume. Requires modern Docker Compose supporting optional env files.

## Checks

```bash
cd backend
../.venv/bin/python -m pytest -q
cd ../frontend
npm test
npm run build
```

Provider generation is mocked in backend tests. Live OpenAI/ComfyUI smoke tests require credentials/a running server and are intentionally deferred.

## Version control

This directory is a standalone Git repository. If remote creation is unavailable to the connected GitHub integration, create a private repository named `character-forge`, then run:

```bash
git remote add origin https://github.com/YOUR_ACCOUNT/character-forge.git
git push -u origin main
```

## Current boundaries

Single-user local use; one active generation job; 2D output only; manual Foundry import. Google/Nano Banana, 3D meshes, public hosting, authentication, billing, a ComfyUI node editor, and full image painting are outside this release.
