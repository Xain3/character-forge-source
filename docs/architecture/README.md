# Architecture reviews

Use a PR review for feedback on a change. Request a subsystem review when you
need to know how several changes work together or whether an area is ready for
an extension. Reserve application-wide planning for cross-cutting decisions
at major milestones.

After roughly 5–10 related PRs, consider a review. Use judgement about timing.
Review sooner if regressions recur, simple changes become difficult, exceptions
accumulate or people and agents repeatedly need the same constraints explained.
A milestone or a major feature that relies on existing behaviour is also a good
time to check assumptions.

## Run a review

Open the repository root in VS Code. In Copilot Chat, select **Architecture
Reviewer** from the agent picker and choose an available model. The
[agent](../../.github/agents/architecture-reviewer.agent.md) can read and
search the checkout but cannot run Git or fetch PRs. Include the output of
`git rev-parse HEAD` and note any relevant local edits. To compare a PR or
commit range with the checkout, supply the relevant diff or excerpts as
chat context. Without them, the reviewer can still assess the checkout.

Paste this request:

> Review character and card inheritance across deletion, detachment and recovery.
> Use #118, #120 and #121 as starting points. Check override propagation,
> frontend and backend consistency, image references, undo and restoration.
> Trace what happens to local edits and archived versions when a source card
> is removed and a descendant is preserved.

Compare the chat report with the [worked trace](subsystems/inheritance.md#worked-trace).
For example, it should explain why Grandchild keeps its edited prompt while
a hidden override goes to the archive, and distinguish restoring one card
from undoing the branch operation. Check that the tool calls only read or
search and that `git status --short` matches its output before the review.
The maintainer chooses what to archive.

For a journey without a dedicated guide, use the same reviewer. If #125 is
not in the checkout, include the relevant parts of `gh pr diff 125` to
compare its proposal with the current implementation.

> Review image versioning and gallery reuse starting from #122 and #125.
> Trace what happens when a user uploads two images to a card, selects the
> older version and tries to use it as a reference. Which asset is displayed
> and which reaches the next generation? Distinguish steps supported by the
> checkout from those shown only in the supplied diff. Flag missing evidence.

In Codex, invoke `$architecture-reviewer` with the same request. For other
tools, open the [skill and copyable prompt](../../.agents/skills/architecture-reviewer/SKILL.md)
and ask the model to follow it with read-only permissions. The host controls
tool access. To reuse the method elsewhere, copy the whole
`.agents/skills/architecture-reviewer/` directory. It works from local source
and tests without GitHub access or an existing architecture index.

## Choose one journey

Follow dependencies only as far as they affect the outcome. Add a
[subsystem guide](subsystems/TEMPLATE.md) as each area is reviewed.

| Area | Starting question or guide |
| --- | --- |
| [Character and card inheritance](subsystems/inheritance.md) | Which overrides, connections and images survive detachment? |
| Prompt architecture and structuring | Compare normal generation and request-only regeneration of one card. Trace global and project instructions, prompts, feedback and reference roles to the provider. Check ordering, duplicates, intended omissions and whether inherited and local settings preserve identity. |
| Image generation | How do [submission](../../backend/app/service.py), the worker and providers handle retries, cancellation and failures? |
| Image and asset lifecycle | Which [assets](../../frontend/src/features/assets/README.md) survive upload, reuse and deletion? |
| History and recovery | Which state can a user recover from [generation history](../../frontend/src/features/generation/README.md), archives or trash? |
| Project management | How do [projects](../../frontend/src/features/projects/README.md) isolate resources across duplication, import and export? |
| Frontend state | Can a stale response overwrite a newer [workspace](../../frontend/src/workspace/README.md) edit? |
| UI and interaction design | How do keyboard and pointer interactions follow the [design report](../design-report.md) and [frontend conventions](../../frontend/src/README.md)? |
| Backend architecture | Where do [routes](../../backend/app/routes/README.md) hand validation and transactions to [services](../../backend/app/services/README.md)? |
| Testing and infrastructure | Do [fixtures](../../backend/tests/README.md) and [CI](../../.github/workflows/checks.yml) reproduce the relevant failure? |

## Optional passes

Use the same reviewer and [report template](../../.agents/skills/architecture-reviewer/references/report-template.md)
for each pass you need. Choose any available model for each role; see the
[suggested assignments on #130](https://github.com/Xain3/character-forge-source/issues/130#issuecomment-7658681495)
for examples.

- **Scoping:** Identify the journey and relevant changes.
- **Architecture:** Trace behaviour, data integrity, recovery and trade-offs.
- **Simplification and performance:** Look for redundant work and explain how to measure any predicted speed-up.

For consolidation, supply the reports for the same revision and ask the reviewer
to resolve conflicting claims against the implementation. Keep the dated
[assessments](reviews/README.md) and [accepted decisions](decisions/README.md)
linked from the relevant subsystem guide.
