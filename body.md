Prompt assistance (`services/prompt_suggestions.py`) and image generation/editing (`model_catalog.py`, `service.py`, `providers.py`, `worker.py`) previously resolved providers, models, credentials, capabilities, and errors independently. This introduces a shared backend provider registry and operation-based resolver so all four operations share one resolution path while keeping provider-specific HTTP payload construction inside adapters.

### Shared Provider Registry & Operation Resolver
- Added `backend/app/model_resolution.py` defining explicit operations (`text_output`, `text_with_image_input`, `image_generation`, `image_editing`), typed errors (`ResolutionError`, `ProviderUnavailableError`, `UnsupportedOperationError`), `ProviderSpec` registration (`openai`, `comfyui`, `custom_chat`, plus `register_provider`/`unregister_provider`), and `ResolvedTarget` (with `credential` excluded from `repr`).
- Extended `backend/app/model_catalog.py` with `text_output`/`image_input` capability validation and generic provider catalog lookups (`catalog_provider`, `default_model_for_provider`).
- Enforced server-side credential isolation: `custom_chat` (`PROMPT_BASE_URL`) strictly reads `PROMPT_API_KEY` without falling back to `OPENAI_API_KEY` and permits plain HTTP only on `localhost` / loopback endpoints.
- Added `provider_inventory()` to expose a secret-free inventory of providers, models, imported ComfyUI workflows, operation availability, and `availability_reason` metadata.

### Adapter & Feature Integration
- Added `providers.chat_completions` in `backend/app/providers.py` and wired `providers.validate()` / `providers.generate()` through `resolve_snapshot_target()` and registered `image_adapter`s, preserving queued worker runs, progress, cancellation, and retries.
- Updated `backend/app/services/prompt_suggestions.py` and `backend/app/routes/studio_settings.py` to resolve wand targets via `resolve_prompt_target()` and dispatch through the resolved `text_adapter`, keeping prompt composition (`prompts/assistance.json`) separated from provider transport.
- Updated `backend/app/service.py` to record `provider` alongside `model` or `workflow` in immutable run snapshots so retries retain their resolved target when defaults change.
- Replaced hardcoded `'openai'` / `'comfyui'` checks in `backend/app/domain.py`, `backend/app/reference_limits.py`, `backend/app/services/studio_settings.py`, `backend/app/services/template_support.py`, and `backend/app/preset_updates.py` with registry queries (`is_image_provider`, `uses_workflows`, `resolve_image_model`).

### Types, Documentation & Coverage
- Extended `ProviderInfo` and `ModelInfo` in `frontend/src/workspace/workspaceTypes.ts` with optional `OperationAvailability`, `available`, `availability_reason`, `operations`, and `prompt_model` fields.
- Documented operation resolution, model precedence (card override → Studio default → environment → active catalog default), missing/disabled/retiring/deprecated model behavior, ComfyUI workflow resolution, and credential isolation in `README.md`.
- Added `backend/tests/test_model_resolution.py` tracing wand, card generation, and image editing through the shared resolver, verifying credential/inventory isolation, retry snapshot retention across default changes, ComfyUI workflows without hosted model IDs, and registering a new provider without duplicating per-feature selection logic.

### Example: Registering a Provider
```python
from app.model_resolution import (
    IMAGE_EDITING,
    IMAGE_GENERATION,
    TEXT_OUTPUT,
    ProviderSpec,
    register_provider,
)

register_provider(
    ProviderSpec(
        id='acme',
        name='Acme Studio',
        operations=frozenset({TEXT_OUTPUT, IMAGE_GENERATION, IMAGE_EDITING}),
        credential_resolver=lambda: (os.getenv('ACME_API_KEY'), 'Set ACME_API_KEY.'),
        endpoint_resolver=lambda op, ctx: (httpx.URL('https://api.acme.example/v1'), None),
        text_adapter=acme_text_adapter,
        image_adapter=acme_image_adapter,
    )
)
```

### Operation eligibility and settings

An installation without an eligible image default now shows that state and rejects unconfigured runs. Final reference checks cover revisions and pipeline sources. ComfyUI workflows with required images advertise editing only, and a blank ComfyUI URL disables the provider without blocking settings saves. The wand checks image input through the same resolver used for requests.

Verified with 588 backend tests, 146 frontend tests, the production build, lint and formatting checks, and Chrome at desktop and mobile sizes.

## Screenshots

<details>
<summary>Desktop settings with no default image model and ComfyUI disabled</summary>

![Desktop Studio settings](./settings.png)
</details>

<details>
<summary>Mobile settings with no default image model</summary>

![Mobile Studio settings](./mobile.png)
</details>

<!-- START COPILOT CODING AGENT SUFFIX -->

- Fixes #162
