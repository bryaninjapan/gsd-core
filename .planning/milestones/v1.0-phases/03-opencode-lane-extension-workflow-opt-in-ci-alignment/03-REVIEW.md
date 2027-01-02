---
phase: 03-opencode-lane-extension-workflow-opt-in-ci-alignment
reviewed: 2026-12-28T09:32:00Z
depth: standard
files_reviewed: 11
files_reviewed_list:
  - src/dispatch-contract.cts
  - src/dispatch-loop.cts
  - src/dispatch-verify.cts
  - src/dispatch-lane.cts
  - src/config-loader.cts
  - src/cli-surface.cts
  - gsd-core/bin/gsd-tools.cjs
  - gsd-core/bin/shared/config-schema.manifest.json
  - gsd-core/workflows/plan-phase.md
  - gsd-core/workflows/code-review.md
  - gsd-core/workflows/code-review-fix.md
findings:
  critical: 4
  warning: 6
  info: 2
  total: 12
status: issues_found
---

# Phase 3: Code Review Report

**Reviewed:** 2026-12-28T09:32:00Z
**Depth:** standard
**Files Reviewed:** 11
**Status:** issues_found

## Summary

Reviewed the Phase 3 implementation (`dispatch-contract`, `dispatch-loop`, `dispatch-verify`, `dispatch-lane`, `config-loader` projection, `cli-surface`, `gsd-tools.cjs` `routeDispatchLoop`, `config-schema.manifest.json`, and the opt-in `dispatch_loop` blocks in `plan-phase.md`, `code-review.md`, and `code-review-fix.md`) against `03-CONTEXT.md` and `03-01`/`03-02-PLAN.md`.

Note: `~/.gemini/antigravity/gsd-core/references/necessity-review.md` was unreadable due to system protection boundary rules, so `necessity:` assessment is omitted from this report.

While the core state machine, schema registration, and workflow opt-in gates are structured cleanly, **4 Critical** fail-closed/correctness bugs and **6 Warnings** were found:
- Killed write-role attempts (`idle_timeout`/`timeout`) that only touch `allowedPaths` are not reverted to `git_before` before retry, and their partial `touchedFiles` are still added to `expectedDirtyFiles`.
- `retryCount` is not reset to `0` when `recordRevisionOutcome` advances to the next round.
- `verify_skipped: true` is not persisted in `DISPATCH-STATE.json` when `allow_empty_verify: true` bypasses empty `verify_commands`.
- Unauthorized public API `export` changes detected by `detectPublicApiChanges` are flagged but not reverted.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: Killed write-role attempt skips `git_before` revert before retry

**File:** `src/dispatch-lane.cts:651-669` (and `src/dispatch-lane.cts:843-851`)
**Issue:** `auditWriteRoleRound(guardPrep.guard)` only reverts the working tree when `violations.length > 0`. When a write role (`revise` or `code-fixer`) is killed mid-flight by `idleTimeoutMs` or `totalTimeoutMs` (`dispatchStatus.kind === 'dispatch_failed'`) after modifying only files inside `allowedPaths`, `audit.ok` is `true` and no revert occurs. `runDispatchLoopController` (`src/dispatch-lane.cts:843`) then merges `writeOutcome.touchedFiles` into `expectedDirtyFiles`, so the retry attempt runs on top of the half-written/corrupted edits instead of a clean `git_before` baseline (violating `03-CONTEXT.md` §2 "Pre-retry clean baseline").
**Fix:**
```ts
// In src/dispatch-lane.cts (executeDispatchRole), after auditWriteRoleRound:
if (dispatchStatus.kind === 'dispatch_failed' && !isReadOnly && audit.touchedFiles.length > 0) {
  revertGuardWorkspace(guardPrep.guard);
  return {
    dispatchStatus,
    rawOutput: extractedOutput,
    touchedFiles: [],
  };
}
```
And in `runDispatchLoopController` (`src/dispatch-lane.cts:843`), only append `writeOutcome.touchedFiles` to `expectedDirtyFiles` when `writeOutcome.dispatchStatus.kind === 'ok'`.

### CR-02: `retryCount` is never reset when advancing to the next round

