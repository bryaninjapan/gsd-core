---
phase: 04-v1-0-tech-debt-closure-workflow-wiring
reviewed: 2026-12-28T18:25:00Z
depth: standard
files_reviewed: 21
files_reviewed_list:
  - docs/CLI-SURFACE-MANIFEST.json
  - docs/CLI-TOOLS.md
  - docs/reference/coverage-matrix.md
  - gsd-core/bin/gsd-tools.cjs
  - gsd-core/bin/lib/dispatch-contract.cjs
  - gsd-core/bin/lib/dispatch-lane.cjs
  - gsd-core/bin/lib/dispatch-loop.cjs
  - gsd-core/bin/lib/dispatch-verify.cjs
  - gsd-core/workflows/code-review-fix.md
  - gsd-core/workflows/code-review.md
  - gsd-core/workflows/plan-phase.md
  - src/cli-surface.cts
  - src/dispatch-contract.cts
  - src/dispatch-lane.cts
  - src/dispatch-loop.cts
  - src/dispatch-verify.cts
  - tests/dispatch-cli.test.cjs
  - tests/dispatch-contract.test.cjs
  - tests/dispatch-lane.test.cjs
  - tests/dispatch-loop.test.cjs
  - tests/dispatch-verify.test.cjs
findings:
  critical: 1
  warning: 2
  info: 1
  total: 4
status: issues_found
---

# Phase 04: Code Review Report

**Reviewed:** 2026-12-28T18:25:00Z
**Depth:** standard
**Files Reviewed:** 21
**Status:** issues_found

## Summary

Reviewed all Phase 4 (`DEBT-01`–`DEBT-05`) changes across `src/dispatch-*.cts`, `src/cli-surface.cts`, `gsd-core/bin/gsd-tools.cjs`, `gsd-core/bin/lib/dispatch-*.cjs`, `gsd-core/workflows/{plan-phase,code-review,code-review-fix}.md`, `docs/CLI-TOOLS.md`, and `tests/dispatch-*.test.cjs`. Targeted dispatch tests (`node --test tests/dispatch-*.test.cjs`) passed 25/25. Note: `~/.gemini/antigravity/gsd-core/references/necessity-review.md` could not be read due to the system protection boundary, so necessity assessment (`necessity:`) is omitted.

Most `DEBT-01..05` and `04-CONTEXT.md` (`1A 2A 3A`) requirements are cleanly implemented, including strict `hasExplicitPassMarker` header-adjacent matching, `review.timeouts.opencode <= 600000` validation, `forcedRuns` audit recording, atomic `.steal` `rename-to-claim` lock recovery, `restoreFromSnapshotDir` rollback error propagation, and workflow `AUTO_MODE`/`PHASE_NUMBER` normalization. However, adversarial review found **1 Critical** bug (`max_rounds` upper-bound mismatch between `strictReadDispatchLoopConfig` and `loadDispatchStateStrict` causing valid configs `11..20` to fail-closed as `corrupt`), **2 Warnings** (`verifyDirtyFiles` not persisted across resumes in `DISPATCH-STATE.json`, and silent default `REVIEWS.md` skip in `dispatch-loop resolve --action conflict`), and **1 Info** item.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: `max_rounds` upper-bound mismatch (`20` vs `10`) corrupts persisted state on resume

**File:** `src/dispatch-lane.cts:217` (and `src/dispatch-loop.cts:87,232`)
**Issue:** `strictReadDispatchLoopConfig` (`src/dispatch-lane.cts:217`) validates `workflow.dispatch_loop.max_rounds` with `readNumStrict(dl, 'max_rounds', 3, 1, 20)`, permitting values up to `20`. However, `loadDispatchStateStrict` (`src/dispatch-loop.cts:87,232`) enforces `parsed.maxRounds > MAX_DISPATCH_ROUNDS` where `MAX_DISPATCH_ROUNDS = 10`. Any valid configuration with `max_rounds` in `11..20` will pass config validation, write `DISPATCH-STATE.json` with `maxRounds: 11..20`, and then fail-closed with `status: 'corrupt'` on every subsequent `dispatch-loop status`, `dispatch-loop resolve`, or controller resume.
**Fix:**
```ts
// src/dispatch-lane.cts
import {
  MAX_DISPATCH_ROUNDS,
  // ...
} from './dispatch-loop.cjs';

// line 217:
const maxRounds = readNumStrict(dl, 'max_rounds', 3, 1, MAX_DISPATCH_ROUNDS);
```
Then rebuild `gsd-core/bin/lib/dispatch-lane.cjs` and add a regression test confirming `max_rounds > MAX_DISPATCH_ROUNDS` is rejected at config validation time.

