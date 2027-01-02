# Phase 2: Deterministic Dispatch Loop & Verify Runner - Context

**Gathered:** 2026-12-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Deliver the host-agnostic TypeScript deterministic loop controller (`src/dispatch-loop.cts`), `verify-runner` (`src/dispatch-verify.cts`), and write-protection/diff-audit guards (`LOOP-01` through `LOOP-06`), plus the 2 small Phase 1 carry-overs (`code` alias refinement and default `scope: 'all'` / `unchecked` safety).

</domain>

<decisions>
## Implementation Decisions

### Loop Cap & Escalation Presentation
- **D-01 (`max_rounds`):** Default `workflow.dispatch_loop.max_rounds = 3` (matching `gsd-core` `revision-loop.md`, configurable to `2`). Stall detection (`in-scope count >= prev_count`) still escalates early before hitting round 3.
- **D-02 (Arbitration UI):** In interactive sessions, surface a structured `ESCALATED` payload with selectable options for the host UI (`ask_question` / CLI gate prompt). In `--auto` / unattended mode, halt immediately and write the full escalation details to `DISPATCH-STATE.json` and the phase report without blocking.

### Recurrence Alias Refinement & Phase 1 Carry-Overs
- **D-03 (Same-file Bug Separation):** Refine `src/dispatch-contract.cts` code-finding alias matching so two findings in the same file only merge as the same recurring issue if their lines are within `±15` lines OR their title tokens have meaningful overlap (preventing two independent bugs at line 10 and line 200 from colliding, while still catching title rewording).
- **D-04 (Safe Defaults & Drift Gate):**
  - Default `loadOpenFindingsWithHistory` `scope` to `'all'` so `info` findings are never silently dropped unless explicitly filtered.
  - When `verifyFindingEvidence` receives no `ctx` (`repoRoot`/`phaseDir`/`fileExists`/`readFileBounded`), mark `evidenceStatus: 'unchecked'` rather than silently treating it as verified.
  - Treat `driftCount > 0` as blocking in `EVALUATING` (fail-closed against drifted `HIGH/MEDIUM/LOW` or `finding/affected_field/suggested_fix` payloads).

### Deterministic Verify Runner
- **D-05 (`verify-runner` Timeout):** Default per-command timeout is `120_000` ms (120s, configurable via `workflow.dispatch_loop.verify_timeout_ms`). Commands come exclusively from user `.planning/config.json` (`workflow.dispatch_loop.verify_commands`), run with `cwd = repoRoot`, and truncate `stdout`/`stderr` cleanly; non-zero exits or timeouts emit in-scope `critical` (`BLOCKER`) findings counted in both gate and stall checks.

### State Persistence & Write Protection
- **D-06 (`DISPATCH-STATE.json` & Snapshot/Diff Audit):**
  - Persist `version`, `iteration`, `maxRounds`, `prevIssueCount`, `conflictCount`, `previousConflictProperty`, `openFindingIds`, `recurrenceMap`, `backlogFindings`, and `arbitrationHistory` in `.planning/phases/<dir>/DISPATCH-STATE.json`.
  - Protected `.planning/{PROJECT,ROADMAP,STATE}.md` use controller file-level hash/copy snapshots pre-dispatch and post-round restore + `ESCALATED` on tampering.
  - Code write roles require a clean git working tree pre-dispatch (`git status --porcelain` empty) and revert to `git_before` (removing worker untracked files) + `ESCALATED` if `max_fixer_files` (default `5`) or public API boundaries are violated.

### Claude's Discretion
- Module split (`src/dispatch-loop.cts`, `src/dispatch-verify.cts`, or consolidated) and internal helper names, following `CONVENTIONS.md` (`export =` or named exports compatible with `.cts` → `.cjs`, `node:test` suites).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Core Contracts & Workflows
- `gsd-core/references/revision-loop.md` — Check-Revise-Escalate flow, `REVISION_CONFLICT` protocol, writer-owned slot sanitization
- `gsd-core/references/gate-prompts.md` — Escalation & arbitration option patterns
- `.planning/phases/01-contract-layer-history-reuse/01-CONTEXT.md` — Phase 1 locked decisions (`D-01`–`D-06`)

### Existing `src/` Modules
- `src/dispatch-contract.cts` — Phase 1 contract layer (`NormalizedFinding`, `SeverityCounts`, `DispatchStatus`, `loadOpenFindingsWithHistory`, `verifyFindingEvidence`)
- `src/shell-command-projection.cts` — `execGit` / `readOnlyGitEnv` for safe git status/diff/revert checks
- `src/security.cts` — `tryWithinRoot` / path confinement

### Codebase Map
- `.planning/codebase/CONVENTIONS.md` — Custom ESLint rules (`local/require-subprocess-timeout`, `local/require-read-only-git-env`, `local/no-adhoc-regex-escape`, etc.)
- `.planning/codebase/TESTING.md` — `node:test` + `assert/strict` patterns

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/dispatch-contract.cts`: Provides `NormalizedFinding`, `aggregateSeverityCounts` (including `preDowngrade` & `driftCount`), `mapLaneOutcomeToDispatchStatus`, `trackFindingRecurrence`, `loadOpenFindingsWithHistory`, `verifyFindingEvidence`.
- `src/shell-command-projection.cts`: Provides `readOnlyGitEnv()` and safe subprocess helpers.

### Integration Points
- Phase 2 consumes `dispatch-contract.cjs` and produces `dispatch-loop.cjs` (and `dispatch-verify.cjs` if split) consumed by Phase 3 (`gsd-tools.cjs` + OpenCode lane wiring).

</code_context>

<specifics>
## Specific Ideas

- Keep `ESCALATED_PROCEEDED` distinct from `CONVERGED` so arbitrated open findings remain tracked in ledger/state.
- Run `verify-runner` in Round 1 (baseline) as well as before Round 2+ LLM review.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within Phase 2 scope.

</deferred>

---

*Phase: 02-deterministic-dispatch-loop-verify-runner*
*Context gathered: 2026-12-28*
