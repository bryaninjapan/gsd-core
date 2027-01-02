---
phase: 05-anti-cheat-gates-logbook-isolation-dispatch-integration-lane
reviewed: 2026-12-29T19:25:00Z
depth: standard
files_reviewed: 14
files_reviewed_list:
  - stryker.dispatch.config.mjs
  - src/dispatch/index.cts
  - src/dispatch/calibration.cts
  - src/dispatch/logbook.cts
  - src/dispatch/integration-lane.cts
  - src/dispatch/lane.cts
  - src/cli-surface.cts
  - gsd-core/bin/gsd-tools.cjs
  - gsd-core/workflows/audit-milestone.md
  - tests/dispatch-calibration.test.cjs
  - tests/dispatch-logbook.test.cjs
  - tests/dispatch-integration-lane.test.cjs
  - tests/dispatch-cli.test.cjs
  - tests/dispatch-lane.test.cjs
findings:
  critical: 0
  warning: 3
  info: 3
  total: 6
status: warnings_resolved_in_955ce9977
disposition: "WR-01, WR-02, WR-03 fixed with regression tests in commit 955ce9977 (98/98 dispatch tests, lint, static checks pass); IN-01..IN-03 queued for v2.1 in STATE.md."
---

# Phase 05: Code Review Report

**Reviewed:** 2026-12-29T19:25:00Z
**Depth:** standard
**Files Reviewed:** 14
**Status:** warnings_resolved_in_955ce9977 (`WR-01`..`WR-03` fixed; `IN-01`..`IN-03` queued in `STATE.md` for `v2.1`)

## Summary

Reviewed all Phase 5 changes covering `GATE-01` (`stryker.dispatch.config.mjs`), `GATE-02` (`src/dispatch/calibration.cts`), `GATE-03` (`src/dispatch/logbook.cts`, `collectExtraProtectedPaths` & `--force` audit in `src/dispatch/lane.cts`), `GATE-04` (`src/dispatch/integration-lane.cts`, `src/cli-surface.cts`, `routeDispatchLoop` in `gsd-core/bin/gsd-tools.cjs`, `gsd-core/workflows/audit-milestone.md`), and the 5 corresponding test suites.

Note: `~/.gemini/antigravity/gsd-core/references/necessity-review.md` was unreadable due to a tool permission boundary outside the workspace, so `necessity:` assessment is omitted from this report.

Verification of the four requested focus areas:
1. **Fail-closed calibration & logbook tail**: `runDispatchLoopController` fails closed when `cfg.model` is unset, calibration is missing/expired/mismatched/failed, or `DISPATCH-LOGBOOK.jsonl` has a torn/corrupt tail. However, `verifyCalibratedModel` has a crash bug if a failed calibration JSON omits `reasons` (`WR-01`), and `aggregateForceLogbookEntries` can throw on `null`/primitive JSONL lines earlier in the file (`WR-02`).
2. **Logbook worker isolation & `--force` audit**: `collectExtraProtectedPaths` includes `DISPATCH-LOGBOOK.jsonl` for both read-only and write roles, preventing worker tampering, and `runDispatchLoopController` records `--force` runs in both `DISPATCH-STATE.json` (`forcedRuns`) and `DISPATCH-LOGBOOK.jsonl`.
3. **`GATE-04` 1:1 `REQUIREMENTS.md` contract & `file:line` checks**: `buildIntegrationContract` enforces that all non-deferred requirement IDs from `REQUIREMENTS.md` are mapped, and `verifyFileLineCitations` + `routeDispatchLoop` (`secLib.tryWithinRoot`) enforce path-traversal and line-bounds checks. Minor gaps noted in `IN-02` and `IN-03`.
4. **Stryker thresholds**: `stryker.dispatch.config.mjs` keeps `break: 80` for `contract`, `loop`, and `verify`, and applies the `break: 65` ratchet floor exclusively to `mod === 'lane'`.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: `verifyCalibratedModel` throws `TypeError` when a failed calibration record omits `reasons`

**File:** `src/dispatch/calibration.cts:342`
**Issue:** `verifyCalibratedModel` validates `typeof parsed.model === 'string'` and `typeof parsed.passed === 'boolean'`, then on `!parsed.passed` unconditionally calls `parsed.reasons.join('; ')`. If `DISPATCH-CALIBRATION.json` is malformed or hand-crafted with `{"model":"x","passed":false}` (missing `reasons` or non-array `reasons`), `verifyCalibratedModel` throws an uncaught `TypeError` instead of returning `{ ok: false, reason: ... }`.
**Fix:**
```ts
if (!parsed.passed) {
  const reasons = Array.isArray(parsed.reasons) ? parsed.reasons.join('; ') : 'no reasons recorded';
  return {
    ok: false,
    reason: `Calibration record for "${model}" failed hard gate (${reasons})`,
  };
}
```

