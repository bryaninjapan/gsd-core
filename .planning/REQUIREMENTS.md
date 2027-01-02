# Requirements: GSD Core — Milestone v2.1 (CI Baseline, Anti-Cheat Closure, Mutation 80% & Read-Only Lanes)

**Defined:** 2026-12-30
**Source:** v2.0 Archival Residuals + User Milestone Discussion (2026-12-30)
**Core Value:** Establish an `ubuntu-latest` CI full-suite baseline, close remaining anti-cheat and mutation-gate residuals (`contract` buffer 83–85%, `lane` 80%), and expand read-only dispatch capabilities (`LANE-04` Hermes + `LANE-05` read-only `verify`).

## v2.1 Requirements

### Phase 6: CI Baseline, Windows Runner Triage & Anti-Cheat Residuals

- [x] **CI-01 (`W1-CI-full-unit-residual`)**: Enable GitHub Actions `test.yml` on `bryaninjapan/gsd-core` fork (`$0` budget confirmed) and run `ubuntu-latest` full `npm run test:unit` + `npm run lint:ci:checks` to green as the **first hard acceptance item** in v2.1.
  - `Verify`: `gh run watch` / `gh run view` showing `ubuntu-latest` `test:unit` and `lint:ci:checks` PASS on current commit.
- [x] **WIN-01 (`B1-residual`)**: Root-cause and fix `scripts/run-tests.cjs` 64-chunk runner hanging at chunk 1/64 in Windows sandbox. **Stop-loss rule**: strictly capped at 2 investigation/fix rounds; if root cause is not resolved within 2 rounds, record findings as a standalone tracked item and do not block Phase 6 closure or `CI-01` acceptance.
  - `Verify`: `npm run test:unit` passes natively on Windows (or documented 2-round stop-loss artifact if sandbox-blocked).
- [x] **SEC-01 (`05-REVIEW` `IN-01`)**: Enforce calibration check inside direct `executeDispatchRole` calls (not only via CLI/controller entrypoints), failing closed when model drift exceeds threshold.
  - `Verify`: `node --test tests/dispatch-lane.test.cjs tests/dispatch-calibration.test.cjs`
- [x] **SEC-02 (`05-REVIEW` `IN-03`)**: Add `fs.realpathSync` containment check in `verifyFileLineCitations` (`src/dispatch/integration-lane.cts`) to reject symlink escapes outside the repository root.
  - `Verify`: `node --test tests/dispatch-integration-lane.test.cjs`
- [x] **SEC-03 (`GATE-04-contract-json-hardening`, `VERIFY-v2-milestone-v2.0-fix.md` W1)**: Make `runIntegrationCheckLane` fail closed on malformed or empty `.planning/INTEGRATION-CONTRACT.json` (instead of ignoring `JSON.parse` errors), and reject extra unmapped entries in `buildIntegrationContract` with adversarial regression tests.
  - `Verify`: `node --test tests/dispatch-integration-lane.test.cjs`

### Phase 7: Mutation Gate Hardening (`contract` 83–85%, `lane` 80%) & Skill Packaging

- [x] **MUT-01 (`GATE-01-contract-buffer`)**: Harden `src/dispatch/contract.cts` test coverage to raise Stryker mutation score from `80.06%` (`b53cbd28d`) to **83–85%** (leaving safety buffer above `break: 80`).
  - `Verify`: `DISPATCH_MODULE=contract npm run test:mutation:dispatch` on Mac mini M4 (`>= 83%`, `exit=0`).
- [~] **MUT-02 (`GATE-01-lane-residual`)**: Raise `lane` mutation score from `65.78%` (`9a267684d`) to **80%** (`break: 80`) using moderate pure-logic extraction: extracted pure-logic module(s) must each clear `break: 80`, `lane` ratchet rises alongside extraction until all modules pass `80%`. Only Mac-unreachable `win32` platform branches may be excluded via an explicit per-line list reviewed at the Muse gate; blanket exclusion of string literals/prompts is **prohibited**. *(Phase 7 status: `lane-pure` **83.53%** PASS; `lane` **70.18%** stop-loss triggered at +1.18pp < 5pp, 405 mutants carried to `v2.2`)*
  - `Verify`: `DISPATCH_MODULE=lane npm run test:mutation:dispatch` (plus any extracted module) on Mac mini M4 (`>= 80%`, `exit=0`), `stryker.dispatch.config.mjs` `break: 80`.
- [x] **MUT-03 (`Skill: stryker-mutation-hardening`)**: Package the `stryker-mutation-hardening` Skill capturing the Mac/Windows split workflow, incremental cache discipline, OOM/timeout guard patterns (`for...of` over index arithmetic, bounded child processes), and targeted mutant-killing methodology once `lane` reaches `80%` and CI is green.
  - `Verify`: Skill `SKILL.md` validated and documented.

### Phase 8: Hermes Runtime Lane & Read-Only Verify Dispatch

- [ ] **LANE-04 (Hermes Runtime Lane Descriptor)**: Implement Hermes runtime lane descriptor in `src/review-lane-descriptor.cts` (and supporting dispatch wiring) with **real Hermes end-to-end integration verification**. If real Hermes environment integration cannot be executed, status MUST be recorded as `smoke_passed_e2e_pending` (never marked Complete).
  - `Verify`: `node --test tests/review-lane-descriptor.test.cjs tests/dispatch-lane.test.cjs` + real Hermes E2E session evidence (or `smoke_passed_e2e_pending`).
- [ ] **LANE-05 (External Read-Only `verify` Role)**: Add external **read-only `verify`** dispatch role in `dispatch-loop` (enforcing read-only allowlist, protected-path guards, and explicit `VERDICT: PASS/FAIL` + citation verification). **Explicitly excluded from v2.1**: external `execute` role remains out of scope until read-only `verify` is proven in practice.
  - `Verify`: `node --test tests/dispatch-loop.test.cjs tests/dispatch-lane.test.cjs tests/dispatch-verify.test.cjs` + E2E read-only `verify` test.

## Out of Scope (Explicitly Excluded from v2.1)

- **External `execute` dispatch role** (originally part of `LANE-05`): Explicitly excluded from v2.1 per user decision (2026-12-30); deferred until `LANE-05` read-only `verify` is proven end-to-end.
- **Blanket exclusion of `StringLiteral` / prompt mutants in Stryker**: Prohibited per user decision (2026-12-30).

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| CI-01 | Phase 6 | Complete |
| WIN-01 | Phase 6 | Complete (2-round stop-loss; standalone follow-up logged in STATE.md) |
| SEC-01 | Phase 6 | Complete |
| SEC-02 | Phase 6 | Complete |
| SEC-03 | Phase 6 | Complete |
| MUT-01 | Phase 7 | Complete (`83.20%`) |
| MUT-02 | Phase 7 | Partial (`lane-pure` `83.53%` Complete; `lane` `70.18%` stop-loss -> `v2.2`) |
| MUT-03 | Phase 7 | Complete (`skills/stryker-mutation-hardening/SKILL.md` + `#5504` + CI `53203781343`) |
| LANE-04 | Phase 8 | Pending |
| LANE-05 | Phase 8 | Pending (read-only `verify` only) |

**Coverage:**
- v2.1 requirements: 10 total (`CI-01`, `WIN-01`, `SEC-01..03`, `MUT-01..03`, `LANE-04..05`)
- Mapped to phases: 10
- Unmapped: 0 ✓

---
*Requirements defined: 2026-12-30 for Milestone v2.1*
