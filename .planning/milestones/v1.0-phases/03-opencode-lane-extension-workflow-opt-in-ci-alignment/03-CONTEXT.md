# Phase 3: OpenCode Lane Extension, Workflow Opt-in & CI Alignment - Context

**Gathered:** 2026-12-28
**Status:** Ready for planning
**Source:** User decisions + [REVIEW-phase3-plan.md](file:///C:/Users/user/Documents/gsd-core/.planning/muse/REVIEW-phase3-plan.md)

<domain>
## Phase Boundary

Connect the Phase 1–2 deterministic dispatch state machine (`dispatch-contract`, `dispatch-loop`, `dispatch-verify`) to OpenCode external models via `review-lane-runner.cts`, complete all `gsd-core` CLI/schema/manifest registrations, wire opt-in hooks into `plan-phase`, `code-review`, and `code-review-fix` workflows, pass CI (`npm run build`, Windows-supported `npm run lint:ci:checks`, and targeted dispatch + core regression suites per Arbitration §2), and verify both loops end-to-end.

</domain>

<decisions>
## Implementation Decisions

### 1. Read-Only Enforcement & Write-Role Guarding (P3-B1, LANE-01, LANE-03)
- **Read-only spike first**: Plan Task 1 must probe the installed `opencode` binary to verify whether `--agent plan` (or equivalent read-only flag) actually blocks file writes, shell execution, and git mutations.
- **Defense in depth**: Regardless of spike outcome, read-only roles (`check`, `code-review`) ALSO run `prepareWriteRoleGuard` (clean-tree pre-check) + post-round `auditWriteRoleRound`; any unauthorized file modification triggers revert to `git_before` and fails closed as `dispatch_failed` / `ESCALATED`.
- **No `DispatchLaneAdapter` abstraction (P3-W5)**: Reuse `review-lane-runner.cts` (`resolveLanePlan` + `applyPromptOverride` + `runLane`) directly as specified in `LANE-01`. Multi-runtime descriptors already live in `capability-registry` / `review-lane-descriptor`; Hermes remains deferred to v2 (`LANE-04`).
- **Role-scoped write caps**:
  - `code-fixer`: `allowedPaths` derived from open finding `evidenceFile` paths (plus direct internal call-sites when explicitly resolved); `max_fixer_files` (default `5`) per-round diff cap.
  - `revise`: `allowedPaths` restricted strictly to the current phase's `*-PLAN.md` files (not sharing the 5-file code cap).

### 2. Async Spawn, Watchdogs & Retry Budget (P3-B3, P3-W1, LANE-02)
- **Dual timeouts**:
  - Idle-output watchdog: `workflow.dispatch_loop.idle_timeout_ms` (default `90000` ms), polling stdout/log byte growth every `2000` ms.
  - Per-dispatch total timeout: bounded by `review.timeouts.opencode` (or default `300000` ms).
  - On Windows, timeout/idle-kill must terminate the entire child process tree (`taskkill /T /F /PID <pid>` with fallback to `child.kill('SIGKILL')`).
- **Retry budget semantics**: `max_total_retries` (default `2`) means **up to 2 retries** (1 initial attempt + 2 retries = 3 total attempts per round), shared across lane failures (idle-kill, timeout, empty/stubbed output) and loop `FAILED` retries. `retryCount` resets when advancing to the next round.
- **Pre-retry clean baseline**: If a write role (`revise`, `code-fixer`) is killed mid-flight by idle/total timeout, the controller MUST run `auditWriteRoleRound` / restore to `git_before` before starting the retry attempt.

### 3. Fail-Closed Residual & Producer Policies (P3-B2, P3-W2..W4, P3-W6)
- **Empty `verify_commands` (P3-B2)**: When `workflow.dispatch_loop.enabled: true` and `verify_commands` is `[]`, **fail-closed** (refuse to run / error out) UNLESS `workflow.dispatch_loop.allow_empty_verify: true` is explicitly configured in `.planning/config.json` (recording `verify_skipped: true` in `DISPATCH-STATE.json`).
- **`unchecked` findings policy (P3-W4)**: Findings with `evidenceStatus === 'unchecked'` are downgraded 1 level (`critical → warning`, `warning → info`, `downgraded: true`). Under `zero_warning: true`, `preDowngradeSeverity` still blocks `CONVERGED` and counts toward stall; under `zero_warning: false`, an `unchecked` `critical` becomes `warning` (address-or-explain, not silently dropped).
- **Public API signature check (P3-W4)**: Post-round diff audit flags unrequested `export` signature modifications in `.cts`/`.ts` files when not authorized by an open `critical` finding targeting that file.
- **Phase 2 residual hardening (folded into Phase 3 Plan 1)**:
  - `dispatch-contract.cts`: `deduplicateCrossFormatFindings` uses severity-max when merging duplicate IDs (`critical > warning > info`).
  - `dispatch-loop.cts`: `loadDispatchState` validates `failedStep` whitelist (`'CHECKING' | 'REVISING' | null`); atomic state persistence with lock/temp-rename (`retryRenameSync`).
  - `dispatch-verify.cts`: `git diff --name-only -z` for quoted/non-ASCII path safety; half-revert protection (always restore protected snapshots even if `git reset`/`clean` errors); real assertion test for baseline dirty file disappearance.

### 4. CLI Registration, Workflow Wiring & E2E Acceptance (P3-B4, WIRE-01, WIRE-02)
- **CLI & Schema (`WIRE-01`)**:
  - Register `dispatch-loop` in `gsd-core/bin/gsd-tools.cjs` (`routeDispatchLoop`, `HOST_COMMAND_ROUTERS`, `MAYBE_ASYNC_HOST_COMMANDS`, `TOP_LEVEL_USAGE`), `src/cli-surface.cts`, `docs/CLI-SURFACE-MANIFEST.json`, `gsd-core/bin/shared/config-schema.manifest.json` (`workflow.dispatch_loop.*`), and `gsd-core/references/planning-config.md` (or equivalent docs).
- **Workflow opt-in (`WIRE-02`)**: Wire `workflow.dispatch_loop.enabled` into `gsd-core/workflows/plan-phase.md`, `code-review.md`, and `code-review-fix.md`. When `false` (default), existing `gsd-core` behavior is untouched.
- **E2E Acceptance (P3-B4 / Amended by Arbitration 2026-12-28)**:
  - Verify **both** `plan-check ↔ revise` and `code-review ↔ code-fixer` loops end-to-end in ≤3 rounds inside a real linked `git worktree` of `gsd-core` Phase 3 with traceable `DISPATCH-STATE.json` and review outputs saved in `.planning/`.
  - **Test Contract Amendment (Arbitration §2)**: Because `npm run test:unit` (64-chunk runner `scripts/run-tests.cjs`) hangs at chunk 1/64 in the Windows sandbox, Phase 3 acceptance uses targeted regression suites (`25/25` `tests/dispatch-*.test.cjs`, `530/533` across `tests/cli-surface.test.cjs` + `tests/review-lane-invocation.test.cjs` + `tests/review-lane-runner.test.cjs` + `tests/config-loader.test.cjs` with `3` pre-existing platform skips, plus `8/8` direct run of `tests/4213-progress-helpers.property.test.cjs`) and records the full runner's Windows sandbox hang explicitly.
  - **Backlog Policy (Arbitration §3)**: Even when `zero_warning: true`, Round 2+ out-of-scope findings (including `critical` and `warning`) route to `backlogFindings` in `DISPATCH-STATE.json` and do NOT block `CONVERGED`.
  - **Completion Gate Scope (Arbitration §1)**: Phase 3 Completion Gate enforces `zero_warning: false` (all `BLOCKER`s resolved; deferred `WARNING` items logged into next-phase must-haves in `STATE.md`).

</decisions>

<specifics>
## Specific Ideas

- Register `workflow.dispatch_loop.allow_empty_verify` (`boolean`, default `false`) and `workflow.dispatch_loop.idle_timeout_ms` (`number`, default `90000`) alongside the frozen v1 keys in `config-schema.manifest.json`.
- Ensure `01-SUMMARY.md` / `02-SUMMARY.md` / `02-VERIFICATION.md` truth alignment is maintained when Phase 3 completes all wiring.

</specifics>

<deferred>
## Deferred Ideas

- Hermes runtime lane descriptor (`LANE-04` — v2)
- `execute` and `verify` external dispatch roles (`LANE-05` — v2)

</deferred>

---

*Phase: 03-opencode-lane-extension-workflow-opt-in-ci-alignment*
*Context gathered: 2026-12-28*
