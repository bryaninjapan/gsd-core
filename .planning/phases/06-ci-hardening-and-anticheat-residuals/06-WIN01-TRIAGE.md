# WIN-01 Triage Report: `scripts/run-tests.cjs` 64-Chunk Windows Perceived Hang

**Status:** Stop-loss reached after 2 bounded diagnostic rounds (standalone tracked item; does not block Phase 6 or `CI-01`).
**Date:** 2026-12-30

## Round 1 — Chunk Timeout Isolation
- **Command:** `$env:RUN_TESTS_CHUNK_TIMEOUT_MS = "15000"; node scripts/run-tests.cjs --suite unit`
- **Observed Result:** Killed chunk `1/64` at `15083ms`.
- **Diagnostic Output:**
  - Chunk `1/64` contained **1 file**: `tests/gsd-secret-read-guard-part-2.test.cjs` (`weight=33.63`).
  - Active in-flight child process when killed: `node.exe hooks/gsd-secret-read-guard.js` (test pid `17844`).
  - Hypothesis: Either `gsd-secret-read-guard-part-2.test.cjs` deadlocks on Windows stdio/pipe, or it is purely slow due to heavy `spawn` volume on Windows.

## Round 2 — Isolated Timing & Completion Verification
- **Command:** `node --test tests/gsd-secret-read-guard-part-2.test.cjs`
- **Observed Result:** **Exit 0 (`1073/1073` tests passed, `40` suites, `0` failed) in `367,658ms` (6m 15s)**.
- **Root Cause:** Not a deadlock in `scripts/run-tests.cjs`. `tests/gsd-secret-read-guard-part-2.test.cjs` spawns hundreds of `node.exe` child processes; Windows process creation overhead (~200–1000ms per spawn vs ~20ms on Linux) makes chunk `1/64` alone take >6 minutes (approaching the 600s chunk timeout), and running all 64 chunks sequentially on Windows takes tens of minutes, appearing hung in short-timeout or sandboxed runs.

## Stop-Loss Decision
- Per Phase 6 `WIN-01` 2-round stop-loss rule: no speculative edits to `scripts/run-tests.cjs` or upstream `gsd-secret-read-guard*.test.cjs` are made.
- Keep Windows iteration on targeted `tests/dispatch-*.test.cjs` suites and rely on `ubuntu-latest` CI (`CI-01`) for full `npm run test:unit` verification.
- Tracked standalone for future upstream optimization (e.g., in-process worker pool / fewer `spawn` calls in `secret-read-guard` tests on `win32`).
