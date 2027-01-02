---
phase: 06-ci-hardening-and-anticheat-residuals
reviewed: 2026-12-30T11:46:00Z
depth: deep
files_reviewed: 10
files_reviewed_list:
  - src/dispatch/lane.cts
  - src/dispatch/integration-lane.cts
  - src/cli-surface.cts
  - gsd-core/references/dispatch-loop-gate.md
  - gsd-core/workflows/plan-phase.md
  - gsd-core/workflows/code-review.md
  - gsd-core/workflows/audit-milestone.md
  - tests/dispatch-lane.test.cjs
  - tests/dispatch-integration-lane.test.cjs
  - tests/dispatch-cli.test.cjs
findings:
  critical: 0
  warning: 4
  info: 3
  total: 7
  necessity: 0
status: issues_found
---

# Phase 6: Code Review Report

**Reviewed:** 2026-12-30T11:46:00Z
**Depth:** deep
**Diff Range:** `9a267684d..79df4bf8a`
**Files Reviewed:** 10
**Status:** issues_found
**VERDICT:** PASS (0 BLOCKER, 4 WARNING, 3 INFO)

## Summary

Reviewed the Phase 6 implementation (`9a267684d..79df4bf8a`) against `06-CONTEXT.md`, `06-01-PLAN.md`, and `06-02-PLAN.md`.

All three anti-cheat and contract-validation residuals (`SEC-01` / `IN-01`, `SEC-02` / `IN-03`, `SEC-03` / `GATE-04`) are implemented with fail-closed behavior and verified by `npm run build` (zero uncommitted drift) and targeted tests:
- `src/dispatch/lane.cts` removes `skipCalibrationForTest` from both `ExecuteRoleOptions` and `ControllerOptions` and enforces `verifyCalibratedModel` unconditionally in `executeDispatchRole` before isolation/write-guard setup.
- `src/dispatch/integration-lane.cts` enforces `fs.realpathSync` containment against `repoRoot` in `verifyFileLineCitations`, rejects extra unmapped IDs in `buildIntegrationContract`, and fails closed before spawning `opencode` when `.planning/INTEGRATION-CONTRACT.json` is unreadable, malformed, non-array, or empty.

No **BLOCKER** defects were found. However, **4 WARNING** and **3 INFO** items were identified, primarily around `--auto` forwarding in `plan-phase.md` via `dispatch-loop-gate.md`, hardcoded `--kind plan` in `dispatch-loop-gate.md`, `cli-surface.cts` `NEEDS` / `audit-milestone.md` workstream-stripping, and `runIntegrationCheckLane` returning an unwritten `outputPath` on early contract-validation failures.

## Narrative Findings (AI reviewer)

### Warnings

#### WR-01: `--auto` flag forwarding lost in `plan-phase.md` after extracting `dispatch-loop-gate.md`

- **Severity:** WARNING
- **File:** `gsd-core/references/dispatch-loop-gate.md:15-17` (referenced by `gsd-core/workflows/plan-phase.md:1084`)
- **Issue:** Previously, `gsd-core/workflows/plan-phase.md` normalized `AUTO_MODE` from `$ARGUMENTS` (`AUTO_MODE="${AUTO_MODE:-false}"; case " $ARGUMENTS " in *" --auto "*) AUTO_MODE=true ;; esac`) before invoking `dispatch-loop run`. When that block was extracted to `gsd-core/references/dispatch-loop-gate.md`, the `$ARGUMENTS` `--auto` check was dropped (`AUTO_FLAG=""; if [ "${AUTO_MODE:-false}" = "true" ]; then AUTO_FLAG="--auto"; fi`), and `plan-phase.md` does not set `AUTO_MODE` prior to Step 10 (`auto-advance-check.md` runs at line 1498). Running `/gsd-plan-phase <N> --auto` with `workflow.dispatch_loop.enabled=true` will silently omit `--auto` from `gsd_run dispatch-loop run`.
- **Fix:** Restore `AUTO_MODE` normalization in `gsd-core/references/dispatch-loop-gate.md` before `AUTO_FLAG` is computed:
```bash
AUTO_MODE="${AUTO_MODE:-false}"; case " ${ARGUMENTS:-} " in *" --auto "*) AUTO_MODE=true ;; esac
AUTO_FLAG=""; if [ "$AUTO_MODE" = "true" ]; then AUTO_FLAG="--auto"; fi
```

#### WR-02: `dispatch-loop-gate.md` hardcodes `--kind plan` despite claiming to support `--kind code`

- **Severity:** WARNING
- **File:** `gsd-core/references/dispatch-loop-gate.md:13-17`
- **Issue:** Step 2 prose states `Run dispatch-loop run (--kind plan or --kind code, forwarding --auto when AUTO_MODE=true)`, but the shell snippet on line 17 hardcodes `--kind plan` (`gsd_run dispatch-loop run --phase "${PHASE_NUMBER}" --kind plan ...`). Any future caller (or `code-review.md` if unified later) following the reference with `--kind code` would run the wrong loop kind unless manually edited.
- **Fix:** Parameterize the kind in `gsd-core/references/dispatch-loop-gate.md`:
```bash
DISPATCH_KIND="${DISPATCH_KIND:-plan}"
: "${GSD_WS?}"; gsd_run dispatch-loop run --phase "${PHASE_NUMBER}" --kind "${DISPATCH_KIND}" ${AUTO_FLAG} ${GSD_WS:+--ws=${GSD_WS##* }} ...
```

