# GSD Core — Deterministic Dispatch Module

## What This Is

An opt-in, cross-host deterministic external-agent dispatch and convergence-loop module built directly inside `gsd-core` (`src/*.cts` compiled to `gsd-core/bin/lib/*.cjs`). It enables orchestrators (Antigravity, Claude Code, Codex, etc.) to delegate `plan-check ↔ revise` and `code-review ↔ code-fixer` tasks to external OpenCode models (e.g., DeepSeek, Kimi) with code-enforced stop-loss, monotonic convergence, and configurable zero-tolerance quality gates.

## Core Value

External-model `plan-check ↔ revise` and `code-review ↔ code-fixer` loops converge cleanly in ≤3 rounds (`CONVERGED`) or escalate deterministically (`ESCALATED` on stall, cap, or conflict) with zero manual loop-driving and zero unaddressed `BLOCKER`/`WARNING` (`critical`/`warning`) findings when `zero_warning` is enabled.

## Requirements

### Validated

- ✓ Multi-lane CLI/HTTP runner (`src/review-lane-descriptor.cts`, `src/review-lane-runner.cts`) — existing
- ✓ Cross-round finding IDs, open-findings ledger, and citation verification (`src/review-history.cts`, `src/review-lane-runner.cts`) — existing
- ✓ Dispatch isolation vocabulary (`src/dispatch-isolation.cts`) and sentinel contract (`gsd_run query dispatch-isolation`) — existing
- ✓ Reviewer instance routing (`review.reviewer_instances`) — existing
- ✓ **v1.0 Deterministic Dispatch Module** (`CONT-01..03`, `LOOP-01..06`, `LANE-01..03`, `WIRE-01..02`) — `src/dispatch/{contract,loop,verify,lane}.cts`, `gsd-tools.cjs` `dispatch-loop`, workflow opt-in gates, linked-worktree E2E (`nararouter/gpt-6-luna-free`)
- ✓ **v2.0 Hardening, Anti-Cheat Gates & Logbook Isolation** (`DEBT-01..05` Complete; `GATE-02..04` Complete; `GATE-01` Partial per user arbitration: `contract` 80.06%, `loop` 84.17%, `verify` 81.38% >= 80%, `lane` 65.78% ratchet `break: 65`) — `src/dispatch/{calibration,logbook,integration-lane}.cts`, `stryker.dispatch.config.mjs`, unified `VERDICT` prompt/parser hardening, external `integration-check` PASS (`61` citations, `VERIFY-v3-milestone-v2.0-fix.md` PASS)

### Active Requirements (v2.1)

- [ ] **CI Full Unit & `WIN-01` (`CI-01`, `WIN-01`)**: Enable fork Actions `test.yml` (`$0` budget confirmed) to run `ubuntu-latest` full `test:unit` + `lint:ci:checks` as Phase 6 first hard item; triage `scripts/run-tests.cjs` 64-chunk hang on Windows sandbox (2-round stop-loss)
- [ ] **Anti-Cheat Residual Hardening (`SEC-01..03`)**: Calibration check inside direct `executeDispatchRole` (`IN-01`), `fs.realpathSync` containment in `verifyFileLineCitations` (`IN-03`), fail-closed malformed/empty `INTEGRATION-CONTRACT.json` + extra-entry rejection in `integration-lane.cts` (`GATE-04` W1)
- [ ] **Mutation Hardening (`MUT-01..03`)**: Harden `contract.cjs` from `80.06%` to `83–85%`; raise `lane.cjs` from `65.78%` to `80%` via moderate pure-logic extraction (`break: 80` per extracted module, progressive `lane` ratchet, per-line Mac-unreachable `win32`-only exclusions approved by Muse, no blanket `StringLiteral` exclusions); package `stryker-mutation-hardening` Skill
- [ ] **Read-Only Lanes (`LANE-04`, `LANE-05`)**: Hermes runtime lane descriptor (`review-lane-descriptor.cts`) with real Hermes E2E check (else `smoke_passed_e2e_pending`), and external **read-only `verify`** dispatch role in `dispatch-loop`

### Out of Scope

- **Rebuilding `gsd-test` (YAML DAG test orchestration engine)** — belongs in a separate test runner, not the dispatch module
- **Cross-project central Git audit repo push** — unnecessary operational complexity
- **Custom `prompts/*.md` semantic layer** — `gsd-core/agents/*.md` and `references/*.md` are the single source of truth
- **External `execute` dispatch role** — explicitly excluded from **v2.1** (v2.1 `LANE-05` covers read-only `verify` only; `execute` deferred until read-only `verify` is proven)
- **Blanket exclusion of `StringLiteral` / prompt mutants in Stryker** — prohibited; only per-line Mac-unreachable `win32` branches may be excluded with Muse gate review
- **Bidirectional subagent dispatch (A → B → A)** — strict single-root orchestration tree only

## Context

- Existing `gsd-addon` suffered from semantic/schema drift (`prompts/check.md` using `finding/affected_field/suggested_fix`), macOS/Linux Bash lock-in, and lack of programmatic loop stop-loss.
- `gsd-core` v1.26.0 already provides `review-lane-runner.cts` (with `spawnSync`/`fetch` and `opencode --format json` parsing) and `review-history.cts` (`computeOpenFindings`), but lacks a deterministic `dispatch-loop` state machine, `stubbed → dispatch_failed` mapping, `CONFLICT` parsing (`review-scope.cts` drops conflicts), write-role external dispatch, and async idle-output watchdog.
- `.planning/` is gitignored in `gsd-core`, allowing clean local GSD development (manual feature branch `my-feature`; `config.json` uses `branching_strategy: "none"` so GSD does not auto-create nested phase branches) for a future upstream PR.

## Constraints

