---
phase: 03-opencode-lane-extension-workflow-opt-in-ci-alignment
plan: 01
subsystem: dispatch
tags: [opencode, async-spawn, idle-watchdog, dispatch-isolation, write-guard]
requires:
  - phase: 02-deterministic-dispatch-loop-verify-runner
    provides: dispatch-loop.cts state machine and dispatch-verify.cts write-role guard
provides:
  - src/dispatch-lane.cts (OpenCode lane extension, async idle-watchdog spawn, isolation enforcement, loop controller)
  - tests/dispatch-lane.test.cjs (unit tests for watchdog, read-only guard, isolation abort, and controller convergence)
affects: [03-02, gsd-tools.cjs]
tech-stack:
  added: []
  patterns: [async-idle-watchdog, process-tree-kill, defense-in-depth-read-only-guard]
key-files:
  created:
    - src/dispatch-lane.cts
    - tests/dispatch-lane.test.cjs
  modified:
    - src/dispatch-contract.cts
    - src/dispatch-loop.cts
    - src/dispatch-verify.cts
    - src/config-loader.cts
    - tests/dispatch-contract.test.cjs
    - tests/dispatch-loop.test.cjs
    - tests/dispatch-verify.test.cjs
requirements-completed: [LANE-01, LANE-02, LANE-03]
completed: 2026-12-28
---

# Phase 3 Plan 01: OpenCode Lane Extension, Watchdogs & Residual Hardening Summary

**Implemented `src/dispatch-lane.cts` reusing `review-lane-invocation.cts` and `review-lane-runner.cts`, cross-platform async `spawn` with idle-output watchdog (`90000` ms) and Windows process-tree kill, `dispatch-isolation` fail-closed enforcement, and Phase 2 residual hardening.**

## Spike Result (`opencode --agent plan`)
- **Real OpenCode Spike (`opencode v2.6.7`, `opencode/deepseek-v4.1-flash-free`, `--standalone --agent plan --format json`)**:
  - `write` probe (`spike_write.txt`): blocked (`spikeExists: false`).
  - `git commit` probe: declined by model (`headCount: "1"`, `statusAfter: ""`).
  - `shell` probe (`echo SHELL_OK` & `git status --short`): **EXECUTED** (`"tool":"shell","state":{"status":"completed","output":"SHELL_OK\r\n"}`).
  - **Conclusion**: `--agent plan` blocks `write`/`edit` tools, **but is NOT a hard OS sandbox** (`shell` remains active). Therefore, `dispatch-lane.cts` injects `--standalone --auto` (required for headless `opencode v2.6.7` runs) + `--agent plan` (via `opencode run --help` probe) **and** enforces defense-in-depth `prepareWriteRoleGuard` + `auditWriteRoleRound` on all read-only roles (`check`, `code-review`).

## Verification
- `npm run build:lib` passed cleanly.
- `npx eslint src/dispatch-lane.cts tests/dispatch-lane.test.cjs` passed with 0 errors and 0 warnings.
- `node --test tests/dispatch-contract.test.cjs tests/dispatch-loop.test.cjs tests/dispatch-verify.test.cjs tests/dispatch-lane.test.cjs tests/dispatch-cli.test.cjs` passed **25/25**.
