---
last_mapped_commit: f75f491cbc0c315ee4d16176e8e4e5f956ecacd5
last_mapped_at: 2026-12-28
---
# Testing Patterns

**Analysis Date:** 2026-12-28

## Test Framework

**Runner:**
- Node.js built-in test runner (`node:test`) executed via `scripts/run-tests.cjs` (resolves globs cross-platform, ensures `tsc -p tsconfig.build.json` artifacts are built, supports `--suite`, `--shard <i>/<n>`, `--files`, `--files-from`).
- Do not use Jest, Mocha, Chai, or any external test framework.
- Mutation testing: Stryker (`@stryker-mutator/core` + `@stryker-mutator/tap-runner`) configured in `stryker.config.mjs`.

**Assertion Library:**
- Node.js built-in strict assertions: `const assert = require('node:assert/strict');`.
- Property-based testing: `fast-check` via `tests/helpers/fast-check-setup.cjs` (do not `require('fast-check')` directly; the setup helper pins global `numRuns` and `seed: 42`, overridable via `GSD_FC_SEED`).

**Run Commands:**
```bash
npm test                       # Run all *.test.cjs files (builds lib + lints skill deps first)
npm run test:unit              # Run unit suite (*.test.cjs without suite suffix)
npm run test:integration       # Run integration suite (*.integration.test.cjs)
npm run test:install           # Run install suite (*.install.test.cjs)
npm run test:security          # Run security suite (*.security.test.cjs)
npm run test:slow              # Run slow suite (*.slow.test.cjs)
npm run test:qa                # Run QA walk suite (*.qa.test.cjs)
npm run test:affected          # Run tests affected by current changes (scripts/run-affected-tests.cjs)
npm run test:coverage          # Run full suite under c8 (70% lines, 60% branches)
npm run test:coverage:unit     # Run unit suite under c8 + scripts/check-coverage-gate.cjs
npm run test:mutation          # Run Stryker mutation testing locally
```

## Test File Organization

**Location:**
- All test files live under `tests/` (`1288` `*.test.cjs` files).
- Shared test helpers live in `tests/helpers.cjs` and `tests/helpers/*.cjs` (e.g., `process-seam.cjs`, `git-fixture.cjs`, `install-shared.cjs`, `isolated-env.cjs`, `timeouts.cjs`, `bash-probe.cjs`, `gate-positive-control.cjs`, `fast-check-setup.cjs`).

**Naming:**
- Suite classification uses filename suffixes before `.test.cjs` (enforced by `scripts/lib/suite-detection.cjs` and documented in `docs/TESTING-SUITES.md`):
  - `*.test.cjs` (no suffix) → `unit` (default fast lane)
  - `*.integration.test.cjs` → `integration` (cross-module / multi-entrypoint flows)
  - `*.install.test.cjs` → `install` (real install/uninstall against sandbox)
  - `*.security.test.cjs` → `security` (adversarial inputs, prompt-injection guards)
  - `*.slow.test.cjs` → `slow` (>5s wall-clock or heavy memory)
  - `*.qa.test.cjs` → `qa` (end-to-end multi-step `gsd-tools` walks with invariant oracles)
  - `*.process.test.cjs` → `unit` suite marker indicating intentional real-process spawning
- Do not create `tests/bug-NNNN-*.test.cjs`, `tests/fix-NNNN-*.test.cjs`, or `tests/issue-NNNN-*.test.cjs` files (`npm run lint:regression-names` blocks new ones). Fold regression cases into the owning module's `tests/<module>.test.cjs`.

**Structure:**
```
tests/
├── helpers.cjs                  # createTempProject, createTempGitProject, cleanup, runGsdTools, runGsdToolsAsync
├── helpers/
│   ├── process-seam.cjs         # runNode, runGit, runHook, runSeamAsync, runGitAsync, requireExited, OUTCOME
│   ├── git-fixture.cjs          # gitOrThrow, shared git template helpers
│   ├── install-shared.cjs       # installRuntimeFixture, copyRuntimeFixture
│   ├── isolated-env.cjs         # isolatedPath, isolated HOME/USERPROFILE/TMPDIR helpers
│   ├── timeouts.cjs             # Class-norm timeout constants + TIMEOUT_EVIDENCE
│   ├── fast-check-setup.cjs     # Global seeded fast-check wrapper
│   ├── bash-probe.cjs           # skipUnless, skipIfNoShell
│   └── gate-positive-control.cjs# gateControl() ratchet helper
├── qa/                          # QA walk scenarios, oracles.cjs, smell-baseline.json
└── *.test.cjs                   # Test suites by module/feature
```

## Test Structure

