---
last_mapped_commit: f75f491cbc0c315ee4d16176e8e4e5f956ecacd5
last_mapped_at: 2026-12-28
---
# Codebase Concerns

**Analysis Date:** 2026-12-28

## Tech Debt

**Oversized Monolithic Modules:**
- Issue: Several core runtime and installer files have grown into multi-thousand-line monoliths, making navigation, isolated testing, and safe refactoring difficult.
- Files:
  - `bin/install.js` (16,714 lines; plain CommonJS JS, not yet migrated to TypeScript)
  - `src/state.cts` (10,581 lines)
  - `hooks/gsd-secret-read-guard.js` (10,330 lines; plain JS hook)
  - `src/phase.cts` (9,276 lines)
  - `src/runtime-hooks-surface.cts` (4,924 lines)
  - `src/runtime-artifact-conversion.cts` (4,899 lines)
  - `src/init.cts` (4,614 lines)
  - `src/uat.cts` (4,461 lines)
  - `src/state-transition.cts` (4,378 lines)
  - `src/commands.cts` (4,316 lines)
  - `src/worktree-safety.cts` (4,209 lines)
  - `scripts/run-tests.cjs` (2,738 lines)
- Impact: High cognitive load, elevated merge-conflict frequency, and slow incremental comprehension; `src/state.cts`, `src/phase.cts`, `src/init.cts`, and `src/commands.cts` are all excluded from mutation testing in `stryker.config.mjs`.
- Fix approach: Continue extracting cohesive leaf modules into `src/*.cts` (following the `src/phase-id.cts` / `src/phase-status.cts` pattern) and migrate `bin/install.js` logic into typed `src/` modules.

**Accumulated ESLint Suppressions (Comment Ratchet):**
- Issue: `eslint-rules/comment-ratchet.baseline.json` tracks **3,655** ESLint suppression directives across **1,084** files.
- Files: `eslint-rules/comment-ratchet.baseline.json`, `src/state.cts` (81), `src/phase.cts` (68), `src/uat.cts` (66), `bin/install.js` (55), `src/init.cts` (42), `src/commands.cts` (37), `gsd-core/bin/gsd-tools.cjs` (35), `src/planning-snapshot.cts` (32), `tests/state.test.cjs` (32), `src/roadmap-parser.cts` (31).
- Impact: Rule exemptions hide type-safety, portability, and style debt across the most central modules.
- Fix approach: Burn down suppressions per module during refactors; `eslint-rules/lib/comment-ratchet.cjs` enforces shrink-only behavior on the baseline.

**Untyped `any` Casts at Migration Seams:**
- Issue: `src/install-engine.cts` (41 occurrences) and `src/runtime-hooks-surface.cts` (18 occurrences) rely heavily on `as any` / `: any` when interacting with `runtimeArtifactConversion`, `layout`, `resolvedProfile`, `capabilityRegistry`, and `deps` (183 total `any` occurrences across `src/`).
- Files: `src/install-engine.cts`, `src/runtime-hooks-surface.cts`, `src/vendor/re2js.d.cts` (89).
- Impact: `strict: true` in `tsconfig.build.json` is bypassed at the installer/runtime-conversion boundary, allowing shape mismatches to compile cleanly.
- Fix approach: Define explicit interfaces for `ResolvedProfile`, `RuntimeArtifactLayout`, and `RuntimeArtifactConversion` exports.

**Incomplete Snapshot & Frontmatter Migrations:**
- Issue: Two documented migrations remain partially complete:
  - `src/verify.cts` retains 1 unmigrated raw `fs.readFileSync(statePath, 'utf-8')` read tracked in `scripts/baselines/planning-snapshot-bypass-baseline.json` (ADR-3180 §8.1).
  - `extractFrontmatterBlock` in `src/phase-estimation.cts` (documented in `CONTEXT.md`) remains hand-rolled rather than using the shared `extractFrontmatter` (`js-yaml` `FAILSAFE_SCHEMA`) because callers expect numeric-looking scalars as numbers rather than strings.
- Files: `src/verify.cts`, `scripts/baselines/planning-snapshot-bypass-baseline.json`, `src/phase-estimation.cts`, `CONTEXT.md`.
- Impact: Parallel state/frontmatter parsing paths increase drift risk when schemas evolve.
- Fix approach: Migrate `cmdValidateHealth` in `src/verify.cts` onto `src/planning-snapshot.cts` and add typed numeric coercion at the `parseEstimate`/`parseActuals` boundary so `extractFrontmatterBlock` can be retired.

