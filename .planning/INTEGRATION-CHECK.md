# Integration Check Report

- **Verdict**: PASS
- **Model**: nararouter/gpt-6-luna-free
- **Contract**: .planning/INTEGRATION-CONTRACT.json
- **Verified `file:line` citations**: 61
- **Note**: Existence and line-range verified mechanically; content relevance spot-checked by Muse.

## Checker Output

I’ll audit the repository in read-only mode, first loading the project/agent guidance and milestone metadata, then tracing each contract entry end-to-end with file-and-line evidence. I’ll report every entry as wired or broken and finish with the required verdict line.
The two referenced bootstrap files are not present at the supplied `C:\Users\user\.claude\gsd-core\references\...` paths, so I’m proceeding with the repository-local contract and requirements as the authoritative context. The contract contains 9 entries and the requirements map confirms all 9 IDs; I’m now tracing implementation callers, workflow wiring, and tests rather than relying on summary claims.
## Integration Check Complete

### Overall Verdict

**PASS** — all 9 integration-contract entries are wired end-to-end. No BLOCKER findings were identified.

### Wiring Summary

- **Connected:** 9 contract entries
- **Orphaned:** 0
- **Missing:** 0
- **Warnings:** 1 expected partial gate

### API / CLI Coverage

- **Consumed:** 6 dispatch-loop CLI paths and workflow integrations
- **Orphaned:** 0
- `dispatch-loop run`, `status`, `resolve`, `calibrate`, `logbook-audit`, `integration-contract`, and `integration-check` are routed through `gsd-tools.cjs`.

### Auth / Isolation Protection

This milestone has no user-authentication surface. Its equivalent protection boundary is dispatch isolation and write-role guarding:

- Read-only roles reject unsupported read-only execution.
- Write roles require allowed paths and protected snapshots.
- Worker modifications are audited and reverted on violation.
- Logbook and dispatch state files are protected from worker writes.

Evidence: `src/dispatch/lane.cts:777`, `src/dispatch/lane.cts:828`, `src/dispatch/lane.cts:1036`, `src/dispatch/lane.cts:692`

---

## Contract Verification

### DEBT-01 — WIRED

**Contract:** `AUTO_MODE` / `PHASE_NUMBER` forwarding and fail-closed `code_review` / dispatch-loop gates.

Evidence:

- Plan workflow validates `workflow.dispatch_loop.enabled`, normalizes `AUTO_MODE` and `PHASE_NUMBER`, invokes the CLI, and fails closed when state is absent: `gsd-core/workflows/plan-phase.md:1084`
- Code review workflow forwards `FIX_AUTO` / `AUTO_MODE` and `PHASE_NUMBER` to `dispatch-loop run`: `gsd-core/workflows/code-review.md:134`
- Code-review-fix checks `workflow.code_review` before dispatch and rejects malformed values: `gsd-core/workflows/code-review-fix.md:77`
- CLI regression tests verify malformed config, missing state, and escalation handling: `tests/dispatch-cli.test.cjs:195`

**Status:** WIRED

---

### DEBT-02 — WIRED

**Contract:** `strictReadDispatchLoopConfig` and `loadDispatchStateStrict` validate the dispatch-loop schema.

Evidence:

- `strictReadDispatchLoopConfig` is exported and validates dispatch-loop object shape, unknown keys, boolean fields, numeric limits, verify commands, review timeouts, and model values: `src/dispatch/lane.cts:163`
- `runDispatchLoopController` calls the strict config reader before execution: `src/dispatch/lane.cts:1323`
- `loadDispatchStateStrict` validates persisted state versions, modes, state names, counters, findings, conflicts, dirty-file arrays, forced runs, and config snapshots: `src/dispatch/loop.cts:230`
- The controller loads persisted state through that strict loader: `src/dispatch/lane.cts:1438`
- CLI status also uses the strict state loader: `gsd-core/bin/gsd-tools.cjs:5715`

**Status:** WIRED

---

### DEBT-03 — WIRED

**Contract:** Per-round dirty baseline reset and rename-to-claim CAS/lock handling.

Evidence:

- `prepareWriteRoleGuard` accepts and evaluates `expectedDirtyFiles`: `src/dispatch/verify.cts:403`
- The controller computes initial dirty state and persists `roundBaselineDirtyFiles` and `expectedDirtyFiles`: `src/dispatch/lane.cts:1516`
- Each checking round refreshes the live baseline and excludes known fixer/verification files: `src/dispatch/lane.cts:1576`
- The updated dirty-file sets are passed into role execution and persisted after evaluation: `src/dispatch/lane.cts:1628`, `src/dispatch/lane.cts:1729`
- State persistence rejects stale caller sequence values using `callerSeq !== diskSeq`: `src/dispatch/loop.cts:385`
- Stale lock-steal recovery uses atomic rename-to-claim handling: `src/dispatch/lane.cts:1224`

