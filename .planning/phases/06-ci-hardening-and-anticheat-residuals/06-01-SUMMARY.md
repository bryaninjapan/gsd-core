---
phase: 06-ci-hardening-and-anticheat-residuals
plan: 01
subsystem: ci
tags: [github-actions, ubuntu-latest, windows-triage, run-tests]
requires: []
provides:
  - Green `ubuntu-latest` full `test:unit` + `lint:ci:checks` CI baseline (`CI-01`)
  - Bounded 2-round triage report for Windows 64-chunk `run-tests.cjs` perceived hang (`WIN-01`)
affects: [phase-07-mutation-hardening, ci-baseline]
tech-stack:
  added: []
  patterns: [ci-full-unit-baseline, bounded-triage-stop-loss]
key-files:
  created:
    - .planning/phases/06-ci-hardening-and-anticheat-residuals/06-WIN01-TRIAGE.md
  modified:
    - src/cli-surface.cts
    - src/config-loader.cts
    - src/dispatch/verify.cts
    - gsd-core/workflows/plan-phase.md
    - gsd-core/workflows/code-review.md
    - gsd-core/workflows/code-review-fix.md
    - gsd-core/workflows/audit-milestone.md
    - tests/cli-parity.process.test.cjs
    - tests/windows-tier-admission.tsv
    - tests/macos-tier-admission.tsv
    - tests/fixtures/install-tree/*.json
    - tests/fixtures/compact-content-benchmark-baseline.json
    - docs/CLI-TOOLS.md
    - docs/INVENTORY.md
    - docs/INVENTORY-MANIFEST.json
    - docs/INSTALL-MANIFEST.json
    - docs/CLI-SURFACE-MANIFEST.json
    - docs/reference/coverage-matrix.md
key-decisions:
  - "Resolved every surfaced CI issue from v1.0/v2.0 (manifest sync, ADR-457 untracking of gitignored `dispatch/*.cjs`, `withStateLock` for `STATE.md` snapshot restore, `tier-admission` TSVs, workflow size caps, and `Emitted-Drift-Ack-Growth` commit trailers) to achieve a 100% green `test.yml` run."
  - "Stopped `WIN-01` after 2 diagnostic rounds per stop-loss rule: `gsd-secret-read-guard-part-2.test.cjs` passed 1073/1073 in 367s on Windows (process-spawn overhead, not a deadlock)."
requirements-completed: [CI-01, WIN-01]
duration: ~3h
completed: 2027-01-01
---

# Phase 6 Plan 01: CI Baseline & Windows Runner Triage Summary

**`ubuntu-latest` full `test:unit`, `lint-tests`, `lint-installs`, `Coverage gate`, and `Required tests` all passed green on `bryaninjapan/gsd-core` (`4e31910e8`); `WIN-01` root-caused and cleanly stopped at 2 rounds.**

## Accomplishments

- **`CI-01` (`W1-CI-full-unit-residual`)**:
  - Enabled GitHub Actions on fork `bryaninjapan/gsd-core` (`$0` budget).
  - Resolved all CI drift & guard findings uncovered by full `ubuntu-latest` runs:
    - Synced `docs/INVENTORY.md`, `docs/INVENTORY-MANIFEST.json`, `docs/INSTALL-MANIFEST.json`, `docs/CLI-SURFACE-MANIFEST.json`, `docs/reference/coverage-matrix.md`, `docs/CLI-TOOLS.md`, and `tests/fixtures/install-tree/*.json`.
    - Untracked gitignored `gsd-core/bin/lib/dispatch/*.cjs` (`git rm --cached`, ADR-457 end state).
    - Removed duplicate `--raw` global flag from `dispatch-loop` in `src/cli-surface.cts` and registered `dispatch-loop` in `NEEDS` and `tests/cli-parity.process.test.cjs`.
    - Added `dispatch_loop` to `BLOCKED_SECTION_PROJECTIONS.workflow` in `src/config-loader.cts`.
    - Extracted shared `gsd-core/references/dispatch-loop-gate.md` so `plan-phase.md`, `code-review.md`, and `code-review-fix.md` all stay below workflow hard byte caps, preserved `G2b (#5753)` `check_config_gate` default, and updated `tests/fixtures/compact-content-benchmark-baseline.json` + `Emitted-Drift-Ack-Growth` commit trailers.
    - Updated `src/dispatch/verify.cts` snapshot restoration to use `platformRestoreFileSync` wrapped in `withStateLock` for `STATE.md` (`0` raw writes, `0` unlocked seam writes).
    - Registered `dispatch-*.test.cjs` entries in `tests/windows-tier-admission.tsv` and `tests/macos-tier-admission.tsv`.
  - **Final CI Run**: `53100046549` (`https://github.com/bryaninjapan/gsd-core/actions/runs/53100046549`, HEAD `4e31910e8`) — **`status: completed`, `conclusion: success`** (`lint-tests`, `lint-installs`, `test (ubuntu-latest, 24)`, `shard 1/4..4/4`, `Coverage gate (merged shards)`, and `Required tests` all `success`).
- **`WIN-01` (`B1-residual`)**:
  - Completed 2 bounded diagnostic rounds in [06-WIN01-TRIAGE.md](file:///C:/Users/user/Documents/gsd-core/.planning/phases/06-ci-hardening-and-anticheat-residuals/06-WIN01-TRIAGE.md):
    - Round 1 (`RUN_TESTS_CHUNK_TIMEOUT_MS=15000`) isolated chunk `1/64` to `tests/gsd-secret-read-guard-part-2.test.cjs`.
    - Round 2 (`node --test tests/gsd-secret-read-guard-part-2.test.cjs`) passed **1073/1073** in `367,658ms` (6m 15s) on Windows — confirming child-process spawn overhead (~10x slower than Linux), not a deadlock in `scripts/run-tests.cjs`.
  - Stopped at 2 rounds without speculative edits to `scripts/run-tests.cjs`, keeping Windows iteration on targeted suites + `ubuntu-latest` CI full `test:unit`.

---
*Phase: 06-ci-hardening-and-anticheat-residuals*
*Completed: 2027-01-01*
