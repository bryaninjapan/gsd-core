---
phase: 04-v1-0-tech-debt-closure-workflow-wiring
plan: 02
status: passed
completed: 2026-12-29
requirements: [DEBT-01, DEBT-02, DEBT-03, DEBT-05]
---

# Phase 4 Plan 02 Summary (`DEBT-01`, `DEBT-02`, `DEBT-03`, `DEBT-05`)

**Status:** `Complete` (Muse Completion Gate `REVIEW-DONE-phase4-r2.md`: `PASS`, `blocker_count: 0`, `warning_count: 3`).

## Delivered Changes
- **Workflow Wiring (`DEBT-01`)**:
  - `gsd-core/workflows/plan-phase.md`, `code-review.md`, `code-review-fix.md`: normalized `AUTO_MODE` (`--auto` / `FIX_AUTO`) and `PHASE_NUMBER`, added fail-closed checks on malformed non-boolean `workflow.dispatch_loop.enabled` and failed `dispatch-loop run` without `DISPATCH-STATE.json`, moved `workflow.code_review` gate before dispatch in `code-review-fix.md`, and preserved `ESCALATED`/`CONFLICT` non-proceed branches (Muse W2).
- **Controller, Lock, CAS & Baseline (`DEBT-02`, `DEBT-03`, `DEBT-05`)**:
  - `src/dispatch-lane.cts`:
    - `strictReadDispatchLoopConfig` validates `raw.review` container & `review.*` keys (`ALLOWED_REVIEW_KEYS`), caps `review.timeouts.opencode <= 600_000`, and shares `MAX_DISPATCH_ROUNDS = 10` (`CR-01` fix).
    - `resolveDispatchIsolationOrAbort` enforces linked-worktree `.git` file check even on `isolationOverride` unless `allowNonWorktreeForTest: true`.
    - `acquireControllerLock` uses atomic `rename-to-claim` (`retryRenameSync`) for `.steal` stale-lock recovery and token-verified `finally` cleanup.
    - `runDispatchLoopController` snapshots `roundBaselineDirtyFiles` per round, persists `verifyDirtyFiles` separately from `fixerOnlyDirtyFiles` (`WR-01` fix), checks `verifyCommands`/`allowEmptyVerify`/`maxFixerFiles`/`autoMode` on resume, and records `--force` (`--force-reason`, default `'manual-force-cli'`) into `forcedRuns` (Muse W3).
    - `assembleRolePrompt` surfaces tracked files on Round 1 `code-review`; `executeDispatchRole` forwards `extraInstructions` and `review.*` cap keys to `refuseIfOverCap`.
  - `src/dispatch-loop.cts`: tightened CAS check to `callerSeq !== diskSeq`.
  - `src/cli-surface.cts` & `gsd-core/bin/gsd-tools.cjs`: added `--force-reason`, exact `--slot` conflict matching, and non-silent failure when conflict slot is missing or unmatched (`WR-02` fix).
  - Regenerated `docs/CLI-SURFACE-MANIFEST.json` and `docs/reference/coverage-matrix.md`.

## Planning Gate WARNING & Code Review Reconciliation
- **Muse Planning Gate W1 (`multi-line contradictions`)**: Tested in `tests/dispatch-contract.test.cjs`.
- **Muse Planning Gate W2 (`workflow ESCALATED/CONFLICT non-proceed`)**: Preserved and asserted in `tests/dispatch-cli.test.cjs`.
- **Muse Planning Gate W3 (`forcedRuns.reason`)**: Added `--force-reason <text>` CLI flag (default `'manual-force-cli'`), persisted even when no prior `DISPATCH-STATE.json` exists.
- **Muse Planning Gate W4 (`CI full test:unit`)**: Local Windows runs `101/101` targeted `dispatch-*` suites + `eslint` + `static-checks`; `npm run test:unit` (64-chunk runner) remains deferred to CI `ubuntu-latest` per `V2-SCOPE-DECISION.md` §3 (`B1-residual`).
- **Muse Planning Gate W5 (`ROADMAP` + 3 v1.0 doc warnings)**: `ROADMAP.md` updated (`0/2` -> `pending_external_review`); v1.0 archived artifacts (`03-VERIFICATION.md` / `v1.0-MILESTONE-AUDIT.md`) are frozen in `.planning/milestones/` and their 3 minor doc count/timestamp notes remain documented without altering frozen archive history.
- **Muse Planning Gate W6 (`prefix-mismatch scope`)**: Kept strictly to `WR-*`/`IN-*` declared `BLOCKER`/`CRITICAL` (`04-REVIEW.md` `IN-01` intentionally not expanded to `CR`/`BL`+`INFO`).
- **`04-REVIEW.md` fixes**: `CR-01` (`MAX_DISPATCH_ROUNDS` unified), `WR-01` (`verifyDirtyFiles` persisted), and `WR-02` (omitted `--slot` unmatched conflict fails non-silently) all fixed and regression-tested.

## Verification (Post-Final-Edit)
- `npm run build:lib`: PASS
- `npm run lint` (`eslint . --max-warnings 0`): PASS (0 warnings)
- All 8 `tests/dispatch-*.test.cjs` suites: **101/101 passed, 0 failed, 0 skipped**
- `node scripts/run-static-checks.cjs`: **4 passed**