**Status:** WIRED

---

### DEBT-04 — WIRED

**Contract:** Strict pass-marker parsing and drift escalation.

Evidence:

- `hasExplicitPassMarker` removes fenced, indented, and quoted content, rejects contradictory/negated markers, and requires the appropriate heading or standalone status marker: `src/dispatch/contract.cts:885`
- `parseCheckOutput` uses the strict pass-marker parser for both plan-check and code-review modes: `src/dispatch/contract.cts:944`
- Finding normalization records prefix/severity and schema drift: `src/dispatch/contract.cts:506`
- The loop counts drifted findings and escalates instead of converging: `src/dispatch/loop.cts:629`
- The escalation reason is persisted as `Schema drift detected (...)`: `src/dispatch/loop.cts:670`

**Status:** WIRED

---

### DEBT-05 — WIRED

**Contract:** Dispatch-loop CLI documentation, prompt-cap refusal, and rollback error propagation.

Evidence:

- CLI documentation describes all dispatch-loop commands, flags, fail-closed behavior, force audit entries, and exit statuses: `docs/CLI-TOOLS.md:1568`
- The CLI routes `dispatch-loop run` into `runDispatchLoopController`, including `--auto`, `--force`, and `--force-reason`: `gsd-core/bin/gsd-tools.cjs:5784`
- The lane invokes `refuseIfOverCap` as part of role execution: `gsd-core/bin/lib/dispatch/lane.cjs:774`
- Rollback restoration is called by the controller and escalates if restoration fails: `src/dispatch/lane.cts:1555`
- CLI tests cover non-converged exit status, phase ambiguity, and missing conflict slots: `tests/dispatch-cli.test.cjs:185`

**Status:** WIRED

---

### GATE-01 — WIRED WITH EXPECTED PARTIAL WARNING

**Contract:** Per-module mutation thresholds.

Evidence:

- The mutation configuration maps each module to its compiled implementation and corresponding test suite: `stryker.dispatch.config.mjs:10`
- `contract`, `loop`, and `verify` use `break: 80`; `lane` uses the explicitly documented v2.1 ratchet floor of `65`: `stryker.dispatch.config.mjs:58`
- Requirements record the achieved mutation scores and the lane deferral: `.planning/REQUIREMENTS.md:24`
- The phase summary records `contract 80.32%`, `loop 84.17%`, `verify 81.38%`, and `lane 65.13%`: `.planning/phases/05-anti-cheat-gates-logbook-isolation-dispatch-integration-lane/05-SUMMARY.md:15`

**Status:** WIRED

**Warning:** The lane module remains below the eventual 80% target, but this is an explicitly documented and contractually accepted v2.0 partial gate, not a broken connection.

---

### GATE-02 — WIRED

**Contract:** Calibration fails closed for unset, missing, mismatched, expired, or failed models.

Evidence:

- `verifyCalibratedModel` rejects an empty model: `src/dispatch/calibration.cts:314`
- It rejects missing, corrupt, invalid, mismatched, failed, and expired calibration records: `src/dispatch/calibration.cts:322`
- `runDispatchLoopController` invokes the calibration check before acquiring the controller lock or running roles: `src/dispatch/lane.cts:1369`
- The CLI calibration command persists both successful and failed calibration results: `gsd-core/bin/gsd-tools.cjs:5591`, `src/dispatch/calibration.cts:410`
- CLI tests verify missing and mismatched calibration refusal: `tests/dispatch-cli.test.cjs:215`

**Status:** WIRED

---

### GATE-03 — WIRED

**Contract:** Controller-only logbook writes, worker isolation, and `--force` audit aggregation.

Evidence:

- Logbook writes validate the tail and append only structured controller entries: `src/dispatch/logbook.cts:58`
- Logbook paths are included in protected paths for dispatch roles: `src/dispatch/lane.cts:692`
- Worker write-role execution uses protected snapshots and allowed paths: `src/dispatch/lane.cts:808`
- Post-role auditing detects violations and reverts as necessary: `src/dispatch/lane.cts:1036`
- Forced runs are recorded in both `forcedRuns` and `DISPATCH-LOGBOOK.jsonl`: `src/dispatch/lane.cts:1494`
- `logbook-audit` aggregates force entries across phase directories: `src/dispatch/logbook.cts:75`
- The milestone workflow runs logbook audit before sign-off: `gsd-core/workflows/audit-milestone.md:107`
- CLI tests cover successful aggregation and torn-line failure: `tests/dispatch-cli.test.cjs:248`