**Duplicated Logic Across Hook-Side Copies:**
- Issue: Hooks cannot `require()` compiled `gsd-core/bin/lib/*.cjs` artifacts, forcing inline or mirrored copies of core grammars/sanitizers.
- Files: `hooks/gsd-statusline.js` (`readHandoffs` duplicates `src/session-store.cts` handoff grammar), `hooks/lib/invisible-chars.js` (mirrors `src/security.cts` invisible-character stripping), `tests/fixtures/session-handoff-cases.json`.
- Impact: Grammar or sanitizer updates require synchronized changes and parity tests (`tests/session-handoff-parity.test.cjs`); unregistered readers risk silent divergence.
- Fix approach: Share pure leaf helpers via `scripts/build-hooks.js` bundling instead of maintaining duplicate source copies.

**Silent Error Swallowing in Hooks and Workstream Cleanup:**
- Issue: Bare `catch {}` / `catch (e) {}` blocks silently discard failures without logging or diagnostics.
- Files: `hooks/gsd-check-update-worker.js` (lines 107, 141, 144, 155, 184), `hooks/gsd-statusline.js` (lines 1373, 1462, 1491), `bin/install.js` (line 9534), `src/active-workstream-store.cts` (lines 164, 184, 190).
- Impact: Corrupted config/cache files or unexpected filesystem errors fail silently, complicating user troubleshooting.
- Fix approach: Log structured warnings to stderr or debug logs for non-`ENOENT` errors.

## Known Bugs

**Non-Transactional Multi-Repo Release Tagging:**
- Symptoms: If `milestone release-tags` fails partway through a multi-repo `sub_repos` list (e.g., `git_timeout` or `tag_create_failed`), earlier repositories retain their newly created annotated tags while later ones do not.
- Files: `src/milestone-release-tags.cts`, `CONTEXT.md`.
- Trigger: Running `milestone release-tags --map <file>` when a later repository in `sub_repos` fails tag creation after preflight.
- Workaround: Re-run the command; existing identical tags report `already_tagged` and only failed repositories are retried.

**Windows Autopause Limitation:**
- Symptoms: On Windows, `hooks/gsd-pause-hook.js` executes only the request stage of the autopause cycle rather than spawning `clear_command` end-to-end.
- Files: `hooks/gsd-pause-hook.js`, `CONTEXT.md`.
- Trigger: Enabling `autopause.enabled` on a Windows host.
- Workaround: Manually run `/clear` and resume when prompted.

## Security Considerations

**Deliberate Secret-Read Guard Extension Exemption:**
- Risk: `hooks/gsd-secret-read-guard.js` exempts `.env.<anything>.example`, `.sample`, `.template`, and `.dist` by matching the **final extension** rather than exact filenames. Any real secret named e.g. `.env.prod-real-secrets.example` or renamed to end in `.example`/`.sample`/`.template`/`.dist` bypasses Read, Grep, and Bash guards.
- Files: `hooks/gsd-secret-read-guard.js` (lines 33–45, `#4580`).
- Current mitigation: Documented trade-off to allow committed templates such as `.env.local.example`; `.secretscanignore` governance (`SECURITY.md`) enforces expiration and owner metadata on repo exclusions.
- Recommendations: Warn or block when exempt-suffix files exist outside git-tracked templates or contain high-entropy values.

**Hand-Rolled Multi-Shell Tokenizer Attack Surface:**
- Risk: `hooks/gsd-secret-read-guard.js` (10,330 lines) implements a custom two-pass Bash/zsh/dash tokenizer, ANSI-C `$'...'` decoder, heredoc scanner, wrapper-command resolver, and Bash 5.2 brace expander in JavaScript. Any parser discrepancy between this JS implementation and the target shell creates a potential secret-exfiltration bypass.
- Files: `hooks/gsd-secret-read-guard.js`, `hooks/lib/shell-tool-command.js`, `hooks/lib/secret-read-exemptions.js`.
- Current mitigation: Extensive dedicated test suites (`tests/gsd-secret-read-guard*.test.cjs`) and fail-closed defaults on `ansi-c-unterminated`, `ansi-c-undecodable`, and `glob-too-complex` (>64 brace alternatives).
- Recommendations: Split `hooks/gsd-secret-read-guard.js` into focused, independently unit-tested modules (tokenizer, brace-expander, git-walker, glob-matcher) and expand property-based fuzzing.

