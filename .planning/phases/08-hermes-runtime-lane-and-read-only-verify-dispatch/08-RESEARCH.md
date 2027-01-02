---
phase: 08-hermes-runtime-lane-and-read-only-verify-dispatch
researched: "2027-01-02T17:48:00+09:00"
---

# Phase 8 Research — Hermes CLI & Read-Only `verify` Dispatch Surfaces

## 1. Hermes CLI (`LANE-04`)

- **Binary on Mac mini M4**: `/Users/bryan/.local/bin/hermes` (`Hermes Agent v1.1.2 (2026.9.24) · stable · local d8778557d325`, Python `3.14.9`).
- **Non-interactive single-query CLI (`hermes chat`)**:
  - `hermes chat --query-file - --oneshot -Q --format text` (reads prompt from stdin without shell/argv length limits — avoids Windows 32,767-char ceiling; `-Q` suppresses banner/spinner; `--oneshot` answers and exits).
  - Model flag: `-m MODEL` (`modelConfigKey: 'review.models.hermes'`).
  - Reasoning flag: `--reasoning LEVEL` (`none|minimal|low|medium|high|xhigh|max|ultra`).
  - Toolset/safety flags: `-t TOOLSETS`, `--safe-mode`, `--ignore-user-config`.
  - Structured output option: `--format {text,stream-json}`.
- **Descriptor & Manifest Parity Surfaces (`src/review-lane-descriptor.cts`)**:
  - Currently `REVIEWER_LANES` has **11** entries (`tests/reviewer-lane-declarations.test.cjs:641` asserts `REVIEWER_LANES.length === 11`).
  - Adding `hermes` updates `REVIEWER_LANES` to **12** entries and requires syncing:
    - `src/review-lane-descriptor.cts` (`REVIEWER_LANES`)
    - `gsd-core/bin/shared/config-defaults.manifest.json` / `config-schema.manifest.json` / capability manifests (verified via `npm run lint:ci:checks` + `tests/reviewer-lane-declarations.test.cjs` + `tests/review-lane-runner.test.cjs` + `tests/review-lane-prompt-cap.test.cjs`)
    - `node scripts/gen-capability-registry.cjs --write` / `npm run lint:generated-sync` if descriptor-derived manifests track lanes.

## 2. Read-Only `verify` Dispatch (`LANE-05`)

- **Current Dispatch Surfaces**:
  - `src/dispatch/loop.cts`: `LoopMode = 'plan-check' | 'code-review'` (`strictReadDispatchLoopConfig`, `createInitialLoopState`, `parseLoopState`).
  - `src/dispatch/lane-pure.cts`: `DispatchRole = 'check' | 'revise' | 'code-review' | 'code-fixer'` (`assembleRolePrompt`, `agentFileMap` mapping `gsd-plan-checker.md`, `gsd-code-reviewer.md`, `gsd-code-fixer.md`).
  - `src/dispatch/lane.cts`: `executeDispatchRole` (`isReadOnlyRole = opts.role === 'check' || opts.role === 'code-review'`), `runDispatchLoopController`.
  - `src/dispatch/contract.cts`: `parseCheckOutput`, `verifyFindingEvidence`.
- **Target `verify` Design**:
  - Widen `DispatchRole` to include `'verify'` (mapping to `gsd-verifier.md` in `agentFileMap`), and support `'verify'` in `LoopMode` (`'plan-check' | 'code-review' | 'verify'`) or a dedicated read-only single-pass/loop controller path where `verify` never dispatches a fixer/write role.
  - Enforce `isReadOnlyRole` (`check`, `code-review`, `verify`), unconditional `verifyCalibratedModel`, pre/post dirty-tree snapshot & revert on any mutation (`DISPATCH_MUTATION_FORBIDDEN`), and `VERDICT: PASS|FAIL` + `verifyFindingEvidence` citation verification.
  - Keep external `execute` role strictly excluded.
