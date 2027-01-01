---
name: stryker-mutation-hardening
description: "Harden dispatch modules against Stryker mutation testing using the Mac/Windows split workflow, OOM/timeout guards, and targeted mutant-killing assertions."
---

<objective>
Guide mutation-gate hardening for `gsd-core` dispatch modules (`contract`, `loop`, `verify`, `lane-pure`, `lane`) so every module meets `stryker.dispatch.config.mjs` (`break: 80`) without flaky timeouts, OOM crashes, or unapproved exclusions.
</objective>

<workflow>
## 1. Mac / Windows Split Workflow

1. **Windows (Authoring & Fast Iteration)**:
   - Run targeted unit tests (`node --test tests/dispatch-<mod>.test.cjs`) and linting (`npx eslint ... --max-warnings 0`) locally.
   - **Never run Stryker on Windows**: Windows runs slowly, main processes can hang on exit, and child processes leak.
   - Commit and push changes to the feature branch (`my-feature`) and record the exact commit hash.
2. **Mac mini M4 (Stryker Verification)**:
   - Ensure Node 24 is on `PATH`: `export PATH="$(brew --prefix node@24)/bin:$PATH"`.
   - Pull the exact commit and run:
     ```bash
     DISPATCH_MODULE=<contract|loop|verify|lane-pure|lane> npm run test:mutation:dispatch
     ```
   - Record the resulting score, killed/timeout/survived/no-cov counts, and commit hash in `.planning/muse/STRYKER-SCORES.md`.

## 2. Incremental Cache Discipline

- `stryker.dispatch.config.mjs` writes per-module incremental caches to `.stryker-incremental-dispatch-<mod>.json` and reports to `reports/mutation/dispatch-<mod>.json` and `.html`.
- Source edits invalidate affected mutants automatically; test-only edits re-run only covering tests (`coverageAnalysis: 'perTest'`).
- Before writing new assertions, inspect `reports/mutation/dispatch-<mod>.json` to group `Survived` and `NoCoverage` mutants by function/line cluster instead of guessing.
- Never trust a stale cache across unbuilt `src/dispatch/*.cts` edits — `npm run test:mutation:dispatch` runs `npm run build:lib` first for this reason.

## 3. OOM & Timeout Guard Patterns

1. **Loop Termination Safety (`for...of` over Index Arithmetic)**:
   - In parsers or state machines under mutation testing, use `for...of` with explicit boolean flags (e.g. `skipNext`) instead of `for (let i = 0; i < arr.length; i++)` with manual `i++`/`i--` adjustments. Stryker mutates `i++` to `i--`, creating infinite loops that exhaust memory or time out.
2. **`killProcessTree` Double Guard**:
   - Guard PID checks with `if (!Number.isInteger(pid) || pid <= 0) return;` **and** keep a secondary `pid > 0` check before calling `process.kill(-pid, ...)` so mutating `pid <= 0` to `pid < 0` cannot invoke `process.kill(-0, 'SIGKILL')` and terminate the test runner's own process group.
3. **Bounded Child-Process Timeouts & Cleanup**:
   - Always pass explicit `timeout` / `maxBuffer` bounds on subprocess spawns and clean up temp directories/processes inside `try ... finally`.
4. **Node `node:test` Timer & Mock Isolation**:
   - Whenever using `t.mock.timers.enable(...)`, `finally` **must** call both `t.mock.timers.reset()` and `t.mock.restoreAll()` (`restoreAll()` alone does not reset fake timers).
   - Never stack two `t.mock.method` calls on the same object property; use a single `t.mock.method` with a state switch.

## 4. Targeted Mutant-Killing & Pure-Logic Extraction

- **Assert exact contracts, not truthiness**: Check exact parsed fields, error messages, status transitions, and rendered prompt sections rather than `assert.ok(result)`.
- **Split pure logic from process orchestration**: When a module mixes pure parsing/validation with process/FS side effects (`lane.cts`), extract deterministic pure helpers into a sibling module (`lane-pure.cts`) and gate both under `stryker.dispatch.config.mjs` (`break: 80`).
- **Platform & Muse Gate Exclusion Rules**:
  - `win32`-only branches may only be excluded with per-line `// Stryker disable next-line ...` comments that are explicitly inventoried and approved by the independent Muse review gate.
  - **Prohibited**: Blanket `StringLiteral` / prompt exclusions, lowering `thresholds.break` without explicit stop-loss/Muse arbitration, or adding unapproved `win32` exclusions.

## Verification Checklist

- [ ] `npm run build:lib` succeeds cleanly.
- [ ] Targeted `node --test tests/dispatch-<mod>.test.cjs` passes with 0 failures.
- [ ] `npm run lint:skill-deps` and `npm run lint:ci:checks` pass with 0 warnings/errors.
- [ ] Mac mini M4 `DISPATCH_MODULE=<mod> npm run test:mutation:dispatch` results and commit hash are logged in `.planning/muse/STRYKER-SCORES.md`.
</workflow>
