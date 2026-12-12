# Subsystem review checklist

- **Trace a sequence.** Start with concrete data. At each step record the
  action, expected result, observed or inferred result and evidence. Follow
  changes through the interface, validation, storage and subsequent reads.
  Compare equivalent entry points, including individual and bulk operations.
- **Check integrity.** Track identities, ownership, permissions and references
  across boundaries. What survives a retry, stale confirmation, partial failure
  or restore? Check that a rejected operation leaves a usable state. Establish
  which recovery actions actually exist.
- **Find competing rules.** Where is the authoritative value chosen? Look for
  duplicate calculations, conflicting defaults, responsibilities in the wrong
  layer and fragile dependencies on ordering or timing. Compare client and
  server behaviour for the same input.
- **Try a foreseeable extension.** Trace where one proposed change would need
  edits. Identify exceptions, obsolete compatibility paths and opportunities
  to remove or consolidate code. Check for remaining callers and older data
  before recommending removal. Explain what becomes simpler, what could break
  and how to check it. For predicted speed-ups, name the workload, baseline
  and metric a maintainer could use to measure the difference.
- **Compare intent and evidence.** Match each important rule to documentation,
  decisions and test assertions. Look for gaps between individually tested
  steps. Distinguish an undocumented choice from a demonstrated defect.
  State which additional observation would settle each uncertainty.

## Before returning the report

- Compare the draft with the [report template](report-template.md). Check
  the journey table, matching finding IDs and all six fields per finding.
- Check each material claim against its citation. Would a reader who copied
  only the visible text find the exact decision, code, assertion or run?
- Check the evidence level for each conclusion, especially across steps.
  Look for counterexamples and narrow or qualify claims they contradict.
  Never report a test as passed just because its assertions match.
- Justify severity and confidence separately. For each recommendation, name
  a regression risk, how to check it and what would change the conclusion.