**Status:** WIRED

---

### GATE-04 — WIRED

**Contract:** 1:1 requirements contract plus read-only integration checking with verified `file:line` citations.

Evidence:

- Active requirement IDs are extracted from `REQUIREMENTS.md`: `src/dispatch/integration-lane.cts:39`
- Contract generation rejects incomplete/duplicate entries and missing requirement mappings: `src/dispatch/integration-lane.cts:104`
- The integration lane requires the checker agent prompt and contract before dispatch: `src/dispatch/integration-lane.cts:268`
- It dispatches the checker using the read-only environment and `--agent plan`: `src/dispatch/integration-lane.cts:297`
- Every citation is checked for repository containment, file existence, and line bounds: `src/dispatch/integration-lane.cts:198`
- Every contract ID must appear in checker output, and missing IDs fail the lane: `src/dispatch/integration-lane.cts:330`
- The CLI routes both contract generation and integration checking: `gsd-core/bin/gsd-tools.cjs:5617`, `gsd-core/bin/gsd-tools.cjs:5666`
- The milestone workflow refreshes the contract and runs integration-check before finalizing the audit: `gsd-core/workflows/audit-milestone.md:111`
- E2E tests cover fabricated lines, missing files, omitted IDs, malformed verdicts, and valid PASS output: `tests/dispatch-integration-lane.test.cjs:116`

**Status:** WIRED

---

## E2E Flow Status

### Complete: Plan-check dispatch

`plan-phase.md` → config gate → `dispatch-loop run --kind plan` → CLI router → controller → calibration/config/state checks → read-only checker → finding parser → state persistence.

Evidence: `gsd-core/workflows/plan-phase.md:1084`, `gsd-core/bin/gsd-tools.cjs:5784`, `src/dispatch/lane.cts:1323`

### Complete: Code-review / fixer dispatch

`code-review.md` or `code-review-fix.md` → `workflow.code_review` gate → dispatch-loop config gate → `dispatch-loop run --kind code` → checker/fixer roles → write guard → audit → state/logbook persistence.

Evidence: `gsd-core/workflows/code-review.md:129`, `gsd-core/workflows/code-review-fix.md:77`, `src/dispatch/lane.cts:1628`, `src/dispatch/lane.cts:1761`

### Complete: Calibration flow

`dispatch-loop calibrate --model` → calibration harness → fixed sample evaluation → persisted calibration record → subsequent controller model verification.

Evidence: `gsd-core/bin/gsd-tools.cjs:5591`, `src/dispatch/calibration.cts:366`, `src/dispatch/lane.cts:1369`

### Complete: Milestone integration audit

`audit-milestone.md` → logbook audit → integration-contract generation → read-only integration checker → citation verification → `.planning/INTEGRATION-CHECK.md`.

Evidence: `gsd-core/workflows/audit-milestone.md:107`, `src/dispatch/integration-lane.cts:254`

### Complete: Force-run audit flow

`--force` → controller records `forcedRuns` and `force_run` logbook entry → milestone `logbook-audit` aggregates all phase entries and rejects corrupt tails.

Evidence: `gsd-core/bin/gsd-tools.cjs:5789`, `src/dispatch/lane.cts:1494`, `src/dispatch/logbook.cts:75`

---

## Requirements Integration Map

| Requirement | Integration Path | Status | Issue |
|---|---|---|---|
| DEBT-01 | Workflow phase/code-review variables → `dispatch-loop run` CLI → controller state/fail-closed handling | WIRED | — |
| DEBT-02 | `strictReadDispatchLoopConfig` / `loadDispatchStateStrict` → controller and CLI status consumers | WIRED | — |
| DEBT-03 | Loop dirty-baseline tracking → write-role guard → CAS/lock recovery | WIRED | — |
| DEBT-04 | Contract parser → normalized findings → loop drift counter → escalation state | WIRED | — |
| DEBT-05 | CLI/docs → lane prompt-cap and rollback code → regression tests | WIRED | — |
| GATE-01 | Stryker module map → compiled dispatch modules → module-specific test suites and thresholds | WIRED | Lane remains at accepted 65% v2.0 ratchet floor |
| GATE-02 | Calibration harness → persisted model record → controller fail-closed verification | WIRED | — |
| GATE-03 | Controller logbook writer → protected worker paths → milestone aggregation CLI/workflow | WIRED | — |
| GATE-04 | REQUIREMENTS IDs → integration contract → read-only checker → verified citations → audit report | WIRED | — |

### Requirements with no cross-phase wiring

None. All 9 active v2.0 requirements are represented in `.planning/INTEGRATION-CONTRACT.json` and have implementation-level consumers.

VERDICT: PASS
