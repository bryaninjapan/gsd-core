# Roadmap: GSD Core — Deterministic Dispatch Module

## Milestones

- ✅ **v1.0: Deterministic Dispatch Module** — Phases 1–3 (shipped 2026-12-29; archived in [v1.0-ROADMAP.md](./milestones/v1.0-ROADMAP.md))
- ✅ **v2.0: Hardening, Anti-Cheat Gates & Logbook Isolation** — Phases 4–5 (shipped 2026-12-30; `GATE-01` Partial: `contract` 80.06%, `loop` 84.17%, `verify` 81.38% >= 80%, `lane` 65.78% ratchet `break: 65` -> v2.1; archived in [v2.0-ROADMAP.md](./milestones/v2.0-ROADMAP.md))
- 🚧 **v2.1: CI Baseline, Anti-Cheat Closure, Mutation 80% & Read-Only Lanes** — Phases 6–8 (active)

## Phases (v2.1)

### Phase 6: CI Baseline, Windows Runner Triage & Anti-Cheat Residuals
**Goal:** Enable fork Actions `test.yml` and pass `ubuntu-latest` full `test:unit` + `lint:ci:checks` as the first hard acceptance item, triage `WIN-01` (`scripts/run-tests.cjs` 64-chunk hang, 2-round stop-loss), and close anti-cheat residuals (`IN-01`, `IN-03`, `GATE-04-contract-json-hardening`).
**Depends on:** Milestone v2.0 complete
**Requirements:** `CI-01`, `WIN-01`, `SEC-01`, `SEC-02`, `SEC-03`
**Success Criteria:**
  1. `ubuntu-latest` CI `npm run test:unit` and `npm run lint:ci:checks` pass on the fork's `my-feature` branch (`CI-01`).
  2. `WIN-01` either passes `npm run test:unit` on Windows or hits the 2-round stop-loss and is documented without blocking Phase 6 closure.
  3. Direct `executeDispatchRole` calls enforce calibration checks (`IN-01`), `verifyFileLineCitations` enforces `fs.realpathSync` containment (`IN-03`), and `integration-lane.cts` fails closed on malformed/empty `INTEGRATION-CONTRACT.json` and extra unmapped entries (`GATE-04`).

### Phase 7: Mutation Gate Hardening (`contract` 83–85%, `lane` 80%) & Skill Packaging
**Goal:** Harden `contract.cjs` to `83–85%`, raise `lane.cjs` (with moderate pure-logic extraction and Muse-reviewed per-line `win32`-only exclusions) from `65.78%` to `80%` (`break: 80`), and package `stryker-mutation-hardening` Skill.
**Depends on:** Phase 6 (all non-Stryker code changes in `src/dispatch/*.cts` closed first)
**Requirements:** `MUT-01`, `MUT-02`, `MUT-03`
**Success Criteria:**
  1. `contract` Stryker score reaches `83–85%` on Mac mini M4 (`exit=0`).
  2. Extracted pure-logic module(s) and `lane` each reach `>= 80%` on Mac mini M4 (`break: 80`, `exit=0`), with only per-line Mac-unreachable `win32` exclusions approved at the Muse gate (no blanket string-literal exclusions).
  3. `stryker-mutation-hardening` Skill is authored and verified.

### Phase 8: Hermes Runtime Lane & Read-Only Verify Dispatch
**Goal:** Implement `LANE-04` (Hermes runtime lane descriptor with real Hermes integration verification, or `smoke_passed_e2e_pending` if unavailable) and `LANE-05` (external read-only `verify` dispatch role; external `execute` explicitly excluded).
**Depends on:** Phase 7
**Requirements:** `LANE-04`, `LANE-05`
**Success Criteria:**
  1. Hermes runtime lane descriptor passes unit/contract tests and real Hermes E2E check (or is explicitly marked `smoke_passed_e2e_pending` if real Hermes is unavailable).
  2. External read-only `verify` role works end-to-end in `dispatch-loop` with read-only/protected-path enforcement and `VERDICT` verification; external `execute` remains disabled/excluded.

## Progress

| Phase | Milestone | Plans Complete | Status | Completed |
|-------|-----------|----------------|--------|-----------|
| 1. Contract Layer & History Reuse | v1.0 | 1/1 | Complete | 2026-12-28 |
| 2. Deterministic Dispatch Loop & Verify Runner | v1.0 | 2/2 | Complete | 2026-12-28 |
| 3. OpenCode Lane Extension, Workflow Opt-in & CI Alignment | v1.0 | 2/2 | Complete | 2026-12-28 |
| 4. v1.0 Tech Debt Closure & Workflow Wiring | v2.0 | 2/2 | Complete | 2026-12-29 |
| 5. Anti-Cheat Gates, Logbook Isolation & Dispatch Integration Lane | v2.0 | 3/3 | Complete (GATE-01 Partial) | 2026-12-30 |
| 6. CI Baseline, Windows Runner Triage & Anti-Cheat Residuals | v2.1 | 2/2 | Complete | 2027-01-01 |
| 7. Mutation Gate Hardening & Skill Packaging | v2.1 | 2/2 | Complete | 2027-01-02 |
| 8. Hermes Runtime Lane & Read-Only Verify Dispatch | v2.1 | 0/2 | Planned (awaiting Muse Planning Gate) | — |
