# Character Forge repository guidance

## Worktree orientation

- At the start of each task, verify the shell's current directory and Git worktree root (`pwd` and `git rev-parse --show-toplevel`). Treat the worktree selected for the task as authoritative and derive paths from its root; do not reuse absolute paths from another checkout or chat.
- If a command or file cannot be found, first check the working directory, worktree, and checkout-specific environment before assuming it is missing. For a fuller preflight, use the [worktree-orientation skill](.agents/skills/worktree-orientation/SKILL.md).

## Stack and layout

- The application is a local FastAPI/SQLAlchemy backend and a React/TypeScript/Vite frontend.
- `backend/app/main.py` assembles the HTTP API, shared dependencies, and static frontend serving. HTTP boundaries are in `routes/`, with corresponding operations and shared feature helpers in `services/`. Routers receive session, data-directory, and shared-operation providers from `main.py` at request time so isolated test overrides remain effective. `domain.py` defines strict Pydantic request models and graph validation. `service.py` builds immutable run snapshots and submits pipeline runs. `worker.py` is the single polling generation worker. `providers.py` adapts OpenAI Images and imported ComfyUI workflows.
- `backend/app/db.py` uses one SQLite database and JSON `Record` bodies. `DATA_DIR` controls the database and assets directory; the default is `data/`. Alembic migrations live in `backend/migrations/`.
- `frontend/src/main.tsx` initializes the frontend. `frontend/src/Workspace.tsx` owns workspace state and coordinates the feature views and workspace modules. Vite proxies `/api` to `127.0.0.1:8000` in development.
- `common/scripts/studio.py` supervises migration, the API, and optionally the worker. `common/config/config.json` is the backend/frontend language configuration.

## Setup and running

Requires Python 3.12+ and Node.js 20.19+.

In WSL, if `npm` resolves to the Windows installation or reports that it cannot find `node`, use nvm to select an installed Linux Node.js version meeting the minimum above (initialize nvm first if needed). Run frontend commands from `frontend/`, where `package.json` lives.

```bash
uv sync
cd frontend && npm ci
cd ..
make start-build
```

- `make start` migrates the database and runs the API plus worker with an existing frontend build.
- `make start-build` builds the frontend first; it then migrates and starts the API plus worker.
- `make build` builds/migrates and starts only the API; start the worker separately with `make run`.
- `make stop` stops this checkout's launcher/API/worker/frontend processes on Linux.
- Custom launcher invocation: `.venv/bin/python common/scripts/studio.py --with-worker --skip-build --host 127.0.0.1 --port 8002`.
- Separate development processes: run `npm run dev` in `frontend/`, and run `../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000` from `backend/`. Run `../.venv/bin/python -m app.worker` from `backend/` only when generation processing is needed.

The API is intended for localhost use and rejects cross-origin mutations. Do not expose it publicly without authentication/network controls.

## Build, test, and checks

- When working from the repository root, prefer the relevant `make` target when one covers the task; use direct commands when no suitable target exists.

Frontend build (type-check plus Vite build):

```bash
cd frontend
npm run build
```

Full frontend tests:

```bash
cd frontend
npm test
```

Frontend linting and formatting checks:

```bash
cd frontend
npm run lint
npm run format:check
```

To apply the configured frontend formatting:

```bash
cd frontend
npm run format
```

Python linting (Ruff):

```bash
uvx ruff check .
```

One frontend test file:

```bash
cd frontend
npm test -- src/shared/SizeControl.test.tsx
```

Full backend suite:

```bash
cd backend
../.venv/bin/python -m pytest -q
```

One backend test file:

```bash
cd backend
../.venv/bin/python -m pytest -q tests/test_project_lifecycle.py
```

One backend test by name:

```bash
cd backend
../.venv/bin/python -m pytest -q tests/test_project_lifecycle.py -k 'test_name_fragment'
```

Database migration:

```bash
cd backend
../.venv/bin/python -m alembic upgrade head
```

Wrapper for both suites (`common/scripts/run_test.py`): `make test` runs everything; pass options through `ARGS`. Files are grouped by extension (`.py` to pytest, frontend files to vitest), and `--pytest-args`/`--vitest-args` forward extra options to each runner:

```bash
make test ARGS="--backend"
make test ARGS="backend/tests/test_studio.py frontend/src/shared/SizeControl.test.tsx"
make test ARGS='--backend --pytest-args "-k name_fragment -x"'
```

CI selects frontend and backend checks by changed paths on PRs. Shared changes select both. Markdown and `docs/` changes alone skip application checks. Draft PRs run frontend formatting, lint and type-checking and backend Ruff where applicable. Ready PRs run the affected suites. Pushes to `main` that trigger application checks run both suites.

Dependabot PRs limited to one ecosystem's dependency files run that ecosystem's tests and audit, skip formatting and Ruff, and keep the production frontend startup check on ready PRs. Python-only updates build the frontend assets with Vite for that check. Workflow changes retain both suites. The Security workflow scans Git history on every PR.

