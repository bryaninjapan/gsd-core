# Phase 6: CI Baseline, Windows Runner Triage & Anti-Cheat Residuals — Context

**Gathered:** 2026-12-30
**Status:** Ready for planning (`/gsd-plan-phase 6`)

<domain>
## Phase Boundary

Phase 6 establishes the `ubuntu-latest` CI full-suite baseline (`CI-01`), triages the Windows 64-chunk test runner hang (`WIN-01` with a strict 2-round stop-loss), and closes all remaining anti-cheat and contract-validation residuals (`IN-01`, `IN-03`, `GATE-04-contract-json-hardening`) before Phase 7's Stryker mutation hardening.

</domain>

<decisions>
## Implementation Decisions

### CI-01 (`W1-CI-full-unit-residual`)
- **Hard acceptance gate**: Enable GitHub Actions `test.yml` on `bryaninjapan/gsd-core` fork (`$0` spending budget confirmed) and run `ubuntu-latest` full `npm run test:unit` + `npm run lint:ci:checks` to green as the first Phase 6 priority.
- Phase 6 cannot close without `ubuntu-latest` full `test:unit` + `lint:ci:checks` passing.

### WIN-01 (`B1-residual`: `scripts/run-tests.cjs` 64-chunk Windows sandbox hang)
- **2-round stop-loss**: Investigate and attempt fix in at most 2 rounds.
- If root cause cannot be resolved within 2 rounds, document findings as a standalone tracked item and proceed with Phase 6 closure (do not delay Phase 6 or `CI-01`).

### SEC-01 (`05-REVIEW` `IN-01`: Calibration check in `executeDispatchRole`)
- Direct `executeDispatchRole` callers (not just CLI/controller) must enforce calibration check and fail closed when model drift exceeds threshold.

### SEC-02 (`05-REVIEW` `IN-03`: Symlink containment in `verifyFileLineCitations`)
- `verifyFileLineCitations` in `src/dispatch/integration-lane.cts` must use `fs.realpathSync` containment checks against the repo root to reject symlink escapes.

### SEC-03 (`GATE-04-contract-json-hardening`, `VERIFY-v2-milestone-v2.0-fix.md` W1)
- `runIntegrationCheckLane` must fail closed on malformed or empty `.planning/INTEGRATION-CONTRACT.json` (instead of silently swallowing `JSON.parse` errors).
- `buildIntegrationContract` must reject extra unmapped entries, backed by adversarial regression tests.

</decisions>

<specifics>
## Specific Ideas & References

- Prior Muse advice: `.planning/muse/VERIFY-v2-milestone-v2.0-fix.md` (W1), `05-REVIEW.md` (`IN-01`, `IN-03`).
- `src/dispatch/lane.cts`, `src/dispatch/calibration.cts`, `src/dispatch/integration-lane.cts`, `scripts/run-tests.cjs`, `.github/workflows/test.yml`.

</specifics>

<deferred>
## Deferred Ideas

- `contract` 83–85% and `lane` 80% Stryker mutation hardening → Phase 7 (deliberately ordered after Phase 6 code changes so mutation scores are measured on final code).
- `LANE-04` (Hermes) & `LANE-05` (read-only `verify`) → Phase 8.
- External `execute` role → Explicitly excluded from v2.1.

</deferred>

---
*Phase: 06-ci-hardening-and-anticheat-residuals*
*Context gathered: 2026-12-30*