**File:** `src/dispatch-loop.cts:567-573`
**Issue:** `recordRevisionOutcome` increments `iteration: state.iteration + 1` when `outcome.kind === 'revised'`, but omits `retryCount: 0`. Retries consumed in Round 1 carry over into Round 2+, violating `03-CONTEXT.md` §2 ("`retryCount` resets when advancing to the next round") and causing premature `ESCALATED` failures.
**Fix:**
```ts
// src/dispatch-loop.cts:567-573
return {
  ...state,
  state: 'CHECKING',
  iteration: state.iteration + 1,
  retryCount: 0,
  previousConflictProperty: null,
  pendingConflict: null,
};
```

### CR-03: `verify_skipped: true` is not recorded in `DISPATCH-STATE.json`

**File:** `src/dispatch-loop.cts:36-70` (and `src/dispatch-lane.cts:775-780`)
**Issue:** `03-CONTEXT.md` §3 and `03-01-PLAN.md` Task 1 require recording `verify_skipped: true` in `DISPATCH-STATE.json` when `allow_empty_verify: true` skips empty `verify_commands`. Currently `verifySkipped` is only returned on `ControllerResult` in `src/dispatch-lane.cts:698, 858` and is absent from `DispatchLoopState` and `DISPATCH-STATE.json`.
**Fix:**
```ts
// In src/dispatch-loop.cts (DispatchLoopState & createInitialLoopState):
readonly verify_skipped?: boolean;

// In src/dispatch-lane.cts (runDispatchLoopController) after runVerifyCommands:
if (verifyRes.skipped) {
  verifySkipped = true;
  state = { ...state, verify_skipped: true };
}
```

### CR-04: Public API signature violation in `code-fixer` is not reverted

**File:** `src/dispatch-lane.cts:672-686`
**Issue:** When `detectPublicApiChanges` flags unauthorized `export` modifications in `.cts`/`.ts` files after `auditWriteRoleRound` has passed, `executeDispatchRole` returns `guardViolation` and transitions to `ESCALATED`, but leaves the unauthorized `export` edits un-reverted in the working tree.
**Fix:**
```ts
// Export a revert helper from src/dispatch-verify.cts and call it when apiAudit.violated is true:
if (apiAudit.violated) {
  revertWriteRoleWorkspace(guardPrep.guard);
  return {
    dispatchStatus: {
      kind: 'dispatch_failed',
      slug: 'opencode',
      reason: 'unavailable',
      detail: `Unrequested public API export change in: ${apiAudit.unauthorizedApiFiles.join(', ')}`,
    },
    rawOutput: extractedOutput,
    touchedFiles: [],
    guardViolation: `Public API modified: ${apiAudit.unauthorizedApiFiles.join(', ')}`,
  };
}
```

## Warnings

### WR-01: `runDispatchLoopController` never parses `REVISION_CONFLICT` or writes to the conflict slot

**File:** `src/dispatch-lane.cts:830-852`
**Issue:** `recordRevisionOutcome` supports `{ kind: 'conflict', conflict: RevisionConflict }` (`src/dispatch-loop.cts:535-565`) and `upsertConflictSlot` is implemented in `dispatch-loop.cts`, but `runDispatchLoopController` only passes `{ kind: 'failed' }` or `{ kind: 'revised' }` (`src/dispatch-lane.cts:844-850`). `CONFLICT` state is unreachable during controller execution.
**Fix:** Parse structured `REVISION_CONFLICT` output from `writeOutcome.rawOutput` when `opts.mode === 'plan-check'`, call `upsertConflictSlot` on `REVIEWS.md`, and pass `{ kind: 'conflict', conflict }` to `recordRevisionOutcome`.

### WR-02: `dispatch-loop resolve --action conflict` ignores `--slot` and leaves `REVIEWS.md` unchecked