To run both full suites on a draft, select **Actions > Checks > Run workflow** and choose the PR branch. Manual runs ignore path filters and draft status.

Docker:

```bash
docker compose up --build
```

## Backend conventions

- Set `DATA_DIR` to an isolated temporary directory before importing backend app modules in tests. SQLite engines and paths are resolved at import time.
- In `test_project_lifecycle.py` and `test_studio.py`, tests replace `main.Session`, `service.Session`, and `worker.Session` with a fixture sessionmaker and patch `DATA` when they need isolated assets/database state.
- Pydantic request classes in `domain.py` forbid extra fields. Add matching validation there for API payload changes and keep route behavior consistent with `Strict`.
- Generation work is a persisted run/snapshot workflow: `service.submit()` creates run records, `worker.tick()` claims queued work, and `providers.generate()` performs provider-specific work. Preserve status transitions and the worker lock assumptions.
- `provider.validate()` and model parameter metadata are part of run validation. ComfyUI mappings must reference real workflow nodes/fields and image roles must match the workflow mapping.
- Alembic owns schema changes; add migrations rather than modifying SQLite state manually. The initial migration creates SQLAlchemy metadata.
- Keep provider credential storage, resolution and use on the backend. The only browser entry exception is the write-only setup flow described below. Use fake credentials and mocked providers in tests.
- Back up `DATA_DIR` only while the app and worker are stopped. Run only one worker per data directory.

### Provider credential setup