**`shell: true` Usage in Smoke Harness:**
- Risk: `scripts/release-tarball-smoke.cjs` (line 133) invokes subprocesses with `shell: true`, which is vulnerable to command-argument injection on Windows (`CVE-2024-27980`) if untrusted input ever reaches `args`.
- Files: `scripts/release-tarball-smoke.cjs`, `src/shell-command-projection.cts`.
- Current mitigation: Restricted to internal release smoke testing with controlled arguments; `eslint-rules/no-unguarded-nonportable-exec.cjs` guards production code.
- Recommendations: Replace `shell: true` with explicit `execFileSync`/direct binary invocation where possible.

**Custom Secret-Scan Exclusions & Drift:**
- Risk: `.secretscanignore` supports grandfathered bare paths in default mode that are only rejected in `--strict` mode (`SECURITY.md`).
- Files: `.secretscanignore`, `SECURITY.md`, `scripts/secret-scan-lint.sh`.
- Current mitigation: CI runs `.github/workflows/security-scan.yml` and PR lint checks annotation metadata (`reason`, `owner`, `expires`).
- Recommendations: Enforce `--strict` mode on release branches and retire remaining grandfathered entries.

## Performance Bottlenecks

**Heavy Pre-Commit / CI Drift & Sync Gate Pipeline:**
- Problem: `npm run lint:ci:checks` chains ESLint plus **45+** custom Node lint/drift scripts and **30+** `lint:generated-sync` generator `--check` invocations sequentially; `npm run build` runs 9 sequential steps.
- Files: `package.json` (`lint:ci:checks`, `lint:generated-sync`, `build`, `regen:derived`).
- Cause: Each drift/contract check spawns a separate Node process and re-reads overlapping markdown, workflow, and manifest files.
- Improvement path: Consolidate file-scanning passes in `scripts/run-static-checks.cjs` or parallelize independent `lint:*` checks in CI.

**Test Suite Volume & Spawn Overhead:**
- Problem: `tests/` contains **1,906** test files (many spawning `node` / `gsd-tools.cjs` / `git` subprocesses), causing CI jobs to approach 20-minute timeouts without cost-balanced LPT sharding (`tests/test-timings.json`).
- Files: `scripts/run-tests.cjs`, `tests/test-timings.json`, `eslint-rules/spawn-timeout-below-backstop.baseline.json` (496 spawn sites across 162 test files).
- Cause: Heavy process-spawning integration tests mixed with unit tests; Windows process creation overhead amplifies wall-clock time.
- Improvement path: Continue migrating subprocess-based tests to in-process unit/property tests and keep `tests/test-timings.json` updated.

**Synchronous `npm audit` Registry Blocking:**
- Problem: `scripts/npm-audit-baseline.cjs` blocks synchronously using `Atomics.wait` sleep across up to 3 attempts × 60s (`AUDIT_ATTEMPT_TIMEOUT_MS`) when the npm advisory endpoint is slow (measured up to 43.41s per call).
- Files: `scripts/npm-audit-baseline.cjs` (lines 25–47).
- Cause: Synchronous `execFileSync` retry loop required by synchronous test harness callers.
- Improvement path: Cache registry advisory responses per CI run or run audit asynchronously outside synchronous test files.

## Fragile Areas

**Generated-Artifact & Drift-Allowlist Coupling:**
- Files: `package.json` (`lint:generated-sync`, `regen:derived`), `scripts/lint-allow-test-rule-refs.allowlist.json` (75 entries), `scripts/lint-eslint-glob-coverage.allowlist.json` (14 entries), `scripts/lint-verify-lifecycle-writes.allowlist.json` (5 entries), `scripts/lint-evaluation-scope-drift.allowlist.json` (2 entries), `scripts/lint-test-file-count.allowlist.json` (2 modules), `eslint-rules/no-adhoc-config-merge.allowlist.json` (2 entries).
- Why fragile: 410 scripts in `scripts/` enforce tight coupling between `src/*.cts`, `gsd-core/workflows/**`, `docs/`, manifests, and test filenames. Editing a workflow heading, frontmatter field, or CLI flag often breaks multiple drift linters unless `npm run regen:derived` and matching allowlists are updated together.
- Safe modification: Run `npm run build` and `npm run lint:ci:checks` after any workflow, manifest, or `src/*.cts` structural edit.
- Test coverage: Guarded by `lint:ci:checks` and `tests/golden-install-tree.test.cjs`, but allowlist entries represent acknowledged exceptions that must be manually pruned.