## Warnings

### WR-01: `verifyDirtyFiles` is not persisted across resumes in `DISPATCH-STATE.json`

**File:** `src/dispatch-lane.cts:1461-1467` (and `src/dispatch-loop.cts:72-75`)
**Issue:** Within a single `runDispatchLoopController` run, `verifyDirtyFiles` is kept separate from `fixerOnlyDirtyFiles`. However, `verifyDirtyFiles` is only a local variable and is not persisted in `DispatchLoopState`. On resume (`loaded.status === 'ok'`), `verifyDirtyFiles` resets to `[]` and `fixerOnlyDirtyFiles` is reconstructed from `(state.expectedDirtyFiles ?? []).filter((f) => currentDirtySet.has(f) && !roundBaselineDirtyFiles.includes(f))`. Any dirty artifact created by `verify_commands` before a pause/escalation/crash is absorbed into `fixerOnlyDirtyFiles` on resume and passed as `fixerDiffFiles`/`planDiffFiles` to `evaluateRound`, violating `04-CONTEXT.md` §1 ("Keep `verify` artifacts strictly separated from `fixerOnlyDirtyFiles` across rounds/resumes") and `DEBT-03`.
**Fix:** Add `verifyDirtyFiles?: readonly string[]` to `DispatchLoopState` (with string-array validation in `loadDispatchStateStrict`), persist it alongside `roundBaselineDirtyFiles` and `expectedDirtyFiles`, and on resume restore `verifyDirtyFiles` from `state.verifyDirtyFiles` (filtered by `currentDirtySet`) while excluding `verifyDirtyFiles` from `fixerOnlyDirtyFiles`.

### WR-02: `dispatch-loop resolve --action conflict` silently skips `REVIEWS.md` check-off when `--slot` is omitted

**File:** `gsd-core/bin/gsd-tools.cjs:5635-5662`
**Issue:** When `--slot` is omitted, `slotRel` defaults to `'REVIEWS.md'`. Because the non-matching check `if (parsed.slot && !replaced)` only fires when `parsed.slot` is explicitly provided, omitting `--slot` when `REVIEWS.md` contains an open `- [ ] REVISION_CONFLICT` line that fails to match `pendingConflict` silently leaves `REVIEWS.md` unchecked while transitioning `DISPATCH-STATE.json` to `REVISING`. On the next round, `countOpenConflictsInSlot` will still observe the open conflict and re-block.
**Fix:** When `fs.existsSync(slotPath)` and `!replaced` and `loopLib` / `REVIEWS.md` still has open `REVISION_CONFLICT` lines, fail closed with an explicit error (or emit a clear error if `REVIEWS.md` had open conflicts and none matched `pendingConflict`), even when `--slot` defaulted to `REVIEWS.md`.

## Info

### IN-01: Symmetric `CR`/`BL` prefix-vs-severity downgrade not flagged as drift

**File:** `src/dispatch-contract.cts:506-508`
**Issue:** `parseCurrentReviewFindings` flags `(prefix === 'WR' || prefix === 'IN') && /^(?:BLOCKER|CRITICAL)$/i.test(declaredRaw)` as `prefixMismatchDrift`, which satisfies the `04-CONTEXT.md` §2 example (`WR-01` declared with `BLOCKER`/`CRITICAL`). However, the inverse mismatch (`CR-01` or `BL-01` declared with `[WARNING]` or `[INFO]`) is not flagged as `driftDetected: true`.
**Fix:** Optionally extend `prefixMismatchDrift` to also flag `(prefix === 'CR' || prefix === 'BL') && /^(?:WARNING|INFO)$/i.test(declaredRaw)`.

---

_Reviewed: 2026-12-28T18:25:00Z_
_Reviewer: the agent (gsd-code-reviewer)_
_Depth: standard_