- Follow [#187](https://github.com/Xain3/character-forge-source/issues/187) for trusted, single-user local installations. Disable browser credential management unless the deployment enforces loopback-only access. Validate Host and Origin against explicit allowlists and require CSRF protection for mutations. Developer mode grants no authority.
- A dedicated setup page may accept a new or replacement key transiently. Enforce a restrictive Content Security Policy that blocks framing, exclude third-party resources and custom themes, and submit only to the same-origin backend. Clear the input on submission or cancellation. Never persist keys in the browser or include them in frontend code, URLs, history or autosave.
- Never return or prefill secret values. Return only safe status and source metadata. Exclude secrets from the Studio database, logs, diagnostics, validation errors, snapshots and exports. Keep managed credentials scoped to their provider and destination. Never automatically import environment keys or silently switch sources.
- Keep provider credential resolution separate from access to Character Forge. Application authentication and provider OAuth are possible future work, outside #187.

## Frontend and localization conventions

- Keep `main.tsx` and `Workspace.tsx` at the source root as application entry and orchestration points. Place feature-specific modules and their tests under `src/features/<area>/`, workspace coordination under `src/workspace/`, reusable components and utilities under `src/shared/`, localization code under `src/i18n/`, catalogs under `src/locales/`, and global styles under `src/styles/`. Group new code by responsibility and area, and keep tests alongside the modules they exercise. See [the frontend structure guide](frontend/src/README.md) for folder purposes and criteria for new boundaries.

- Split growing frontend code by responsibility: keep startup, project lifecycle, feature views, and reusable calculations in focused modules. When extracting a large component, assess the destination as well; moving unrelated responsibilities together does not resolve the complexity.
- Keep state and side effects with their owner. Pass extracted components the data and actions they need, and keep cross-feature coordination in the workspace or a focused hook. Preserve async safeguards such as the gallery's protection against stale project refreshes after deletion.
- Treat long files, unrelated state, and growing prop lists as prompts to examine boundaries, not as hard limits. Prefer cohesive responsibilities over splits made solely to reduce line counts.
- For behavior-preserving frontend refactors, run the build, lint, formatting check, and relevant tests. Pay particular attention to asynchronous navigation, stale responses, saving before navigation, and error handling when affected.
- Consult [the design report](docs/design-report.md) for visual primitives, theming, shared components and intentional overrides when changing the interface. Keep it current when those patterns change.
- Use `frontend/src/i18n/i18n.ts` for interface text and `frontend/src/i18n/diagnosticsI18n.ts` for console/frontend diagnostics. Interface catalogs are in `frontend/src/locales/en/{interface,workspace,components}.json`; diagnostic text is in `diagnostics.json`.
- Use complete i18next messages with named interpolation and plural forms. Render frontend-generated failures with `InterfaceError(key, values)` and `interfaceError(error)`. Arbitrary backend/provider details remain verbatim; do not interpret them as translation keys.
- Do not translate user-authored prompts/names, model IDs, saved snapshots, or provider output. Format dates/numbers/lists through the helpers in `i18n.ts`.
- Frontend tests run under jsdom/Vitest and generally mock `fetch`, `EventSource`, localStorage, and browser APIs. Use `@testing-library/react` queries and keep test cleanup/localStorage isolation in place.
- The `api()` helper in `frontend/src/shared/api.ts` adds `/api`, serializes JSON/FormData bodies, converts non-OK responses to errors, and returns parsed JSON.
- Production builds use `frontend/dist/`; restart FastAPI after rebuilding a production frontend if the backend process started before `dist/` existed.

## Configuration and persistence

- Root `.env.local` is shared by the API and worker. Exported environment variables take precedence over `.env.local` values.
- Important variables are listed in `.env.example`: `OPENAI_API_KEY`, `OPENAI_IMAGE_MODEL`, `MODEL_CATALOG_PATH`, `COMFYUI_URL`, `DATA_DIR`, `CHARFORGE_DEFAULT_HOST`, and `CHARFORGE_DEFAULT_PORT`.
- `CHARFORGE_CONFIG_PATH` can point to an alternate backend language config. Restart both API and worker after config/model catalog changes.
- Docker uses one named `studio-data` volume for app and worker. ComfyUI from Docker is reachable through `host.docker.internal:8188`.

## Commits guidelines

- Use clear and descriptive commit messages.
- Follow the conventional commits format: `<type>(<scope>): <subject>`.
- Types include `feat`, `fix`, `docs`, `style`, `refactor`, `test`, and `chore`.
- Scope should indicate the area of the code affected.
- Subject should be concise and written in the imperative mood.
- Include a detailed body if the change is not self-explanatory.
- Reference relevant issues or pull requests when applicable.
- Warn of any breaking changes introduced by the commit.
- Use the `BREAKING CHANGE:` footer to describe the impact and migration steps if applicable.

## Pull request guidelines

### Collection UI verification

For changes to collection screens or shared controls, exercise the affected
views in a browser at **320, 390, 768 and 1366 CSS pixels** wide. Use isolated
sample data. Follow the [collection conventions](docs/design-report.md#collection-design-conventions)
and apply the relevant rows below to each changed workflow.

| Scenario | What to verify |
| --- | --- |
| Empty, one item, then 12–20 items | Empty-state guidance and creation remain reachable. One item keeps a reasonable width. Populated rows align and scroll normally. |
| Maximum accepted name and a long unbroken string | Titles, messages, tags and dialog headings wrap without hiding controls. Check the page and individual containers for overflow. |
| Multiple folders and tags | Combine search, sorting and filters, collapse the panel, switch applicable tabs and clear filters. Check visible counts and zero matches. |
| Portrait, landscape, square and missing images | Check proportions, placeholders, badges, uploads and thumbnail actions in grid and list views. |
| Mixed statuses, revisions and expanded details | Open previews, snapshots, menus and dialogs. Check that the selected revision, status, message and available actions agree. |
| Partially and fully hidden selections | Select several items, filter and change views. Verify the operation scope, clear hidden selections where offered and confirm that visible selections survive. |
| Keyboard and narrow layouts | Tab through controls, open and dismiss dialogs, check focus return and exercise touch-sized controls. Check for overlap, clipping and unintended horizontal scrolling. |

Run the automated Chromium checks from `frontend/` after installing dependencies.
Install the matching browser once and again after Playwright upgrades.

```bash
npx playwright install chromium --only-shell
npm run build
npm run test:responsive
```

The frontend CI job runs these checks after a non-draft build and retains failure artifacts for seven days. The tests serve the production build on loopback with mocked API responses.
Rebuild after frontend changes. For one width use `npm run test:responsive -- --project=320`.
Inspect failure screenshots and traces in `frontend/test-results/`. Record the
widths and states exercised in the PR and identify any gaps in coverage.
Use the screenshot guidance below for visual review.

### Screenshots for user-interface changes

For every pull request that changes the rendered interface or
user-facing frontend behavior:

- Run the application and exercise the affected screens in a browser.
- Prefer the current IDE or harness's integrated browser for browser checks when one is available and can exercise the app. Use Playwright with Chrome when no suitable integrated browser is available, or when Playwright/Chrome provides capabilities or resources that are relevant to the task.
- Capture screenshots showing the implemented outcome.
- Upload and embed the screenshots in the pull request description
  under a "Screenshots" heading; local file paths are not sufficient.
- Put each screenshot in its own collapsible `<details>` section with a
  `<summary>` caption so the description stays readable.
- Include relevant states and desktop/mobile views when affected.
- Update screenshots after subsequent changes that alter the result.
- If screenshots cannot be captured, explicitly state why in the PR
  description. Do not claim visual verification was completed.

For screenshot storage, use the
[screenshot-upload skill](.agents/skills/screenshot-upload/SKILL.md). Prefer
GitHub CLI's `--attach` flag to upload screenshots directly into the PR
description. Use the configured Google Cloud Storage bucket only if GitHub CLI
attachment is unavailable or cannot provide a reviewer-accessible image. Embed
a URL that PR reviewers can access; a `gs://` path alone is not an embedded
image. Do not change bucket access policies to make screenshots public. If no
approved upload method can provide an accessible image URL, explain the
limitation in the PR description.