**Cross-Platform Path & Git Hook Normalization:**
- Files: `bin/install.js`, `src/shell-command-projection.cts`, `hooks/gsd-phase-boundary.sh`, `hooks/gsd-validate-commit.sh`, `eslint.config.mjs` (custom rules `no-crlf-fragile-split`, `require-userprofile-with-home`, `require-full-tmpdir-triad`, `no-posix-mode-bit-assert`).
- Why fragile: Supporting Windows (PowerShell/cmd/Win32 trailing-dot paths), macOS (case-insensitive APFS), and Linux across Node hooks and `.sh` hooks creates subtle path-separator, CRLF, `HOME`/`USERPROFILE`, and `TMPDIR` edge cases.
- Safe modification: Use `src/shell-command-projection.cts` and `hooks/lib/` helpers rather than raw `path.join` or `os.tmpdir()`/`HOME` assumptions.
- Test coverage: Dedicated `*.platform.test.cjs` suites exist, but Windows-only vs POSIX-only branches cannot all be verified on a single host OS.

**Gitignored Build Artifacts Required at Runtime & Test Time:**
- Files: `tsconfig.build.json`, `gsd-core/bin/lib/*.cjs`, `scripts/run-tests.cjs` (`ensureBuiltArtifacts`).
- Why fragile: `gsd-core/bin/lib/*.cjs` is gitignored and compiled from `src/*.cts`. If `tsconfig.build.tsbuildinfo` is stale or outputs are partially deleted, `tsc` incremental builds can no-op and leave runtime/tests reading missing or stale `.cjs` files (mitigated by `ensureBuiltArtifacts` in `scripts/run-tests.cjs` and `pretest` in `package.json`).
- Safe modification: Always run `npm run build:lib` (or delete `tsconfig.build.tsbuildinfo` on anomalies) before invoking `gsd-tools.cjs` directly.

## Scaling Limits

**CI Runner Wall-Clock & Argv Limits:**
- Current capacity: 1,906 test files in `tests/`, partitioned by `scripts/run-tests.cjs` using 28K argv chunking and LPT sharding (`--shard <i>/<n>`).
- Limit: 20-minute CI job cap per shard (especially on Windows runners).
- Scaling path: Increase CI shard count (`N`) or split remaining subprocess-spawning tests into fast in-process unit tests.

**Ingest-Docs & Secret-Guard Hard Caps:**
- Current capacity: `src/ingest-docs.cts` caps cycle checks at `MAX_CLASSIFICATION_FILES = 5000`, `MAX_CLASSIFICATION_BYTES = 1 MiB`, `MAX_CLASSIFICATION_TOTAL_BYTES = 16 MiB`, and `DEFAULT_MAX_DEPTH = 50`; `hooks/gsd-secret-read-guard.js` caps Grep brace-expansion at 64 alternatives (`glob-too-complex`) and nested command substitution depth at 3.
- Limit: Repositories exceeding 5,000 classified docs or 16 MiB of classification JSON fail `ingest-docs.cycle-check`; complex globs with >64 brace alternatives are denied by the secret guard.
- Scaling path: Stream/paginate classification reading or require narrower Grep globs.

## Dependencies at Risk

**`@types/node` Version Lag Behind `engines.node`:**
- Risk: `package.json` declares `"engines": { "node": ">=24.0.0" }`, but `devDependencies` pins `"@types/node": "^22.19.19"`.
- Impact: Node 24 standard library APIs and type signatures are unavailable to TypeScript (`tsconfig.build.json`) without casts or workarounds.
- Migration plan: Upgrade `@types/node` to `^24.x` and verify `tsc -p tsconfig.build.json` passes.