- **Host-Agnostic Core**: All dispatch logic lives in `src/*.cts` using standard Node.js (`child_process`, `fs`, `fetch`) — zero Antigravity/Claude-specific APIs and zero POSIX shell (`bash`/`jq`/`curl`/`timeout`) dependencies; must work natively on Windows PowerShell 5.1, macOS, and Linux.
- **Opt-In Compatibility**: New dispatch loop and `zero_warning` behaviors MUST be gated behind explicit config (`workflow.dispatch_loop`), leaving default `gsd-core` workflows and `WARNING` semantics unchanged for existing users and upstream PRs.
- **Strict Failure Semantics**: Timeout, idle-kill, or `ok: true + stubbed: true` empty output MUST resolve to `dispatch_failed` (with bounded retry), never misclassified as `0 issues` pass.
- **State Write Protection**: Dispatched external workers (`revise`, `code-fixer`) MUST NOT modify `.planning/PROJECT.md`, `ROADMAP.md`, or `STATE.md`; state persistence is owned exclusively by the `gsd-core` controller. Because `.planning/` is gitignored, protected `.planning/` files use a controller file-level hash/copy snapshot before dispatch and post-round restore + `ESCALATED` on modification. Code write roles require a clean git working tree before dispatch (refusing dirty trees), enforce `gsd_run query dispatch-isolation` (unknown/resolver failure → fail-closed abort; `isolation=none` → sequential execution), and run a post-round git diff audit that reverts to `git_before` (removing worker untracked files) and escalates (`ESCALATED`) if diff-cap limits are violated.
- **Scoped Context Budget**: External models receive targeted file lists, phase goals, and locked decisions — never full-repo dumps.
- **Fail-Closed & No Additive-Bypass Discipline**: Security boundaries, allowlists (`allowedPaths`), empty-command gates (`verify_commands`), and snapshot paths MUST fail closed by default (never silently skipped via optional parameters); any manifest/path restore logic must enforce `tryWithinRoot` + hash integrity with adversarial failure tests; un-wired library phases must be labeled `library-only; wiring pending` until Phase 3 E2E completes.

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Build inside `gsd-core` (`src/*.cts`) instead of `gsd-addon` | Reuse `review-lane-runner` & `review-history`, eliminate sync drift, enable upstream PR (2026-12-28 user-approved) | 🔒 Locked |
| Opt-in `zero_warning` gate (`BLOCKER=0 & WARNING=0` / `critical=0 & warning=0`) | Meets user's zero-warning requirement without breaking `gsd-core` default `WARNING` semantics (2026-12-28 user-approved) | 🔒 Locked |
| Reuse `review-history.cts` IDs + add `recurrence` tracking | Avoids reinventing hash IDs and stays 100% compatible with `gsd-core` ledger schemas (2026-12-28 user-approved) | 🔒 Locked |
| Round 2+ closed-scope verification (Code Review: Round 1 items + fixer git diff only) | Prevents goalpost shifting and infinite nitpick loops (2026-12-28 user-approved) | 🔒 Locked |
| OpenCode-only in v1 | Focus on proven cheap-model lane (DeepSeek/Kimi) first (2026-12-28 user-approved) | 🔒 Locked |
| 3-Phase delivery (Contract Layer → State Machine → OpenCode Lane + Workflow Opt-in + CI) | Verifies schema/failure/severity mapping before state machine and external CLI wiring (2026-12-28 user-approved) | 🔒 Locked (v1.0) |
| Primary OpenCode model: `nararouter/gpt-6-luna-free` | User-confirmed baseline model for dispatch & calibration harness (2026-12-29) | 🔒 Locked (v2.0) |
| Mutation testing hard threshold `>= 80%` on `src/dispatch-*.cts` | Prevents test theater without blocking per-round loops (2026-12-29) | 🔒 Locked (v2.0) |
| Defer `LANE-04`/`LANE-05` to v2.1; keep Windows targeted + CI `test:unit` | Prove anti-cheat gates first before expanding external execution (2026-12-29) | 🔒 Locked (v2.0) |
| v2.1 3-Phase order: P6 (`CI-01`, `WIN-01`, `IN-01/03`, `GATE-04`) → P7 (`contract` 83–85%, `lane` 80%, Skill) → P8 (`LANE-04` Hermes, `LANE-05` read-only `verify`) | Close CI & code changes before Stryker hardening, then add read-only lanes (2026-12-30) | 🔒 Locked (v2.1) |
| `lane` 80% via moderate pure-logic extraction + per-line Mac-unreachable `win32` exclusions only | Extracted module(s) enter `break: 80`; no blanket `StringLiteral`/prompt exclusions (2026-12-30) | 🔒 Locked (v2.1) |
| `WIN-01` 2-round stop-loss; `CI-01` (`ubuntu-latest`) hard gate | Prevent Windows sandbox investigation from blocking Phase 6 closure (2026-12-30) | 🔒 Locked (v2.1) |
| `LANE-04` real Hermes check (else `smoke_passed_e2e_pending`); `LANE-05` read-only `verify` only | External `execute` explicitly excluded from v2.1 until read-only `verify` is proven (2026-12-30) | 🔒 Locked (v2.1) |

## Pending / Configurable Decisions

| Decision | Options | Default / Current |
|----------|---------|-------------------|
| Max loop iterations (`workflow.dispatch_loop.max_rounds`) | `3` (matches `gsd-core` `revision-loop.md`) vs `2` (stricter cap) | `3` (2026-12-28 user-approved, configurable) |
| Escalation / arbitration presentation channel | Interactive options + `--auto` halt vs report-only | Interactive options in chat + immediate halt in `--auto` (2026-12-28 user-approved) |

---
*Last updated: 2026-12-30 upon initializing & discussing Milestone v2.1*
