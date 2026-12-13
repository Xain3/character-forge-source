**How to use this template**

Start the report at **Subsystem assessment** below. Label each finding's
evidence and each journey result with the strongest level that supports that
specific claim. Confidence is a separate judgement. If the failure depends on
an unverified assumption, classify it as a potential risk, not a confirmed defect.

| Evidence level | What it establishes |
| --- | --- |
| Runtime verified | A supplied execution record shows this outcome. Cite the run, revision and relevant result; do not run it yourself. |
| Test asserted | A test explicitly checks this outcome. Cite the assertion, not just the setup. Reading it does not establish that it passed. |
| Code established | The implementation directly establishes this behaviour. Cite the controlling condition or operation. |
| Inferred | The outcome depends on combining paths or assumptions. Cite each relevant path and explain the missing link. |
| Unverified | Available evidence cannot settle the claim. State what observation would settle it. |

Make citations readable after copying as plain text. Show the repository-relative
path and symbol or line in the visible text, for example `src/cards.ts:42 — restoreCard`.
Link to the source when possible. For external evidence, identify the report
or run and the relevant section or step. Never invent a location.

# Subsystem assessment — [journey] — [YYYY-MM-DD]

- **Scope** — [question, starting changes, boundaries and exclusions]
- **Reviewed commit** — [SHA, relevant local changes or unavailable revision]
- **Limitations** — [missing history, unexamined paths and runtime evidence]
- **Readiness for [next change]** — [brief judgement, reasons and prerequisites]

## Findings in priority order

| Finding | Severity | Confidence | Effort | Priority |
| --- | --- | --- | --- | --- |
| F1 — [consequence] | [impact] | [certainty] | [estimate] | [when and why] |

Repeat all six labelled fields below for each finding, using the same ID as
the priority table. If there are no actionable findings, replace the table
and finding sections with that conclusion. Still report the journeys and gaps.

### F1 — [short title, repeat for each finding]

- **Classification** — [confirmed defect, potential risk or optional improvement]
- **Consequence** — [who is affected, trigger, expected outcome and observed or predicted outcome]
- **Evidence** — [level, claim and citation for each supporting or conflicting fact; identify any coverage gap]
- **Assessment** — [justify severity by impact and confidence by evidence and remaining uncertainty]
- **Action** — [smallest useful change or investigation, benefit, effort and priority]
- **Risk** — [what could regress, how to verify and what would change the conclusion]

## Journeys traced

Use one row per step, including failure or recovery. Do not treat separate
assertions about individual steps as proof of the combined sequence.

| Action | Expected outcome and basis | What the evidence supports | Code or test citation |
| --- | --- | --- | --- |
| [step] | [rule or assumption] | [level and result] | [path and symbol or line, run reference, or missing evidence] |

## Choices worth preserving

[Explain the constraint each choice addresses and what would break if changed.
Link relevant decisions or flag where rationale is inferred.]

## Open questions and follow-up

[List missing coverage, evidence needed and work to resolve before extending
the subsystem. When archiving, add status and related records for each ID.]
