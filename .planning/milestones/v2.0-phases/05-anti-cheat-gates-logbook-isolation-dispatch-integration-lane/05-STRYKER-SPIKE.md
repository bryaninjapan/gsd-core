# Phase 5 Task 0: Windows Stryker `tap-runner` Spike Result

**Recorded:** 2026-12-29
**Raw Task Log:** `C:\Users\user\.gemini\antigravity\brain\bb96e74f-1d7e-4559-b139-f7e9e691a5d6\.system_generated\tasks\task-2829.log`
**Config:** `stryker.dispatch.config.mjs` (`testRunner: 'tap'`, `coverageAnalysis: 'perTest'`, `concurrency: 2`, `thresholds.break: 80`, `ignorePatterns` excluding `.opencode/**`, `.planning/**`, `docs/**`, etc.)
**Spike Target:** `gsd-core/bin/lib/dispatch-contract.cjs` against `tests/dispatch-contract.test.cjs`

## Outcome

- **Windows Sandbox `EPERM` Status:** **PASSED (0 `EPERM` errors)** — `ignorePatterns` prevented copying `.opencode/plugins` and other unrelated directories.
- **Execution Duration:** `7 minutes and 32 seconds` (`1244` mutants instrumented & tested).
- **Baseline Mutation Score (pre-hardening):** **`52.10%` total** (`57.32%` covered)
  - `# killed`: `645`
  - `# timeout`: `1`
  - `# survived`: `481`
  - `# no cov`: `113`
  - `# errors`: `4`
- **Exit Code:** `1` (`Final mutation score 52.10 under breaking threshold 80, setting exit code to 1 (failure)`) — expected baseline failure proving `thresholds.break: 80` is active; NOT a runner/EPERM failure.
- **Sample `[Survived]` Findings Identified for Task 2 Hardening:**
  - `gsd-core/bin/lib/dispatch-contract.cjs:793` & `806`: `parseCheckOutput` returning `{ ok: false, findings: ["Stryker was here"], explicitPass: true }` survived because existing tests checked `.explicitPass === true` without asserting `.ok === true` and `.findings.length === 0`.
  - `gsd-core/bin/lib/dispatch-contract.cjs:798` & `811`: `detail` string literal mutated to `""` survived because tests checked `.reason` without asserting non-empty `.detail`.
