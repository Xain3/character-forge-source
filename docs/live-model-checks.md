# Manual checks for writing and image models

Use this checklist when adding a model or changing authentication, request
serialization, response parsing or provider capabilities. Run only the affected
cases. Keep live requests out of CI, pytest, startup scripts and scheduled jobs.

## Check access first

From the repository root after `uv sync`, use an interactive terminal with
`GEMINI_API_KEY` supplied by your secret manager in the process environment.
The script requires that variable even if Studio has a saved credential.
Choose **one** changed model. These examples only request Google model metadata.

```sh
.venv/bin/python backend/manual_gemini.py text gemini-3.8-flash
.venv/bin/python backend/manual_gemini.py image gemini-nano-banana-3
```

The script exits before generation on missing credentials, a failed model
lookup, a mismatched model ID or missing generateContent support. A successful
lookup cannot guarantee generation permissions, billing or remaining quota.
Stop on authentication or quota errors. After a timeout, check usage before
trying again. Never include keys, request headers or private assets in reports.

## One optional paid request

Add `--generate` and type the exact model ID when prompted. The lookup runs again
before confirmation. Each invocation allows one generation request with no
automatic retry. Use a small supported size first. Higher resolutions can cost more.

```sh
.venv/bin/python backend/manual_gemini.py text gemini-3.8-flash --generate
.venv/bin/python backend/manual_gemini.py image gemini-3.1-flash-image --size 512 --ratio 9:16 --generate
```

The probe uses the backend resolver and Gemini adapter. Check the printed
sentence for the fox and red scarf, or inspect the decoded image at the printed
temporary path. Compare its dimensions with the provider's resolution tier and
aspect ratio. Omitted image settings use provider defaults. Delete local samples
when finished.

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
