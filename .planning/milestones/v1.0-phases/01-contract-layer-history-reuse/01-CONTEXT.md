# Phase 1: Contract Layer & History Reuse - Context

**Gathered:** 2026-12-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Deliver the foundational TypeScript contract layer (`CONT-01`, `CONT-02`, `CONT-03`) inside `gsd-core/src/`:
1. Normalize `plan-check` (`BLOCKER/WARNING/INFO`) and `code-review` ledger (`critical/warning/info`, prefixes `CR`/`BL`/`WR`/`IN`) into one canonical severity & count model, dropping custom `CRITICAL/HIGH` terms.
2. Map `review-lane-runner.cts` failure/stub outcomes (`ok: true + stubbed: true`, non-zero exit, `ETIMEDOUT`) to typed `dispatch_failed` with failure sub-reasons.
3. Reuse `src/review-history.cts` (`computeOpenFindings`, `computeIdSeed`, `checkReviewIds`) for cross-round finding tracking, adding per-finding `recurrence` tracking and evidence/citation verification with one-level downgrading.

</domain>

<decisions>
## Implementation Decisions

### Severity Normalization & Canonical Model (CONT-01)
- **D-01:** Use `gsd-core`'s native severities directly without inventing a separate `HIGH` tier:
  - `plan-check`: `BLOCKER` / `WARNING` / `INFO`
  - `code-review` (`gsd-core/workflows/code-review.md` & `src/review-history.cts`): `critical` (from `CR`/`BL`) / `warning` (from `WR`) / `info` (from `IN`)
  - Canonical mapping: `BLOCKER ↔ critical`, `WARNING ↔ warning`, `INFO ↔ info`. Do not maintain `CRITICAL/HIGH` in the canonical ledger or report schema.
- **D-02:** Cross-format deduplication: when the same finding appears in both a plan-check/raw review output and the `review-history.cts` disposition ledger, the ledger's latest pass / disposition state is authoritative for open/fixed status; count each deduplicated finding once.

### Failure Mapping Granularity (CONT-02)
- **D-03:** Map all `review-lane-runner.cts` non-usable outcomes (`ok: true + stubbed: true`, non-zero exit, `ETIMEDOUT`, empty output) to typed `dispatch_failed` AND preserve a structured failure sub-reason (`timeout` | `idle_timeout` | `non_zero_exit` | `empty_output`) so Phase 2 retry/stop-loss logic can branch cleanly.

### Recurrence & Alias Matching (CONT-03)
- **D-04:** Prefer strict/conservative merging to prevent wordplay loops ("宁严勿漏"): if a model rewords a finding's title across rounds, treat it as the same recurring finding (`recurrence += 1`) when it matches on `(evidence file + dimension)` (code review) or `(plan + dimension + required_property)` (plan check).

### Evidence & Citation Verification (CONT-03)
- **D-05:** Distinguish plan findings from code findings when verifying evidence:
  - **Code findings**: reuse `review-lane-runner.cts` `extractCitations` / `noteUnresolvedCitations` against real `file:line` targets.
  - **Plan findings**: verify against disk `*-PLAN.md` files that the cited `plan` / `task` ID actually exists (non-empty `required_property` + `description` alone is insufficient if the cited task/plan does not exist on disk).
- **D-06:** Missing/invalid evidence triggers a **one-level downgrade** (`BLOCKER → WARNING`, `WARNING → INFO`, tagged `downgraded`), while preserving `preDowngradeSeverity` on the normalized record so `zero_warning` gates in Phase 2 cannot be bypassed by omitting citations.

### Claude's Discretion
- Exact TypeScript module file naming (`src/dispatch-contract.cts` or split helpers) and internal helper signatures, provided they follow `CONVENTIONS.md` (`export = ...`, `.cjs` relative imports).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Core Contracts & Workflows
- `gsd-core/references/revision-loop.md` — Check-Revise-Escalate flow, `## Issues` schema (`plan`, `dimension`, `severity`, `required_property`, `description`, `task`, `fix_hint`), `REVISION_CONFLICT` protocol
- `gsd-core/references/agent-contracts.md` — Completion markers (`sentinel-match`, `artifact+query`, `structured-return`)
- `gsd-core/workflows/code-review.md` — Frontmatter parsing (`critical|blocker`, `warning`)
- `agents/gsd-code-reviewer.md` — `BLOCKER`/`WARNING` classification rules
- `agents/gsd-plan-checker.md` — `BLOCKER`/`WARNING`/`INFO` and `<issue_structure>`

### Existing `src/` Modules to Reuse
- `src/review-history.cts` — `ID_PREFIXES` (`CR/BL/WR/IN`), `SEVERITY_OF_PREFIX`, `computeOpenFindings`, `computeIdSeed`, `checkReviewIds`
- `src/review-lane-runner.cts` — `writeReviewOrStub`, `emptyOutputDiagnosis`, `extractCitations`, `noteUnresolvedCitations`, `stampUngroundedReview`

### Codebase Map
- `.planning/codebase/ARCHITECTURE.md` — Module layering and `.cts` → `.cjs` build flow
- `.planning/codebase/CONVENTIONS.md` — Coding conventions, `export =` CJS style, error handling
- `.planning/codebase/TESTING.md` — `node:test` + `assert/strict` patterns

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/review-history.cts`: Already implements `ID_PREFIXES = ['CR', 'BL', 'WR', 'IN']`, `SEVERITY_OF_PREFIX`, `computeOpenFindings`, and `renderCarriedFindings`.
- `src/review-lane-runner.cts`: Already implements `extractCitations`, `noteUnresolvedCitations`, `stampUngroundedReview`, and `emptyOutputDiagnosis`.

### Established Patterns
- All `src/*.cts` files compile to `gsd-core/bin/lib/*.cjs` via `npm run build:lib`.
- Tests live in `tests/*.test.cjs`, use `node:test` and `node:assert/strict`, and import compiled `gsd-core/bin/lib/*.cjs`.

### Integration Points
- Phase 1 produces pure contract/normalization/history-extension functions in `src/` consumed by Phase 2 (`dispatch-loop`) and Phase 3 (`gsd-tools.cjs` wiring).

</code_context>

<specifics>
## Specific Ideas

- User verified and confirmed that `gsd-core`'s `code-review.md` parses `critical`/`blocker` and `warning` (no `high` tier), and `plan-check` uses `BLOCKER`/`WARNING`/`INFO`.
- Keep terminology plain and deterministic; avoid inventing parallel severity tiers.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within Phase 1 scope.

</deferred>

---

*Phase: 01-contract-layer-history-reuse*
*Context gathered: 2026-12-28*
