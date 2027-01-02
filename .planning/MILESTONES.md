# Milestones

## v1.0 GSD Core Deterministic Dispatch Module (Shipped: 2026-12-29)

**Phases completed:** 3 phases, 5 plans, 0 tasks

**Key accomplishments:**
- Implemented `src/dispatch-contract.cts` and `tests/dispatch-contract.test.cjs` delivering canonical severity normalization, strict `dispatch_failed` mapping, `review-history.cts` reuse with `recurrence`, and plan/code evidence verification.
- Implemented `src/dispatch-loop.cts` and Phase 1 carry-over refinements in `src/dispatch-contract.cts`, verified by `tests/dispatch-loop.test.cjs` and `tests/dispatch-contract.test.cjs`.
- Implemented `src/dispatch-verify.cts` and `tests/dispatch-verify.test.cjs` delivering deterministic command verification, `.planning/` snapshot restoration, and fail-closed git diff-cap auditing.
- Implemented `src/dispatch-lane.cts` reusing `review-lane-invocation.cts` and `review-lane-runner.cts`, cross-platform async `spawn` with idle-output watchdog (`90000` ms) and Windows process-tree kill, `dispatch-isolation` fail-closed enforcement, and Phase 2 residual hardening.
- Registered `dispatch-loop` across `gsd-tools.cjs`, `cli-surface.cts`, `config-schema.manifest.json`, and documentation; wired opt-in `workflow.dispatch_loop.enabled` gates into `plan-phase.md`, `code-review.md`, and `code-review-fix.md`; verified both loops end-to-end via CLI.

---
