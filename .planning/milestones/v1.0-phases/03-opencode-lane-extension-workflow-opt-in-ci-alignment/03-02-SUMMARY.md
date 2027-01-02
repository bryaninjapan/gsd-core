---
phase: 03-opencode-lane-extension-workflow-opt-in-ci-alignment
plan: 02
subsystem: cli-wiring
tags: [gsd-tools, cli-surface, config-schema, workflows, ci-checks, e2e]
requires:
  - phase: 03-01
    provides: runDispatchLoopController and dispatch-loop runtime config loader
provides:
  - gsd-tools.cjs routeDispatchLoop (`run`, `status`, `resolve`)
  - workflow.dispatch_loop.* schema registration and docs
  - Opt-in hooks in plan-phase.md, code-review.md, code-review-fix.md
affects: [gsd-tools.cjs, cli-surface.cts, workflows]
tech-stack:
  added: []
  patterns: [opt-in-workflow-gate, specFor-named-args]
key-files:
  created:
    - tests/dispatch-cli.test.cjs
  modified:
    - gsd-core/bin/gsd-tools.cjs
    - src/cli-surface.cts
    - docs/CLI-SURFACE-MANIFEST.json
    - docs/CLI-TOOLS.md
    - docs/CONFIGURATION.md
    - docs/INVENTORY.md
    - docs/INVENTORY-MANIFEST.json
    - docs/INSTALL-MANIFEST.json
    - docs/reference/coverage-matrix.md
    - eslint.config.mjs
    - gsd-core/bin/shared/config-schema.manifest.json
    - gsd-core/references/planning-config.md
    - gsd-core/workflows/plan-phase.md
    - gsd-core/workflows/code-review.md
    - gsd-core/workflows/code-review-fix.md
requirements-completed: [WIRE-01, WIRE-02]
completed: 2026-12-28
---

# Phase 3 Plan 02: CLI Registration, Workflow Opt-in, CI Alignment & E2E Summary

**Registered `dispatch-loop` across `gsd-tools.cjs`, `cli-surface.cts`, `config-schema.manifest.json`, and documentation; wired opt-in `workflow.dispatch_loop.enabled` gates into `plan-phase.md`, `code-review.md`, and `code-review-fix.md`; verified both loops end-to-end via CLI.**

## Verification
- `npm run build` passed.
- `eslint . --max-warnings 0`, `lint:skill-deps`, `lint:generated-sync`, `lint-shipped-contract`, `lint-plan-count-drift`, `lint-frontmatter-fence-drift`, and all other `lint:ci:checks` gates passed on Windows (note: `lint-removed-but-needed.cjs` skipped temp-repo git check due to Windows temp-path quoting).
- `tests/dispatch-contract.test.cjs`, `tests/dispatch-loop.test.cjs`, `tests/dispatch-verify.test.cjs`, `tests/dispatch-lane.test.cjs`, `tests/dispatch-cli.test.cjs`: **25/25 passing** (`0` failures, `39833.8ms`, re-run after final Round 5 code edits).
- Core regression targeted run (`tests/cli-surface.test.cjs`, `tests/review-lane-invocation.test.cjs`, `tests/review-lane-runner.test.cjs`, `tests/config-loader.test.cjs`): **530/533 passing** (`0` failures, `3` pre-existing platform skips, `57571.7ms`, re-run after final Round 5 code edits). Direct single-file check of chunk 1 (`tests/4213-progress-helpers.property.test.cjs`): **8/8 passing** (`488.9ms`). Known Windows sandbox state: `npm run test:unit` 64-chunk runner (`scripts/run-tests.cjs`) hung at chunk 1/64 and was cancelled; test acceptance contract was amended per `ARBITRATION-phase3-decided.md` §2 to targeted regressions + explicit hung note.
- E2E CLI runs (`03-E2E-RUN.md`): **Real `opencode v2.6.7` (`nararouter/gpt-6-luna-free`) inside a real linked `git worktree` of `gsd-core` Phase 3** (`e2e-artifacts/`) converged both `plan-check ↔ revise` (`PLAN_EXIT=0`, `CONVERGED`, `iteration: 2`) and `code-review ↔ code-fixer` (`CODE_EXIT=0`, `CONVERGED`, `iteration: 3`, `expectedDirtyFiles: ["gsd-core/workflows/plan-phase.md", "src/dispatch-contract.cts"]`) with `zero_warning: true`.
- Independent Completion Gate (`REVIEW-DONE-phase3-r5.md` / `VERIFY-v4-phase3-fix.md`): **`verdict: PASS`**, **`blocker_count: 0`**, **`warning_count: 16`** (`zero_warning: false` per `ARBITRATION-phase3-decided.md`), **`round: 5`**, **`next: proceed`** (16 deferred WARNINGs recorded in `STATE.md` for next phase).
