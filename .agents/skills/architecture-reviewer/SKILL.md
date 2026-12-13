---
name: architecture-reviewer
description: Review how a subsystem or user journey works across changes. Use only when explicitly asked for a read-only architecture assessment, with optional PRs, a commit range or a planned feature.
disable-model-invocation: true
---

# Review a subsystem

Work read-only. Leave the working tree untouched. Use only inspection tools.
Do not run builds, tests or other commands that may write files. Do not post
comments, open issues or pull requests, or save the report. Return it in chat.

1. **Define the question.** Identify one subsystem or journey, the outcome a
   user relies on and the next feature or milestone, if given. Ask for the
   scope if it is missing. Record the reviewed commit and any local changes
   that affect the assessment. If the revision is unavailable, say so.
2. **Find the evidence.** Read repository instructions, relevant folder guides,
   prior reviews and accepted decisions. Look for an architecture index such as
   `docs/architecture/README.md`. When guides are absent, start at a user action
   or public API and locate its callers, data owners and tests by searching
   the repository. State which expectations you inferred.
3. **Trace current behaviour.** Use supplied changes or commit ranges to find
   starting points. Check which changes are present in the reviewed revision.
   If history is inaccessible, continue from the available files and flag the
   gap. Follow dependencies beyond the diff where they affect the outcome.
   Apply the [review checklist](references/review-checklist.md) to a realistic
   sequence and a failure or recovery path.
4. **Report the evidence.** Follow the [report template](references/report-template.md).
   Keep its headings, journey table and all six labelled fields per finding.
   Use its evidence levels and citations even when summarising multiple passes.
   Resolve conflicting claims against the evidence or leave them explicitly
   open. Rank recommendations by practical impact on the next change.
5. **Check the report.** Apply the [final checks](references/review-checklist.md#before-returning-the-report)
   before replying in chat. State what is missing rather than dropping a
   required field or presenting an inference as an observation.

## Reusable prompt

> Review [subsystem or journey] in the current checkout. Start with [optional
> PRs or commit range]. Read the relevant guides, earlier reviews and decisions.
> Trace [actions] through the implementation and tests, including interactions
> with [related features]. Apply the checklist. Explain what you established,
> what remains unclear and which choices to preserve. Recommend changes with a
> concrete benefit and prioritise work before [feature or milestone]. Return
> the read-only assessment in chat using the report template.
