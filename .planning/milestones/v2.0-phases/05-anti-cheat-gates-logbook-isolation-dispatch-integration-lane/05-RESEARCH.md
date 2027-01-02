# Phase 5: Technical Research — Stryker Windows Spike, `src/dispatch/` Consolidation & CI Evidence

**Date:** 2026-12-29
**Status:** Verified against repo state & local tool execution

## 1. Stryker Setup & Windows Spike (`GATE-01`)
- **Installed Packages (`package.json`)**:
  - `@stryker-mutator/core` `^9.6.1`
  - `@stryker-mutator/tap-runner` `^9.6.1`
  - `mutation-testing-metrics` `^3.7.3`
  - `package.json` already defines `"test:mutation": "stryker run"` and `stryker.config.mjs` uses `testRunner: 'tap'` (`node --test-reporter=tap`) + `coverageAnalysis: 'perTest'` over built `gsd-core/bin/lib/**/*.cjs` (avoiding per-mutant `tsc` rebuilds).
- **Windows Spike Result (`task-2661.log`)**:
  - Running default `stryker.config.mjs` with `--mutate "gsd-core/bin/lib/dispatch-contract.cjs"` instrumented `1244` mutants in 1s, then failed at `04:02:06` with:
    `EPERM: operation not permitted, mkdir '...\gsd-core\.stryker-tmp\sandbox-Xs1UQc\.opencode\plugins'` while copying all `5458` repository files into `.stryker-tmp`.
  - **Root Cause & Unverified Hypothesis**: Default `stryker.config.mjs` copies the entire repo (`.opencode`, `.planning`, `docs`, `assets`, etc.). Hypothesis to verify in `05-01` Task 0 spike: a dedicated `stryker.dispatch.config.mjs` with `ignorePatterns` excluding unrelated directories (`.opencode/**`, `.planning/**`, `docs/**`, `assets/**`, `.claude-plugin/**`, `pi/**`, `vscode/**`, `reports/**`, `agents/**`, `commands/**`, `skills/**`, `hooks/**`) restricts sandbox copying to `gsd-core/bin/**`, `tests/**`, `src/**`, `package.json`, avoiding `.opencode/plugins` `EPERM` on Windows. *(Note: `ignorePatterns` has not yet been executed on Windows — Task 0 spike must prove it passes before module refactoring.)*
  - **Existing Mutation Ratchet (`scripts/mutation-matrix.cjs` & `scripts/check-mutation-score-ratchet.cjs`)**: `stryker.config.mjs` uses `scripts/mutation-matrix.cjs` (per-module `minScore` ratchet; currently only `dispatch-isolation` is registered). `stryker.dispatch.config.mjs` enforces the hard `>= 80%` Phase 5 gate independently on `gsd-core/bin/lib/dispatch/{contract,loop,verify,lane}.cjs` against the 5 dispatch test files, and `scripts/mutation-matrix.cjs` should be checked/updated if any path references change.
  - Note: Because `tap` runner instruments compiled `.cjs` (`gsd-core/bin/lib/dispatch/{contract,loop,verify,lane}.cjs`), `npm run test:mutation:dispatch` will run `npm run build:lib` first and then `stryker run stryker.dispatch.config.mjs` with `thresholds: { high: 85, low: 80, break: 80 }`.

## 2. `src/dispatch/` Module Consolidation (`05-CONTEXT.md` §0)
- `tsconfig.build.json` already specifies `"rootDir": "src"`, `"outDir": "gsd-core/bin/lib"`, `"include": ["src/**/*.cts"]`. Moving `src/dispatch-{contract,loop,verify,lane}.cts` into `src/dispatch/{contract,loop,verify,lane}.cts` compiles directly to `gsd-core/bin/lib/dispatch/*.cjs`.
- Pre-existing `src/dispatch-isolation.cts` stays in `src/` to avoid touching shared hook/sentinel imports.
- `scripts/lint-test-file-count.cjs` checks `gsd-core/bin/lib/` test file counts per prefix; `gsd-tools.cjs` and `tests/dispatch-*.test.cjs` will import from `./lib/dispatch/...` / `../gsd-core/bin/lib/dispatch/...` (with old `gsd-core/bin/lib/dispatch-{contract,loop,verify,lane}.cjs` artifacts removed).

## 3. CI Status (`VERIFY-phase4-fix.md` W1)
- Executed `gh run list --branch my-feature --limit 3` (2026-12-29): returned no workflow runs on `bryaninjapan/gsd-core` `my-feature` because `.github/workflows/test.yml` only triggers on `next`/`main`/`pull_request` (plus `workflow_dispatch:`). Per user decision (Option A in `PHASE5-PLAN-ADVICE.md`), Phase 5 will trigger `gh workflow run test.yml --ref my-feature` on `ubuntu-latest` (spending limit = 0) and record the actual run URL/conclusion/duration.
