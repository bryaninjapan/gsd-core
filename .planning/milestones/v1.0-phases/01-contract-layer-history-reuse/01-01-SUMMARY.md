---
phase: 01-contract-layer-history-reuse
plan: 01
subsystem: dispatch-contract
tags: [typescript, contract-layer, review-history, severity-normalization, node-test]
requires: []
provides:
  - Canonical severity normalization (`BLOCKER/WARNING/INFO` <-> `critical/warning/info`, prefixes `CR/BL/WR/IN`)
  - Strict `dispatch_failed` mapping for `review-lane-runner` `stubbed: true`, timeout, idle, non-zero exit, and empty output
  - Cross-round finding recurrence tracking (exact ID + conservative alias keys) reusing `src/review-history.cts`
  - Code citation (`extractCitations`/`stampUngroundedReview`) and `PLAN.md` task verification with one-level downgrade
affects: [phase-02-dispatch-loop, phase-03-opencode-lane-wiring]
tech-stack:
  added: []
  patterns: [cts-to-cjs-compilation, node-test-fixtures, conservative-alias-matching]
key-files:
  created:
    - src/dispatch-contract.cts
    - tests/dispatch-contract.test.cjs
  modified: []
key-decisions:
  - "D-01/D-02: Canonical severities are critical/warning/info; ledger state wins on cross-format deduplication"
  - "D-03: All lane stub/failure/partial-timeout outcomes map to dispatch_failed with structured sub-reasons"
  - "D-04/D-05/D-06: Conservative alias matching + disk PLAN.md/citation verification with one-level downgrade preserving preDowngradeSeverity"
patterns-established:
  - "Contract layer reuses src/review-history.cts and src/review-lane-runner.cts without duplicating ID generation or citation regexes"
requirements-completed: [CONT-01, CONT-02, CONT-03]
duration: 12min
completed: 2026-12-28
---

# Phase 1 Plan 01: Contract Layer & History Reuse Summary

**Implemented `src/dispatch-contract.cts` and `tests/dispatch-contract.test.cjs` delivering canonical severity normalization, strict `dispatch_failed` mapping, `review-history.cts` reuse with `recurrence`, and plan/code evidence verification.**

## Accomplishments

- Created `src/dispatch-contract.cts` (compiled to `gsd-core/bin/lib/dispatch-contract.cjs`) covering `CONT-01`, `CONT-02`, and `CONT-03`:
  - `normalizeSeverity`, `detectFindingFieldDrift`, `aggregateSeverityCounts` (post-downgrade, `preDowngrade`, and `driftCount`), and `deduplicateCrossFormatFindings` (preserving distinct canonical IDs)
  - `mapLaneOutcomeToDispatchStatus` mapping `stubbed: true`, `ETIMEDOUT`, `idleTimedOut`, non-zero exit, and empty output to `dispatch_failed`
  - `loadOpenFindingsWithHistory` (merging carried findings from `computeOpenFindings` with current-round `REVIEW.md` findings via `parseCurrentReviewFindings`), `computeIdSeed`, and `checkReviewIds` from `src/review-history.cts`, plus `trackFindingRecurrence` and `verifyFindingEvidence`
- Created `tests/dispatch-contract.test.cjs` (6/6 tests passing) covering all contract behaviors and Round 2 code-review regression cases (`CR-01`, `WR-01`, `IN-01`).

## Self-Check: PASSED

- `npm run build:lib` exited 0
- `npx eslint src/dispatch-contract.cts tests/dispatch-contract.test.cjs` exited 0 (0 warnings)
- `node --test tests/dispatch-contract.test.cjs` passed 6/6 tests
- `01-REVIEW.md` status: `clean` (0 critical, 0 warning, 0 info)