### WR-02: `aggregateForceLogbookEntries` throws uncaught `TypeError` on `null` or primitive JSONL lines

**File:** `src/dispatch/logbook.cts:99`
**Issue:** `validateLogbookTail` verifies that the *last* line of `DISPATCH-LOGBOOK.jsonl` is a non-null, non-array JSON object, but `aggregateForceLogbookEntries` reads all earlier lines and immediately accesses `parsed.forced === true || parsed.event === 'force_run'` after `JSON.parse(lines[i])`. If an earlier line is `null\n` or `123\n`, `parsed.forced` throws `TypeError` outside the `try/catch`? Actually it is inside `try/catch`, so it records a `TypeError` string in `errors` — wait: for `123\n`, `parsed.forced` is `undefined` (no throw, silently skipped), whereas for `null\n` it throws `TypeError: Cannot read properties of null`. Explicitly validating non-null plain object ensures consistent schema error reporting for both `null` and primitives.
**Fix:**
```ts
const parsed = JSON.parse(lines[i]) as unknown;
if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
  errors.push(`${lbPath}:${i + 1}: logbook entry is not a JSON object`);
  continue;
}
const entry = parsed as LogbookEntry;
if (entry.forced === true || entry.event === 'force_run') {
  entries.push({ phaseDir: dir.name, logbookPath: lbPath, entry });
}
```

### WR-03: `audit-milestone.md` invokes `node gsd-tools.cjs` instead of `gsd_run`

**File:** `gsd-core/workflows/audit-milestone.md:125`
**Issue:** Step 3 instructs the orchestrator to run `node gsd-tools.cjs dispatch-loop logbook-audit --json`. Unlike every other command in `audit-milestone.md` (which uses `gsd_run`), `gsd-tools.cjs` is not located at the repository root (`gsd-core/bin/gsd-tools.cjs` or installed runtime path), so running `node gsd-tools.cjs ...` directly will fail with `MODULE_NOT_FOUND`.
**Fix:**
```markdown
Run `gsd_run dispatch-loop logbook-audit --json ${GSD_WS:+--ws=${GSD_WS##* }}` (if `.planning/phases/*/DISPATCH-LOGBOOK.jsonl` exists) to aggregate all `--force` override entries across phases and surface any torn/corrupt logbook tails before milestone sign-off.
```

## Info

### IN-01: `ExecuteRoleOptions.skipCalibrationForTest` is declared but unused in `executeDispatchRole`

**File:** `src/dispatch/lane.cts:763`
**Issue:** `ExecuteRoleOptions` declares `readonly skipCalibrationForTest?: boolean;`, but `executeDispatchRole` never checks `verifyCalibratedModel` (calibration is only enforced in `runDispatchLoopController`). Either remove the unused option from `ExecuteRoleOptions` or enforce calibration in `executeDispatchRole` when `skipCalibrationForTest !== true` so direct callers cannot bypass `GATE-02`.
**Fix:** Remove `skipCalibrationForTest` from `ExecuteRoleOptions` if `executeDispatchRole` is intentionally controller-internal, or call `verifyCalibratedModel` inside `executeDispatchRole` when `opts.skipCalibrationForTest !== true`.

### IN-02: `buildIntegrationContract` silently overwrites duplicate requirement IDs

**File:** `src/dispatch/integration-lane.cts:97`
**Issue:** `byId.set(entry.id, entry)` silently overwrites any earlier entry with the same `id`, and extra entries not in `REQUIREMENTS.md` are accepted without warning.
**Fix:** Reject duplicate `entry.id` values before inserting into `byId` so contract authoring mistakes fail loudly.

### IN-03: `verifyFileLineCitations` does not resolve symlinks before checking `repoRoot` containment

**File:** `src/dispatch/integration-lane.cts:158-162`
**Issue:** `verifyFileLineCitations` uses `path.resolve(rootResolved, c.filePath)` and `path.relative(rootResolved, candidate)`, which blocks `../` and absolute path traversal, but a symlink inside `repoRoot` pointing outside `repoRoot` would pass the `path.relative` check.
**Fix:** After `fs.existsSync(candidate)`, check `path.relative(fs.realpathSync(rootResolved), fs.realpathSync(candidate))` does not escape `repoRoot`.

---

_Reviewed: 2026-12-29T19:25:00Z_
_Reviewer: the agent (gsd-code-reviewer)_
_Depth: standard_
