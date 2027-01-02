# Phase 4: v1.0 Tech Debt Closure & Workflow Wiring - Context

**Gathered:** 2026-12-29
**Status:** Ready for planning
**Source:** User decisions (`1A 2A 3A`) + [V2-SCOPE-DECISION.md](file:///C:/Users/user/Documents/gsd-core/.planning/muse/V2-SCOPE-DECISION.md) + [VERIFY-v4-phase3-fix.md](file:///C:/Users/user/Documents/gsd-core/.planning/muse/VERIFY-v4-phase3-fix.md)

<domain>
## Phase Boundary

Close all 12 actionable v1.0 Phase 3 deferred `WARNING` items (`DEBT-01`–`DEBT-05`) and align `AUTO_MODE` / `PHASE_NUMBER` workflow wiring before Phase 5 introduces anti-cheat gates (`Stryker >= 80%`, calibration, logbook isolation, dispatch integration lane). `B1-residual` (`npm run test:unit` 64-chunk Windows sandbox hang) remains a standing Windows limitation per `V2-SCOPE-DECISION.md` §3 (`targeted + CI full test:unit`).

</domain>

<decisions>
## Implementation Decisions

### 1. Per-Round `expectedDirtyFiles` Baseline Reset (`DEBT-03` / `W4`, Option A)
- Store `roundBaselineDirtyFiles` in `DISPATCH-STATE.json` at loop/round start via `git status --porcelain`.
- On each new round/resume, re-diff against current `git status` and automatically drop files that were committed or deleted.
- Keep `verify` artifacts strictly separated from `fixerOnlyDirtyFiles` across rounds/resumes so verify outputs never masquerade as fixer edits in closed-scope filtering.

### 2. Strict `PASSED` Header-Adjacent Contract & Prefix Mismatch Drift (`DEBT-04` / `W-r4-passed`, Option A)
- `hasExplicitPassMarker` MUST require an explicit `## Result` (`plan-check`) or `## Summary` (`code-review`) heading immediately followed by a standalone `PASSED` / `No issues found.` line (or explicit `status: passed` / `status: clean` metadata outside quotes/fences).
- Disallow bare `PASSED` on arbitrary lines, strip `~~~` fenced blocks and 4-space indented code blocks in addition to ```` ``` ```` fences and `>` blockquotes.
- Flag ID-prefix vs declared-severity mismatches (e.g., `WR-01` declared with `BLOCKER`/`CRITICAL`) as `driftDetected: true` (`driftFields: ['severity']`).

### 3. `review.timeouts.opencode` Cap & Phase 4 `--force` Audit Transition (`DEBT-02` / `W2` / `W-r4-timeout-cap`, Option A)
- Enforce upper bound `600_000` ms (10 minutes) on `review.timeouts.opencode` in `strictReadDispatchLoopConfig` (aligned with `verify_timeout_ms <= 600_000` and controller lock stale thresholds).
- In Phase 4, `--force` runs MUST record an explicit entry in `DISPATCH-STATE.json` (`forcedRuns` array with timestamp/mode/reason), preparing for Phase 5's controller-only `logbook` audit integration.

### 4. Remaining Locked `DEBT-01..05` Closure Rules
- **`DEBT-01` (`W9`)**: Unify `${AUTO_MODE}` / `${FIX_AUTO}` -> `--auto` and `${PHASE_NUMBER}` / `${phase_number}` across `plan-phase.md`, `code-review.md`, and `code-review-fix.md`; fail closed on malformed `workflow.dispatch_loop.enabled` or non-zero `dispatch-loop run` without `DISPATCH-STATE.json`; enforce `code_review` gate before `code-review-fix.md` dispatch.
- **`DEBT-02` (`W2`, `W3`)**: Strictly validate `review` container and unknown keys under `review.*`; compare `verifyCommands`/`allowEmptyVerify`/`maxFixerFiles` and explicit `autoMode` on resume; validate `preDowngradeSeverity`, `description`, `recurrence`, `driftDetected`, non-empty `finding.id`, `arbitrationHistory` entries, `pendingConflict` subfields, `escalationReason`/`failureReason` types, and `maxRounds` upper bound in `loadDispatchStateStrict`.
- **`DEBT-03` (`W5`, `W-新1`)**: Reject worktree isolation overrides when outside a linked worktree (unless explicit test-only flag); tighten CAS to `callerSeq !== diskSeq`; use atomic `rename-to-claim` for `.steal` stale lock recovery with token-checked `finally` unlink; add concurrent lock-stealer & mtime-stat regression tests.
- **`DEBT-04` (`W-r4-backlog-drift`, `W-新3`)**: Document `driftCount > 0` escalation exception in `LOOP-03` backlog policy text and align `in-scope` wording; add `loadOpenFindingsWithHistory` ledger regression test for `WR-01`/`IN-01` + `FATAL`.
- **`DEBT-05` (`W8`, `W10`)**: Wire real `executeDispatchRole` `refuseIfOverCap` assertion (`prompt over cap refused`) in `tests/dispatch-lane.test.cjs` plus regression tests for `--force`, phase ambiguity, CLI non-`CONVERGED` exit code, exact `resolve` conflict slot matching, and non-silent missing-slot handling; expand `docs/CLI-TOOLS.md` `dispatch-loop` semantics; surface first-round `code-review` file list; harden `restoreFromSnapshotDir` rollback error propagation and `export =` CJS pattern in `detectPublicApiChanges`.

</decisions>

<deferred>
## Deferred Ideas

- Stryker Mutation Testing (`>= 80%`), Model Calibration Harness, Logbook Isolation, and Dispatch Integration Check Lane — Phase 5 (`v2.0 Phase 2`).
- `LANE-04` (Hermes) & `LANE-05` (external `execute`/`verify`) — Milestone `v2.1`.

</deferred>

---
*Phase: 04-v1-0-tech-debt-closure-workflow-wiring*
*Context gathered: 2026-12-29*