#### WR-03: Inaccurate `NEEDS['dispatch-loop']` and stripped `gsd_run` / `--ws` in `audit-milestone.md`

- **Severity:** WARNING
- **File:** `src/cli-surface.cts:1204`, `gsd-core/workflows/audit-milestone.md:109-111`
- **Issue:** `src/cli-surface.cts:1204` added `'dispatch-loop': [['phase']]` to `NEEDS`, even though `dispatch-loop` subcommands `logbook-audit`, `integration-contract`, `integration-check`, and `calibrate` operate at milestone/repo scope and do not take `--phase`. In parallel, `gsd-core/workflows/audit-milestone.md:109-111` stripped `gsd_run` and `${GSD_WS:+--ws=${GSD_WS##* }}` from `dispatch-loop logbook-audit`, `dispatch-loop integration-contract`, and `dispatch-loop integration-check` — even though `dispatch-loop` is listed in `WORKSTREAM_DEPENDENT` (`src/cli-surface.cts:1341`). This weakens workstream forwarding and leaves non-executable prose snippets in `audit-milestone.md` to satisfy the static `NEEDS` check.
- **Fix:** Scope `NEEDS` / call-site checks to phase-scoped `dispatch-loop` subcommands (`run`, `status`, `resolve`) rather than the top-level `dispatch-loop` verb, and restore `gsd_run` and `${GSD_WS:+--ws=${GSD_WS##* }}` on `audit-milestone.md:109-111`.

#### WR-04: `runIntegrationCheckLane` returns `outputPath` on early fail-closed errors without writing the report file

- **Severity:** WARNING
- **File:** `src/dispatch/integration-lane.cts:297-350`
- **Issue:** When `runIntegrationCheckLane` fails closed on `fs.readFileSync(contractPath)`, `JSON.parse`, non-array `entries`, or empty `contractIds`, it returns `{ ok: false, verdict: 'FAIL', outputPath: outPath, verifiedCitations: [], failures: [...] }` without creating or writing `outPath` (`INTEGRATION-CHECK.md`). By contrast, post-spawn failures always write the report to `outPath` (line 428). A caller that reads `result.outputPath` after `ok === false` will hit `ENOENT` (or read a stale `INTEGRATION-CHECK.md` from a prior run).
- **Fix:** Either write the fail-closed `INTEGRATION-CHECK.md` report (with `## Failures`) to `outPath` before returning in lines 302-349, or omit/clear stale `outPath` consistently.

### Info

#### IN-01: `verifyFileLineCitations` prefix check `startsWith('..')` over-rejects `..`-prefixed filenames inside `repoRoot`

- **Severity:** INFO
- **File:** `src/dispatch/integration-lane.cts:228,255`
- **Issue:** Both `rel.startsWith('..')` and `realRel.startsWith('..')` treat any relative path beginning with `..` (such as a hypothetical `..config/file.ts` inside `repoRoot`) as an escape. Standard containment checks use `rel === '..' || rel.startsWith('..' + path.sep)`.
- **Fix:** Replace `realRel.startsWith('..')` with `(realRel === '..' || realRel.startsWith('..' + path.sep))`.

#### IN-02: `runIntegrationCheckLane` silently skips malformed items inside `parsedContract.entries` when at least one valid entry exists

- **Severity:** INFO
- **File:** `src/dispatch/integration-lane.cts:333-341`
- **Issue:** If `parsedContract.entries` contains `[null, { id: 'GATE-04' }]` or an item with a non-string `id`, the loop skips the malformed item and proceeds with `contractIds = ['GATE-04']`. Failing closed on any non-object or missing/empty `id` element would be stricter.
- **Fix:** Return `FAIL` if any element in `parsedContract.entries` lacks a non-empty string `id`.

#### IN-03: Direct `executeDispatchRole` calibration test covers missing calibration but not expired/drifted directly

- **Severity:** INFO
- **File:** `tests/dispatch-lane.test.cjs:2180-2199`
- **Issue:** `06-02-PLAN.md` Task 1 specified direct-caller fail-closed tests for missing, expired, and drifted calibration. `tests/dispatch-lane.test.cjs:2180-2199` tests missing calibration directly on `executeDispatchRole` (while expired/drifted cases are covered via `verifyCalibratedModel` in `tests/dispatch-calibration.test.cjs` and `runDispatchLoopController`). Adding expired and drifted cases directly on `executeDispatchRole` would complete the matrix.
- **Fix:** Add two assertions in `tests/dispatch-lane.test.cjs` seeding an expired and a model-mismatched `DISPATCH-CALIBRATION.json` and asserting `executeDispatchRole` returns `dispatch_failed` with `directSpawnCalled === false`.

---

_Reviewed: 2026-12-30T11:46:00Z_
_Reviewer: the agent (gsd-code-reviewer)_
_Depth: deep_