**Suite Organization:**
```javascript
'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createTempProject, cleanup, runGsdTools } = require('./helpers.cjs');

describe('my feature', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = createTempProject();
  });

  afterEach(() => {
    cleanup(tmpDir);
  });

  test('executes command and parses structured output', () => {
    const res = runGsdTools(['plan', '--json'], tmpDir);
    assert.strictEqual(res.exitCode, 0);
    const data = JSON.parse(res.output);
    assert.strictEqual(data.ok, true);
  });
});
```

**Patterns:**
- **Setup/Teardown:** Use `beforeEach`/`afterEach` for shared fixtures, or `t.after(() => cleanup(tmpDir))` for per-test fixtures. Never use `try/finally` inside test bodies.
- **Cleanup:** Never call raw `fs.rmSync` in tests (`local/no-raw-rmsync-in-tests` errors); always use `cleanup(dir)` from `tests/helpers.cjs` (includes Windows `EBUSY` retry budget).
- **In-Process CLI Execution:** Use `runGsdTools(args, cwd, env?)` for sync commands, `await runGsdToolsAsync(args, cwd, env?)` for async commands, and `runGsdToolsCaptured(...)` when asserting on exact stdout/stderr bytes. Reserve `runGsdToolsProcess` for `*.process.test.cjs` files testing real process boundaries (ESLint bans `process-seam` and `runGsdToolsProcess` in `state`, `phase`, `roadmap`, `config`, `init`, and `custom-phase-readers` unit files).
- **Subprocess Spawns:** Route all intentional subprocesses through `tests/helpers/process-seam.cjs` (`runNode`, `runGit`, `runHook`, `runSeamAsync`, `runGitAsync`), wrap with `requireExited(r, label)`, and omit `timeoutMs` so the 60,000 ms `DEFAULT_TIMEOUT_MS` backstop applies (`local/spawn-timeout-below-backstop` and `local/no-adhoc-timeout-literal` enforce this).
- **No Source Grep / Vacuous Asserts:** Never `readFileSync` source files to assert on text (`local/no-source-grep`), never assert on tautologies (`local/no-tautological-assert`), and never use `test.only`/`describe.only` (`no-only-tests/no-only-tests`).
- **Windows Portability:** Never compare paths to hardcoded POSIX-slash literals (`local/no-path-literal-in-assert`), never assert on POSIX octal mode bits (`local/no-posix-mode-bit-assert`), always use `tests/helpers/isolated-env.cjs` for `PATH`/`HOME`/`USERPROFILE`/`TMPDIR` isolation (`local/no-adhoc-env-isolation`), and never assert on rendered text lengths containing OS temp/home paths (`local/no-rendered-text-length-assert`).

## Mocking

**Framework:** Built-in `node:test` `t.mock` (`mock.method`) and explicit dependency injection (`deps` / `clock` parameters).

**Patterns:**
```javascript
// Clock mocking via node:test mock.timers
test('lock expires after TTL', (t) => {
  t.mock.timers.enable(['Date']);
  t.mock.timers.setTime(0);
  acquireLock('res');
  t.mock.timers.tick(LOCK_TTL_MS + 1);
  assert.strictEqual(isLockExpired('res'), true);
});

// Dependency injection in-process (preferred over child process preloads)
test('degrades to start directory on git timeout', () => {
  const ctx = resolveProjectContext('/tmp', { deps: { execGit: makeTimeoutStub() } });
  assert.strictEqual(ctx.provenance.reason, 'git_timed_out');
  assert.strictEqual(ctx.provenance.degraded, true);
});
```

**What to Mock:**
- External I/O boundaries (filesystem failure injection, clock/timers, external tools like `npm`/`gh`/`docker`, or `execGit` via `deps`).
- Mock a method at most once per test (`t.mock.method`), re-pointing with `mock.mockImplementation(...)` if needed, because `node:test` restores mocks in creation order.

**What NOT to Mock:**
- Do not mock business logic inside the SUT itself (`TESTING-STANDARDS.md` Contract 5).
- Do not use `NODE_OPTIONS=--require` preloads for in-process CLI tests (rejected by `runGsdTools`).
- Do not spawn real external tools (`npm`, `gh`, `docker`) unless testing the tool's own behavior; inject a runner in-process or place a stand-in script + `.cmd` on `isolatedPath({ without: [...] })` in `*.process.test.cjs`.

## Fixtures and Factories

**Test Data:**
```javascript
const { createTempProject, createTempGitProject, createTempDir, cleanup } = require('./helpers.cjs');
const { installRuntimeFixture, copyRuntimeFixture } = require('./helpers/install-shared.cjs');

// Shared read-only install tree (one install per config per run)
test('settings.json registers hooks', () => {
  const { configDir } = installRuntimeFixture({ runtime: 'augment', scope: 'global' });
  // read-only assertions against configDir
});

// Mutable copy of shared install tree
test('uninstall removes hooks', (t) => {
  const { configDir, root } = copyRuntimeFixture({ runtime: 'augment', scope: 'global' });
  t.after(() => cleanup(root));
  // mutate root safely
});
```

