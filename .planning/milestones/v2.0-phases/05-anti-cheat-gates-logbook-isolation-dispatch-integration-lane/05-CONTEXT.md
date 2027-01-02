# Phase 5: Anti-Cheat Gates, Logbook Isolation & Dispatch Integration Lane - Context

**Gathered:** 2026-12-29
**Status:** Ready for planning (updated per `PHASE5-PLAN-ADVICE.md`)
**Source:** User decisions (`Module Option A` + `1A 2A 3A 4A` + `CI Option A`) + [PHASE5-PLAN-ADVICE.md](file:///C:/Users/user/Documents/gsd-core/.planning/muse/PHASE5-PLAN-ADVICE.md) + [V2-SCOPE-DECISION.md](file:///C:/Users/user/Documents/gsd-core/.planning/muse/V2-SCOPE-DECISION.md) + [VERIFY-phase4-fix.md](file:///C:/Users/user/Documents/gsd-core/.planning/muse/VERIFY-phase4-fix.md)

<domain>
## Phase Boundary

Deliver the four v2.0 anti-cheat gates (`GATE-01`–`GATE-04`), consolidate our deterministic dispatch module into `src/dispatch/` (`gsd-core/bin/lib/dispatch/`), record OpenCode `sessionId` per round in `DISPATCH-STATE.json`, and close the 3 Phase 4 Muse `WARNING`s (`W1` real `ubuntu-latest` CI run, `W2` `code-review-fix.md` fail-closed config read, `W3` `hasExplicitPassMarker` contract alignment). `LANE-04` (Hermes), `LANE-05` (external `execute`/`verify`), and `WIN-01`/`B1-residual` (Windows 64-chunk `test:unit` runner) remain deferred to **v2.1**.

</domain>

<decisions>
## Implementation Decisions

### 0. Self-Contained Module Consolidation (User Option A)
- Consolidate our deterministic dispatch module files (`contract`, `loop`, `verify`, `lane`, plus new Phase 5 `calibration`, `logbook`, `integration-lane`, and `index.cts`) into **`src/dispatch/`** (compiling to **`gsd-core/bin/lib/dispatch/`**).
- Keep pre-existing shared upstream `src/dispatch-isolation.cts` in `src/` to avoid unnecessary upstream churn, and keep external seams minimal (`gsd-tools.cjs` thin router, `cli-surface.cts`, the 3 opt-in workflow gates, `audit-milestone.md`, and `docs/`).

### 1. Stryker Mutation Testing (`GATE-01` + Muse Plug 1 + Advice W1/W3/W4)
- Use `@stryker-mutator/core` with `@stryker-mutator/tap-runner` (`coverageAnalysis: 'perTest'`) mutating compiled **`gsd-core/bin/lib/dispatch/{contract,loop,verify,lane}.cjs`** against **`tests/dispatch-{contract,loop,verify,lane,cli}.test.cjs`**, with `thresholds.break: 80` (`>= 80%`) exposed via **`npm run test:mutation:dispatch`** (`stryker.dispatch.config.mjs`) as a Phase 5 completion gate (aligned with repo ADR-457 `stryker.config.mjs` and `scripts/mutation-matrix.cjs`).
- **Windows Spike First (Task 0)**: Phase 5 planning MUST include an upfront spike task BEFORE module refactoring verifying `stryker.dispatch.config.mjs` (`ignorePatterns`) runs cleanly on Windows, with an explicit failure/fallback branch.
- **Honest Scope Reporting**: Mutation reports in `SUMMARY.md`/`VERIFICATION.md` MUST explicitly state the exact scope (4 dispatch `.cjs` modules against the 5 dispatch test files; new `calibration`/`logbook`/`integration-lane` modules noted separately).

### 2. Model Calibration Harness (`GATE-02` + Muse Plug 2 + Mandatory Enforcement)
- Build a **20-sample** fixed calibration suite (covering `CR`/`BL`/`WR`/`IN` severities, prefix-vs-severity drift, and `PASSED`/negation/fenced cases) calibrated against baseline **`nararouter/gpt-6-luna-free`** (live probe feeds samples to OpenCode and compares parsed outputs against expected severities/drift/pass).
- **Hard Gate**: **`0%` parse failures (`parse_error`), `0` `BLOCKER`/`CRITICAL` severity deviations, and at most `1` `WARNING`-level boundary deviation** (never diluting a BLOCKER misread with a percentage).
- **Mandatory Runtime Enforcement**: Calibration result MUST be persisted to **`.planning/DISPATCH-CALIBRATION.json`** (`{ model, calibratedAt, ttlMs: 604800000, passed, parseErrors, criticalDeviations, warningDeviations }`). `runDispatchLoopController` MUST verify that `cfg.model` matches a non-expired `passed: true` calibration record (fail-closed if missing, mismatched, or expired) and `dispatch-loop calibrate` refuses invalid model switches.

### 3. Logbook Permission Separation & `--force` Audit (`GATE-03` + Muse Plug 3 + Session Evidence)
- Persist an append-only per-phase **`DISPATCH-LOGBOOK.jsonl`** inside `.planning/phases/<phase>/` (controller-only writes; `--force` MUST append an audit entry).
- Exclude `DISPATCH-LOGBOOK*` from worker `allowedPaths`, register it in `extraProtectedPaths`, and trigger `ESCALATED` + rollback in `auditWriteRoleRound` if any worker touches it.
- **Half-Line Corruption Guard**: Before appending, the controller MUST validate that `DISPATCH-LOGBOOK.jsonl` ends with `\n` and its last line parses as valid JSON (fail-closed on torn/corrupt lines).
- **Cross-Phase Milestone Audit**: Wire `aggregateForceLogbookEntries` into **`gsd-core/workflows/audit-milestone.md`** so Milestone Audit / Gate 3 aggregates `--force` entries across all phase `DISPATCH-LOGBOOK.jsonl` files.
- **OpenCode Session Evidence**: `DISPATCH-STATE.json` MUST record `opencodeSessions: [{ round, role, sessionId, timestamp }]` per OpenCode invocation.

### 4. Read-Only Dispatch Integration Lane (`GATE-04` + Muse Plug 4) & Phase 4 `W1`–`W3`
- Persist `.planning/INTEGRATION-CONTRACT.json` (`id`, `from`, `to`, `contract`, `evidence`) prior to dispatch, then execute `gsd-integration-checker.md` via read-only `dispatch` lane to produce verified `file:line` evidence in `INTEGRATION-CHECK.md`.
- **1:1 Requirements Mapping & Evidence Verification**: Contract generation MUST deterministically enumerate all active/milestone requirements from `REQUIREMENTS.md` (plus CLI/workflow wiring) and fail if any requirement is unmapped before dispatch; `runIntegrationCheckLane` MUST verify every cited `file:line` exists on disk and `1 <= line <= fileLineCount` (content relevance is spot-checked by Muse).
- **Phase 4 `VERIFY-phase4-fix.md` WARNING Closure**:
  - `W1` (User Option A): Trigger `gh workflow run test.yml --ref my-feature` on `ubuntu-latest` (spending limit = 0), record real run URL/conclusion/duration in `05-VERIFICATION.md` & `STATE.md`, and fix any CI failure rather than bypassing text.
  - `W2`: In `gsd-core/workflows/code-review-fix.md`, replace `workflow.code_review ... 2>/dev/null || echo "true"` with fail-closed config reading.
  - `W3`: Align `hasExplicitPassMarker` synonym list (`VERIFICATION PASSED`, `PASSED`, `NO ISSUES`, `NO ISSUES FOUND`, `0 ISSUES`, `CLEAN`, `LGTM`, plus unfenced/unquoted `status: passed|clean` and heading-adjacent/contradiction-guard scope) across `05-CONTEXT.md`, `docs/CLI-TOOLS.md`, and `src/dispatch/contract.cts`.

</decisions>

<deferred>
## Deferred Ideas

- `LANE-04` (Hermes), `LANE-05` (external `execute`/`verify`), and `WIN-01`/`B1-residual` (Windows 64-chunk `test:unit` runner) — Milestone **v2.1**.

</deferred>

---
*Phase: 05-anti-cheat-gates-logbook-isolation-dispatch-integration-lane*
*Context gathered: 2026-12-29*