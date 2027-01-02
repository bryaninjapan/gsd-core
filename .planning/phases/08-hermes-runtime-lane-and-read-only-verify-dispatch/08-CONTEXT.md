---
phase: 08-hermes-runtime-lane-and-read-only-verify-dispatch
discussed: "2027-01-02T17:52:00+09:00"
status: locked
---

# Phase 8 Context — Hermes Runtime Lane & Read-Only Verify Dispatch

## Locked Decisions (from Interactive User Discuss)

1. **`LANE-04` (Hermes Runtime Lane Descriptor & Adversarial Read-Only Verification)**:
   - **CLI Invocation**: `hermes chat --query-file - --oneshot -Q --format text --safe-mode` (`promptChannel: 'stdin'`, `outputChannel: 'stdout'`, `modelArg: '-m'`, `effortArg: '--reasoning'`).
   - **Model Binding**: Explicitly bind `review.models.hermes` to `nararouter/glm-5.3-flash-free` (aligned with OpenCode).
   - **Adversarial Write-Blocking Verification (Mandatory)**: Do NOT trust `--safe-mode` by flag name alone. Phase 8 acceptance MUST include a real adversarial test that instructs Hermes to attempt writing/modifying a file in the workspace, verifying whether `--safe-mode` actually blocks it AND ensuring GSD's own dirty-tree snapshot/revert guard catches, reverts, and records any violation.
   - **Calibration + Real E2E**: Verify calibration (`dispatch-loop calibrate` / `verifyCalibratedModel`) and a real `/Users/bryan/.local/bin/hermes` (`Hermes Agent v1.1.2`) E2E run with `session id`, timestamps, and `VERDICT`. If live Hermes E2E is blocked by environment/provider, status MUST be recorded honestly as `smoke_passed_e2e_pending`.

2. **`LANE-05` (External Read-Only `verify` Dispatch Role)**:
   - **Dual Entrypoint**: Support `'verify'` in **both** `LoopMode` (`'plan-check' | 'code-review' | 'verify'` — strictly single-pass read-only verification loop, never dispatching fixer/write/execute) AND `executeDispatchRole({ role: 'verify' })`.
   - **Security & Contract Invariants**: `isReadOnlyRole` includes `'verify'`, unconditional `verifyCalibratedModel`, pre/post dirty-tree snapshot & revert on any mutation (`DISPATCH_MUTATION_FORBIDDEN`), protected `.planning/` path guards, and `VERDICT: PASS|FAIL` + `verifyFindingEvidence` citation verification.
   - **Explicitly Excluded**: External `execute` role remains out of scope for v2.1.

3. **Phase 7 Muse WARNING 1–3 Carried into Phase 8 `must_haves`**:
   - **W1 (`lane` 70.18% stop-loss)**: `lane` remains at `70.18%` (405 remaining mutants logged in `.planning/muse/STRYKER-SCORES.md` for `v2.2`; `break: 80` unchanged). Phase 8 MUST NOT claim `lane` passed 80%.
   - **W2 (macOS CI shards 1/3 & 2/3)**: CI Run `53203781343` (`c8826ac84`) passed `ubuntu-latest` 4/4, `Coverage gate`, `lint-tests`, `lint-installs`, `plugin-validate`, `windows-latest` 6/6, and `macos-latest shard 3/3`; `macos-latest shard 1/3` and `2/3` failed runner acquisition due to GitHub arm64 capacity. Phase 8 CI verification must re-check `macos-latest` shards and backfill evidence if green.
   - **W3 (`07-VERIFICATION` frontmatter)**: Reconciled in `07-VERIFICATION.md` (`status: passed`, `#5504` aligned).

4. **Gate Discipline**:
   - Submit Planning Gate `REVIEW-REQUEST.md` (`stage: planning`, `target: phase-08`) and **STOP** to await Muse Planning Gate `PASS` before executing Phase 8.