**Location:**
- Temp project & git fixtures: `tests/helpers.cjs` (`createTempProject`, `createTempGitProject`, `createTempDir`) and `tests/helpers/git-fixture.cjs` (shared read-only git templates copied per test).
- Runtime install fixtures: `tests/helpers/install-shared.cjs` (`installRuntimeFixture` returns a deep-frozen, digest-checked read-only tree; `copyRuntimeFixture` clones it for mutation tests).
- Static JSON/text fixtures: `tests/fixtures/` (e.g., `tests/fixtures/install-tree/*.json`).

## Coverage

**Requirements:**
- `npm run test:coverage`: Overall `gsd-core/bin/lib/**/*.cjs` threshold of **70% lines** and **60% branches** via `c8`.
- `npm run test:coverage:unit`: Runs `unit` suite and enforces `scripts/check-coverage-gate.cjs`:
  - Overall: **70% lines**, **60% branches**
  - Critical modules (`state.cjs`, `phase.cjs`, `verify.cjs`, `init.cjs`): **70% branches** each.
- `npm run test:coverage:scripts-floor`: **55% lines** floor on `scripts/**/*.cjs`.
- **Mutation Testing (`stryker.config.mjs`):** **80% high / 60% low** thresholds, per-module `MUTATION_BREAK` floor from `scripts/mutation-matrix.cjs` (local fallback `60`), `coverageAnalysis: 'perTest'`, `incremental: true`. Uncovered legacy modules are listed in `UNMUTATED` in `stryker.config.mjs`.

**View Coverage:**
```bash
npm run test:coverage          # Text summary + threshold check
npm run test:coverage:unit     # Text + coverage/coverage-summary.json + gate check
npm run test:mutation          # Stryker HTML (reports/mutation/mutation.html) + JSON + console
```

## Test Types

**Unit Tests (`*.test.cjs`):**
- Fast, in-process tests calling exported functions or `runGsdTools` / `runGsdToolsAsync`.
- Property-based tests using `tests/helpers/fast-check-setup.cjs` (`fc.assert(fc.property(...))`) live in `*.test.cjs` or `*.property.test.cjs` alongside unit tests for parsers, transformations, and budget/limit logic.
- Gate positive-control tests (`tests/gate-positive-control.test.cjs`) verify every `src/gate-*.cts` `evaluate*` export can produce both red (fail) and green (pass) verdicts via `gateControl()`.

**Integration & Install Tests (`*.integration.test.cjs`, `*.install.test.cjs`):**
- Cross-module flows and real `bin/install.js` / uninstall / runtime-adapter verification (`tests/shared-install-fixture.install.test.cjs`).

**Security & QA Walk Tests (`*.security.test.cjs`, `*.qa.test.cjs`):**
- Hostile payload sweeps, path traversal, and prompt-injection guards (`*.security.test.cjs`).
- Multi-step `gsd-tools` CLI walks against accumulating temp projects checked by `tests/qa/oracles.cjs` and `npm run lint:qa-smells`.

**Process-Boundary Tests (`*.process.test.cjs`):**
- Real spawned CLI/hook/git parity tests (e.g., `tests/cli-parity.process.test.cjs`, `tests/git-layout-parity.process.test.cjs`).

## Common Patterns

**Async & Deterministic Clock Testing:**
- Never use `setTimeout` sleeps or `Atomics.wait` in tests (`local/no-magic-sleep-in-tests`, `no-restricted-syntax`) and never assert on wall-clock elapsed deltas (`local/no-elapsed-assertion`).
- Use injectable `{ clock = Date }`, `t.mock.timers`, or `GSD_TEST_MODE` + `GSD_NOW_MS` for time-dependent tests.
```javascript
test('async command resolves cleanly', async () => {
  const res = await runGsdToolsAsync(['capability', 'list'], tmpDir);
  assert.strictEqual(res.exitCode, 0);
});
```

**Error & Negative-Space Testing:**
- Always include counter-tests for invalid/hostile inputs (`TESTING-STANDARDS.md` Contract 6).
- Assert the specific degraded verdict (`reason`, `degraded`, fallback value) or thrown error class/message rather than merely `assert.doesNotThrow`.
```javascript
test('non-string input throws TypeError', () => {
  for (const bad of [null, undefined, 42, {}, [], true]) {
    assert.throws(() => escapeRegex(bad), TypeError);
  }
});
```

**Host-Tool Gating:**
- Use `skipUnless('bash', 'jq')` or `skipIfNoShell(t, 'zsh')` from `tests/helpers/bash-probe.cjs` instead of bare `skip: 'reason'` literals; missing required tools fail loudly under `CI` or `GSD_REQUIRE_BASH_TOOLS=1`.

---

*Testing analysis: 2026-12-28*