**File:** `gsd-core/bin/gsd-tools.cjs:5610-5627`
**Issue:** `src/cli-surface.cts:298` declares `--slot` for `dispatch-loop`, but `routeDispatchLoop` never reads `parsed.slot` and never marks `- [ ] REVISION_CONFLICT` as resolved in `REVIEWS.md`. On the next `CHECKING` round, `countOpenConflictsInSlot` (`src/dispatch-lane.cts:799`) still sees an open checkbox and `evaluateRound` immediately escalates.
**Fix:** When `action === 'conflict'`, update matching `- [ ] REVISION_CONFLICT` lines to `- [x] REVISION_CONFLICT` in `path.join(phaseDir, 'REVIEWS.md')` (filtering by `parsed.slot` if provided) before saving `DISPATCH-STATE.json`.

### WR-03: Resuming `runDispatchLoopController` in `REVISING` / `FAILED` loses `expectedDirtyFiles`

**File:** `src/dispatch-lane.cts:741`
**Issue:** `expectedDirtyFiles` is initialized to `[]` in memory on every `runDispatchLoopController` call rather than persisted in `DISPATCH-STATE.json`. Resuming after `dispatch-loop resolve --action conflict` (`state === 'REVISING'`) fails closed in `prepareWriteRoleGuard` if prior rounds left expected dirty files. Additionally, `restoreFromSnapshotDir` (`src/dispatch-verify.cts:514`) is never invoked on crash recovery.
**Fix:** Persist `expectedDirtyFiles` in `DispatchLoopState` (or call `restoreFromSnapshotDir` when resuming from `FAILED`) so resumed runs have a consistent dirty-file baseline.

### WR-04: `--agent plan` flag prepended before `run` subcommand in OpenCode argv

**File:** `src/dispatch-lane.cts:581-587`
**Issue:** `REVIEWER_LANES` (`src/review-lane-descriptor.cts:420`) configures `opencode` with `args: ['run', '{{model}}', '{{effort}}', '--format', 'json', '-']`. Prepending `['--agent', 'plan', ...planWithPrompt.argv]` yields `opencode --agent plan run ...`, placing the `run` subcommand option before `run`.
**Fix:** Insert `'--agent', 'plan'` immediately after `'run'` when `planWithPrompt.argv[0] === 'run'`.

### WR-05: `routeDispatchLoop` exits 0 on fail-closed configuration errors

**File:** `gsd-core/bin/gsd-tools.cjs:5630-5643`
**Issue:** When `runDispatchLoopController` fails closed (e.g. `res.ok === false` with `res.error` for empty `verify_commands`), `routeDispatchLoop` calls `output(res, raw); return;` and exits with status `0`.
**Fix:** Set `process.exitCode = 1` (or call `error(res.error)`) when `res.error` is present.

### WR-06: `saveDispatchState` uses temp-rename without lock-file coordination

**File:** `src/dispatch-loop.cts:176-191`
**Issue:** `03-CONTEXT.md` §3 specifies atomic state persistence with lock + temp-rename (`retryRenameSync`). `saveDispatchState` implements temp-file + `retryRenameSync`, but has no lock guard against concurrent writers.
**Fix:** Acquire a short-lived `.lock` file around the write/rename sequence (with stale-lock recovery) or enforce single-writer locking at the controller boundary.

## Info

### IN-01: Redundant `trackFindingRecurrence` call in `runDispatchLoopController`

**File:** `src/dispatch-lane.cts:793`
**Issue:** `runDispatchLoopController` calls `trackFindingRecurrence(state.activeFindings, withVerify)` immediately before `evaluateRound`, which also calls `trackFindingRecurrence(state.activeFindings, dedupedRaw)` (`src/dispatch-loop.cts:405-408`).
**Fix:** Pass `withVerify` directly to `evaluateRound`.

### IN-02: `detectPublicApiChanges` regex misses `export default` and re-exports

**File:** `src/dispatch-verify.cts:502`
**Issue:** `/^[+-]\s*export\s+(?:async\s+)?(?:function|class|interface|type|const|enum)\b/` does not match `export default`, `export { ... }`, `export *`, or `export let`.
**Fix:** Broaden the regex to `/^[+-]\s*export\s+(?:default\b|declare\b|async\b|function\b|class\b|interface\b|type\b|const\b|let\b|enum\b|\{|\*)/`.

---

_Reviewed: 2026-12-28T09:32:00Z_
_Reviewer: the agent (gsd-code-reviewer)_
_Depth: standard_