**Transitive Dependency Security & Compatibility Overrides:**
- Risk: `package.json` carries 10 `overrides` entries pinning `katex` (`0.18.2`), `qs` (`>=6.15.2`), `body-parser` (`>=2.3.0`), `@hono/node-server` (`>=2.0.5`), `hono` (`>=4.13.26`), `minimatch` (`>=11.0.1`), and `glob` (`^14.0.6`) inside `@stryker-mutator/*`, `test-exclude`, and `@typescript-eslint/typescript-estree`.
- Impact: Upstream `devDependencies` (`@stryker-mutator/core`, `c8`/`test-exclude`, `typescript-eslint`, `@anthropic-ai/claude-agent-sdk` transitive tree) pull vulnerable or incompatible transitive versions; overrides can break if upstream packages change internal APIs.
- Migration plan: Periodically audit and prune `overrides` as upstream devDependencies release patched versions (`npm run check:integrity` and `scripts/npm-audit-baseline.cjs`).

**`optionalDependencies` vs `allowScripts` Version Mismatch:**
- Risk: `package.json` lists `"optionalDependencies": { "fallow": "^3.34.0" }`, while `"allowScripts"` specifies `"fallow@2.70.0": true`.
- Impact: Install-script allowlisting does not match the resolved `3.x` `fallow` version.
- Migration plan: Align `allowScripts` with `fallow@^3.34.0` or remove the stale `2.70.0` entry if `3.x` no longer requires postinstall scripts.

**Vendored `re2js` Type Declarations:**
- Risk: `src/vendor/re2js.d.cts` (89 `any` occurrences) is a manually maintained/vendored declaration file excluded from ESLint (`scripts/lint-eslint-glob-coverage.allowlist.json`).
- Impact: Type drift between `re2js` (`^2.8.7` in `devDependencies`) and vendored `.cjs`/`.d.cts` is caught only by `scripts/lint-vendored-deps.cjs`.
- Migration plan: Keep `scripts/lint-vendored-deps.cjs` in CI and replace `any` with stricter types if `re2js` types are updated.

## Missing Critical Features

- Not detected (no unimplemented critical product features flagged; optional capabilities such as `autopause` are intentionally gated off by default).

## Test Coverage Gaps

**Core Modules Excluded from Mutation Testing (`stryker.config.mjs`):**
- What's not tested: ~14.2k of ~29.8k library lines (~48%) are explicitly excluded via `UNMUTATED` in `stryker.config.mjs` because existing tests do not exercise them enough to prevent high mutant survival.
- Files: `gsd-core/bin/lib/state.cjs`, `gsd-core/bin/lib/phase.cjs`, `gsd-core/bin/lib/core.cjs`, `gsd-core/bin/lib/commands.cjs`, `gsd-core/bin/lib/verify.cjs`, `gsd-core/bin/lib/init.cjs`, `gsd-core/bin/lib/audit.cjs`, `gsd-core/bin/lib/command-aliases.cjs`, `gsd-core/bin/lib/install-profiles.cjs`, `gsd-core/bin/lib/installer-migrations.cjs`, `gsd-core/bin/lib/profile-output.cjs`, `gsd-core/bin/lib/gsd2-import.cjs` (and their `src/*.cts` sources).
- Risk: Logic regressions, off-by-one errors, and inverted conditionals in the most central state/phase/init/verify modules can pass the test suite undetected.
- Priority: High

**Relaxed Coverage Floor on `scripts/`:**
- What's not tested: `package.json` sets `test:coverage` at 70% lines / 60% branches for `gsd-core/bin/lib/**/*.cjs`, whereas `test:coverage:scripts-floor` sets only a **55%** line floor for `scripts/**/*.cjs` (410 files, including release, integrity, and codegen tooling).
- Files: `package.json` (`test:coverage`, `test:coverage:scripts-floor`), `scripts/**/*.cjs`.
- Risk: Regressions in release, manifest-generation, or CI gate scripts may go undetected until a PR or release runs them.
- Priority: Medium

**Subprocess Timeout Backstop Exceptions:**
- What's not tested: **496** spawn sites across **162** test files use custom timeouts below the global backstop (`eslint-rules/spawn-timeout-below-backstop.baseline.json`).
- Files: `eslint-rules/spawn-timeout-below-backstop.baseline.json`, `tests/commit-files-deletion.test.cjs` (44 sites), `tests/git-base-branch.test.cjs` (21 sites), `tests/gsd-statusline.test.cjs` (12 sites), `tests/install.test.cjs` (12 sites).
- Risk: Flaky timeouts under heavy CI/Windows I/O load.
- Priority: Medium

---

*Concerns audit: 2026-12-28*
