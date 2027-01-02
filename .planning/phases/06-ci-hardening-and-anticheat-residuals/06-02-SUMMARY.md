---
phase: 06-ci-hardening-and-anticheat-residuals
plan: 02
subsystem: dispatch
tags: [security, calibration, realpath, fail-closed, integration-lane]
requires:
  - phase: 06-01
    provides: ubuntu-latest CI baseline & manifest sync
provides:
  - Unconditional calibration enforcement inside `executeDispatchRole` (`SEC-01` / `IN-01`)
  - `fs.realpathSync` + `tryWithinRootLexical` symlink containment in `verifyFileLineCitations` (`SEC-02` / `IN-03`)
  - Fail-closed pre-spawn contract validation & extra unmapped entry rejection in `integration-lane.cts` (`SEC-03` / `GATE-04` W1)
affects: [phase-07-mutation-hardening, dispatch-lane, dispatch-integration-lane]
tech-stack:
  added: []
  patterns: [fail-closed-pre-spawn-report, realpath-containment, unconditional-calibration]
key-files:
  created:
    - gsd-core/references/dispatch-loop-gate.md
  modified:
    - src/dispatch/lane.cts
    - src/dispatch/integration-lane.cts
    - tests/dispatch-lane.test.cjs
    - tests/dispatch-integration-lane.test.cjs
    - tests/dispatch-cli.test.cjs
key-decisions:
  - "Removed `skipCalibrationForTest` completely from `src/dispatch/` (0 occurrences) and switched direct-caller tests to real `DISPATCH-CALIBRATION.json` fixtures."
  - "All pre-spawn failures in `runIntegrationCheckLane` (missing agent prompt, missing/unreadable/malformed/non-array/empty contract, incomplete entry fields, duplicate IDs) write `INTEGRATION-CHECK.md` and return `{ ok: false, verdict: 'FAIL' }` without spawning `opencode`."
requirements-completed: [SEC-01, SEC-02, SEC-03]
duration: ~45min
completed: 2026-12-30
---

# Phase 6 Plan 02: Anti-Cheat & Contract-Validation Residuals Summary

**Unconditional `executeDispatchRole` calibration check, `fs.realpathSync` symlink containment, and fail-closed `INTEGRATION-CONTRACT.json` validation implemented and verified.**

## Accomplishments

- **`SEC-01` (`IN-01`)**:
  - Removed `skipCalibrationForTest` completely from `src/dispatch/lane.cts` (`ExecuteRoleOptions` & `RunDispatchLoopOptions`; `Select-String` across `src/` = 0).
  - Enforced `verifyCalibratedModel(opts.repoRoot, opts.config.model ?? '')` unconditionally inside `executeDispatchRole` before isolation/write-guard/spawn.
  - Added direct-caller fail-closed regression tests in `tests/dispatch-lane.test.cjs` for missing, expired, and drifted calibration records (asserting `asyncSpawn` is never invoked).
- **`SEC-02` (`IN-03`)**:
  - Updated `verifyFileLineCitations` in `src/dispatch/integration-lane.cts` to resolve `fs.realpathSync(rootResolved)` and `fs.realpathSync(candidate)` (for both direct paths and unique basename matches) and enforce containment via `tryWithinRootLexical`.
  - Added symlink/junction escape adversarial test in `tests/dispatch-integration-lane.test.cjs` (with `mock.method(fs, 'realpathSync', ...)` fallback on sandboxed Windows `EPERM`).
- **`SEC-03` (`GATE-04-contract-json-hardening`)**:
  - Updated `buildIntegrationContract` in `src/dispatch/integration-lane.cts` to reject extra unmapped entry IDs not present in active `REQUIREMENTS.md`.
  - Updated `runIntegrationCheckLane` to validate contract file existence, readability, JSON syntax, `entries` array non-emptiness, required string fields (`id`, `from`, `to`, `contract`, `evidence`), and duplicate IDs via `failClosedPreSpawn`, writing `INTEGRATION-CHECK.md` and returning `{ ok: false, verdict: 'FAIL' }` before spawning `opencode`.
  - Added adversarial regression tests in `tests/dispatch-integration-lane.test.cjs`.

## Verification & Code Review

- **Local targeted dispatch suite (`3d36036fa`)**: `node --test tests/dispatch-contract.test.cjs tests/dispatch-loop.test.cjs tests/dispatch-verify.test.cjs tests/dispatch-lane.test.cjs tests/dispatch-cli.test.cjs tests/dispatch-calibration.test.cjs tests/dispatch-integration-lane.test.cjs` — **97/97 passed** (21 suites, 0 failed).
- **Internal `gsd-code-reviewer` (`06-REVIEW.md`)**: `VERDICT: PASS` (0 blockers, 4 warnings `WR-01..04` resolved in `bd9b2b8b8` / `3d36036fa`; note per `VERIFY-phase6-fix.md` WARNING 2: `WR-01` is handled at the prose layer via `plan-phase.md:1084` instructing callers to set `AUTO_MODE=true`, whereas the `dispatch-loop-gate.md` shell snippet itself does not normalize `$ARGUMENTS` directly — if later invoked by script, add normalization).
- **External OpenCode `code-review` (`nararouter/gpt-6-luna-free`, `--agent plan`)**:
  - Round 1 (`ses_d393fcc69ffe6vfMwzGBOlVgEH`): `VERDICT: FAIL` (2 blockers, 3 warnings).
  - Round 2 (`ses_d39171c03ffeZhy2wWorsXzRLy`): `VERDICT: FAIL` (1 blocker on `code-review-fix.md` fallback + 1 warning on missing `agentPrompt`).
  - Round 3 (`ses_d3909f854ffedWLEm3lsuCtgIl` on `3d36036fa`): **`VERDICT: PASS`** (0 blockers, 0 warnings).
  - Round 4 (`ses_d2ff90b22ffegreBPgGtog1kWU` on `4e31910e8`, `verify.cts` `withStateLock` + `platformRestoreFileSync` fix): confirmed `STATE.md` restore is lock-protected and 175 focused dispatch assertions pass (0 warnings; flagged ADR-457 `git rm --cached gsd-core/bin/lib/dispatch/*.cjs` untracking as a false-positive blocker, which is required by `lint-compiled-artifact-sync` & `fix-2657`).

---
*Phase: 06-ci-hardening-and-anticheat-residuals*
*Completed: 2026-12-30*
