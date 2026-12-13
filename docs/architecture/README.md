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
Reviewer** from the agent picker, choose an available model and paste the
following request. Supply the checkout SHA or relevant diffs as context if
needed. The [agent](../../.github/agents/architecture-reviewer.agent.md) has
only read and search tools, so it may lack access to Git history or PRs.

> Review character and card inheritance across deletion, detachment and recovery.
> Use #118, #120 and #121 as starting points. Check override propagation,
> frontend and backend consistency, image references, undo and restoration.
> Trace what happens to local edits and archived versions when a source card
> is removed and a descendant is preserved.

Compare the chat report with the [worked trace](subsystems/inheritance.md#worked-trace).
Look for evidence about visible and hidden cards, what a restore actually
does, and any unanswered questions. The maintainer chooses what to archive.

To try a review without a dedicated guide, change the request alone.

> Review image versioning and gallery reuse starting from #122 and #125.
> Upload two images to a card, select the older version, then try using it as
> a reference. Which asset is displayed and which reaches the next generation?
> Identify any steps that only exist in a proposed change.

In Codex, invoke `$architecture-reviewer` with the same request. For other
tools, open the [skill and copyable prompt](../../.agents/skills/architecture-reviewer/SKILL.md)
and ask the model to follow it with read-only permissions. The host controls
tool access. To reuse the method elsewhere, copy the whole
`.agents/skills/architecture-reviewer/` directory. It works from local source
and tests without GitHub access or an existing architecture index. To use the
VS Code agent too, copy its definition to `.github/agents/` alongside that setup.

## First use in another project

If the project has no review storage convention, the reviewer suggests a
destination and an alternative at the end of the first assessment. To skip
future suggestions across chats, a maintainer can record a `Review storage:`
line in the project's instructions or architecture index, including
`Review storage: chat only` to opt out. The reviewer never writes that line
or publishes an assessment. Without a recorded choice, a new chat may offer
the suggestion again.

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
for each pass you need. Model choices are suggestions when available.

- **GPT-6.1 Terra (Medium)** can scope recent changes or consolidate supplied reports.
- **GPT-6.3 Astra (High)** can trace behaviour, integrity, recovery and trade-offs.
- **Gemini 4 Neon** can look for simplifications and propose how to measure performance changes.

For consolidation, supply the reports for the same revision and ask the reviewer
to resolve conflicting claims against the implementation. Keep the dated
[assessments](reviews/README.md) and [accepted decisions](decisions/README.md)
linked from the relevant subsystem guide.
