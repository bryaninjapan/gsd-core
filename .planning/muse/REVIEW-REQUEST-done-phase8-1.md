workspace: /Users/bryan/gsd-core
stage: planning
target: phase-08
files:
  - .planning/REQUIREMENTS.md
  - .planning/ROADMAP.md
  - .planning/STATE.md
  - .planning/muse/VERIFY-phase7-fix.md
  - .planning/muse/STRYKER-SCORES.md
  - .planning/phases/08-hermes-runtime-lane-and-read-only-verify-dispatch/08-CONTEXT.md
  - .planning/phases/08-hermes-runtime-lane-and-read-only-verify-dispatch/08-RESEARCH.md
  - .planning/phases/08-hermes-runtime-lane-and-read-only-verify-dispatch/08-01-PLAN.md
  - .planning/phases/08-hermes-runtime-lane-and-read-only-verify-dispatch/08-02-PLAN.md
zero_warning: false
note: "Phase 8 Planning Gate submission after interactive user discuss. Locked decisions: (1) LANE-04 binds review.models.hermes=nararouter/glm-5.3-flash-free, uses hermes chat --query-file - --oneshot -Q --format text --safe-mode, and requires real calibration + E2E + adversarial write-attempt test (proving --safe-mode + GSD dirty-tree guard actually blocks/reverts writes; honest smoke_passed_e2e_pending if blocked); (2) LANE-05 supports read-only 'verify' in both LoopMode and executeDispatchRole({ role: 'verify' }), with external execute explicitly excluded; (3) Phase 7 Muse W1-W3 carried into must_haves (W1: lane stays 70.18% with 405 mutants in v2.2 and break=80 unchanged; W2: backfill macOS CI shards 1/3 & 2/3; W3: 07-VERIFICATION frontmatter aligned). Internal gsd-plan-checker passed (0 blockers, 0 warnings). Stopping to await Muse Planning Gate PASS."
