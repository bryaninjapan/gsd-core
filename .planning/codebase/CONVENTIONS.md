---
last_mapped_commit: f75f491cbc0c315ee4d16176e8e4e5f956ecacd5
last_mapped_at: 2026-12-28
---
# Coding Conventions

**Analysis Date:** 2026-12-28

## Naming Patterns

**Files:**
- TypeScript runtime sources use `.cts` in `src/` (e.g., `src/cli-exit.cts`, `src/project-context.cts`, `src/pattern.cts`) so `tsc -p tsconfig.build.json` emits CommonJS `.cjs` modules directly into `gsd-core/bin/lib/` (ADR-457).
- Hand-written Node runtime scripts, CLI entrypoints, and helpers use `.cjs` (e.g., `gsd-core/bin/gsd-tools.cjs`, `scripts/run-tests.cjs`, `eslint-rules/no-source-grep.cjs`).
- Command routers follow `<domain>-command-router.cjs` or `src/<domain>-command-router.cts` (e.g., `src/check-command-router.cts`, `src/phase-command-router.cts`).
- Gate modules follow `src/gate-<id>.cts` (e.g., `src/gate-verdict.cts`, `src/gate-schema-drift.cts`).
- Installer migrations use zero-padded numeric prefixes: `src/installer-migrations/NNN-<slug>.cts` (e.g., `src/installer-migrations/003-rename-get-shit-done-to-gsd-core.cts`).
- Test files use `tests/<feature>.test.cjs` or `tests/<feature>.<suite>.test.cjs` (`integration`, `install`, `security`, `slow`, `qa`, plus `.process.test.cjs` for real-process tests). Regression files prefixed `bug-NNNN-*`, `fix-NNNN-*`, or `issue-NNNN-*` are banned by `npm run lint:regression-names` (fold regressions into the owning module's `tests/<module>.test.cjs`).
- ADRs and PRDs use issue-number prefixes: `docs/adr/<issue#>-<slug>.md` and `docs/prd/<issue#>-<slug>.md`.

**Functions:**
- Use `camelCase` for functions and methods (e.g., `resolveProjectContext`, `escapeRegex`, `setJsonErrorMode`, `readConfigFileBounded`).
- Internal/private helpers in `.cjs` or `.cts` occasionally prefix with `_` (e.g., `_safeStringify` in `src/observability/logger.cts`).
- Command route handlers in `gsd-core/bin/gsd-tools.cjs` use `route<Name>({ args, cwd, raw, error })` with a uniform destructured parameter signature.
- Gate evaluators in `src/gate-*.cts` export `evaluate*` functions returning `GateResult` (`GateVerdict | GateUsageFailure`).

**Variables:**
- Use `camelCase` for local variables and parameters.
- Prefix intentionally unused parameters or variables with `_` (`argsIgnorePattern: '^_'`, `varsIgnorePattern: '^_'` in `eslint.config.mjs`).
- Use `UPPER_SNAKE_CASE` for module-level constants, symbols, and timeout/budget constants (e.g., `EXIT_ENVELOPE_REASON`, `JSON_ERROR_MODE_KEY`, `HOOK_DENY_CODE`, `FIND_PROJECT_ROOT_MAX_DEPTH`, `DEFAULT_TIMEOUT_MS`).

**Types:**
- Use `PascalCase` for TypeScript interfaces, type aliases, and branded types (e.g., `ProjectContext`, `ResolveProjectContextOptions`, `GateVerdict`, `GateOutcome`, `UnreadableVerdict`, `ContractVersion`).
- Prefer `readonly` properties on exported data contracts (e.g., `readonly projectRoot: string`, `readonly warnings: readonly string[]` in `src/project-context.cts`).

## Code Style

**Formatting:**
- Enforced by `.editorconfig`:
  - `end_of_line = lf` (LF everywhere, including Windows)
  - `charset = utf-8`
  - `insert_final_newline = true`
  - `trim_trailing_whitespace = true` (disabled for `*.md` files)
- Use 2-space indentation, single quotes for strings, and semicolons.

**Linting:**
- ESLint 9 flat config in `eslint.config.mjs` with `--max-warnings 0` (`npm run lint`).
- `reportUnusedDisableDirectives: 'error'` is enabled globally; unused `eslint-disable` comments fail the build.
- Every exemption directive (`eslint-disable*`, `// allow-*`) must name a tracking issue (`local/directive-names-issue`), and comment blocks are capped at 15 lines (`local/max-comment-block-lines`) against `eslint-rules/comment-ratchet.baseline.json`.
- Type-aware linting (`tseslint.configs.recommendedTypeChecked`) runs on `src/**/*.cts` using `tsconfig.build.json` (`strict: true`, `noEmitOnError: true`, `target: ES2022`, `module: nodenext`).
- CommonJS `.cjs` and `.js` surfaces use `@eslint/js` recommended rules, `eslint-plugin-n` (`n/no-process-exit`, `n/no-path-concat`), `no-var: 'error'`, and `prefer-const: 'warn'`.
- Custom AST rules in `eslint-rules/*.cjs` enforce project seams and Windows portability:
  - `local/no-external-require-in-bin`: `gsd-core/bin/**` must only `require` Node built-ins or relative modules (no npm dependencies in installed trees).
  - `local/no-adhoc-markdown-parsing`: Route markdown section parsing through `src/markdown-sectionizer.cts`.
  - `local/no-adhoc-regex-escape`: Route regex escaping of runtime values through `escapeRegex` / `literalPattern` in `src/pattern.cts`.
  - `local/no-crlf-fragile-split` & `local/no-unbounded-quantifier`: Prevent CRLF split bugs and ReDoS quantifiers.
  - `local/normalize-path-in-content`: Normalize interpolated paths in generated markdown/workflow content to POSIX slashes.
  - `local/require-fs-op-fallback`: Guard `fs.rename` / `fs.renameSync` with transient-errno retry or Windows fallback (`EPERM`/`EBUSY`/`EACCES`).
  - `local/require-subprocess-timeout`: All `execSync` / `execFileSync` / `spawnSync` calls must specify a `timeout`.
  - `local/require-registered-exit`: Ban raw `process.exit()`; use `terminateNow` / `runMain` / `ExitError` from `src/cli-exit.cts`.
  - `local/require-read-only-git-env`: Direct git spawns must use `readOnlyGitEnv()` to avoid index lock contention.
  - `local/no-unconfined-path-join` & `local/no-raw-root-resolution`: Use `src/security.cts` (`validatePath`, `requireSafePath`) for path confinement and `resolveProjectContext` in `src/project-context.cts` for root resolution.
  - `local/no-adhoc-config-merge`, `local/no-verification-status-literal`, `local/no-runtime-name-literal`, `local/no-literal-command-form`, `local/named-args-spec-from-registry`: Enforce single-source-of-truth seams.
  - `local/no-exact-case-env-access` & `local/no-private-binary-resolution`: Enforce Windows case-insensitive env and `PATHEXT` handling via `src/shell-command-projection.cts`.

## Import Organization

**Order:**
1. Node.js built-ins using the `node:` prefix in `.cts` sources (e.g., `import fs from 'node:fs';`, `import path from 'node:path';`) or bare/prefixed in `.cjs` (`require('fs')` / `require('node:path')`).
2. Internal sibling/library modules:
   - ESM-syntax relative `.cjs` imports for TypeScript modules (`import { execGit } from './shell-command-projection.cjs';`).
   - `import mod = require('./mod.cjs');` (with `// eslint-disable-next-line @typescript-eslint/no-require-imports`) when importing `export=` CommonJS modules into `.cts`.
   - Standard `require('./...')` in `.cjs` files.
3. No external npm imports in `gsd-core/bin/**` or `src/**/*.cts` (third-party `re2js` is vendored in `gsd-core/bin/lib/vendor/`).

**Path Aliases:**
- None configured (`tsconfig.build.json` uses `"module": "nodenext"`, `"moduleResolution": "nodenext"`). All internal imports use relative paths ending in `.cjs`.

## Error Handling

**Patterns:**
- **CLI Entrypoints & Scripts:** Throw `ExitError` or wrap entrypoints with `runMain()` from `src/cli-exit.cts` (and `scripts/lib/cli-exit.cjs` / `hooks/lib/cli-exit.js`). Never call `process.exit()` directly; use `terminateNow()`.
- **Structured CLI Output:** Use `output()` and `error(message, code)` from `src/io.cts`, which respects `--json-errors` (`getJsonErrorMode()`) and `ERROR_REASON` constants.
- **Gate Modules (`src/gate-*.cts`):** Never import `io.cts`, never write to `console`/`stdout`/`stderr`, and never call `process.exit()`. Return a `GateResult`: either a `GateVerdict` (`{ outcome, block, payload }`) or `GateUsageFailure` (`{ failure: { code, message } }`). The command router (`src/check-command-router.cts`) formats the verdict or maps `GateUsageFailure` to `error()`.
- **Input Validation:** Check semantic shape, not just `typeof` (ADR-227). Validate user-provided paths with `validatePath()` / `requireSafePath()` in `src/security.cts`.
- **Fail-Safe / Non-Blocking Cleanup:** Wrap opportunistic cleanup (e.g., `reapStaleTempFiles` in `src/io.cts`) in `try/catch` with explanatory comments when failure is non-critical, but never swallow precondition creation errors (`mkdirSync`/`openSync`) inside retry loops (`local/no-swallowed-precondition`).
- **Subprocess Execution:** Prefer `execFileSync` (array args) over `execSync` (shell interpolation) to prevent shell injection. Always pass a `timeout` option.

## Logging

**Framework:** Custom observability logger (`src/observability/logger.cts`) and `process.stdout`/`process.stderr` via `src/io.cts` (no external logging library).

**Patterns:**
- **Silent by default on success:** `createDefaultLogger` emits nothing to stdout/stderr when `result.kind === 'ok'`.
- **Structured stderr on error:** Dispatch errors emit one JSON line to stderr.
- **Opt-in trace audit:** When `GSD_AUDIT=1` or `config.audit.enabled === true`, `createDefaultLogger` appends redacted JSON lines (`redactEvent` from `src/observability/redaction.cts`) to `.planning/.gsd-trace.jsonl`. Args are omitted unless `GSD_AUDIT_ARGS=1`.
- **Gate modules:** `no-console` and `no-restricted-properties` (`process.stdout`, `process.stderr`) are errors in `src/gate-*.cts`.

## Comments

**When to Comment:**
- Document the *why* and architectural invariants (referencing ADR numbers and GitHub issue numbers like `#3412` or `ADR-457`).
- Explain non-obvious platform constraints (Windows Defender scans, `EBUSY`/`EPERM` retries, macOS `EAGAIN` on non-blocking stdin pipes).
- Keep comment blocks to `<= 15` lines (`local/max-comment-block-lines`).

**JSDoc/TSDoc:**
- Module-level `/** ... */` docblocks are standard at the top of `src/*.cts` and `scripts/*.cjs`, summarizing responsibility, ADR/issue provenance, and invariants.
- Use `/** ... */` JSDoc with `@param` / `@returns` on exported helpers and interfaces (e.g., `reapStaleTempFiles` in `src/io.cts`, `readStdinSync` in `scripts/mutation-matrix.cjs`).
- Use section dividers like `// ─── Section Name ──────────────────` in longer files.

## Function Design

**Size:** Keep functions focused and single-purpose; split large command routers into domain router modules (`src/*-command-router.cts`) and pure logic modules (`src/gate-*.cts`, `src/cli-exit.cts`).

**Parameters:**
- Use an options object with defaults for optional configuration (e.g., `{ maxAgeMs = 5 * 60 * 1000, dirsOnly = false }: ReapOptions = {}`).
- Support dependency injection via a `deps` property for testability without module-level state (e.g., `ResolveProjectContextOptions['deps']` in `src/project-context.cts`, `{ clock = Date }` for time-dependent logic).
- Avoid computing `os.homedir()`, `os.tmpdir()`, `process.cwd()`, or `process.env` at module load time so CLI commands remain testable in-process across multiple invocations; register any module-level caches with `registerInvocationReset` (`src/invocation-scope.cts`).

**Return Values:**
- Return structured, frozen objects or discriminated unions (`GateResult`, `ProjectContext`, `{ outcome, exitCode, stdout, stderr, ... }`) rather than throwing for expected domain outcomes.
- Return `null` from fast-path filesystem readers (e.g., `readGitLayout`) when a layout is unrecognized so callers fall back cleanly.

## Module Design

**Exports:**
- `src/*.cts` modules use named `export function` / `export interface` / `export type` / `export const` declarations, which `tsc` compiles to CommonJS `exports.*`.
- Hand-written `.cjs` modules use `module.exports = { ... }` at the bottom of the file.
- `gsd-core/bin/lib/*.cjs` compiled from `src/*.cts` are gitignored build artifacts; always edit `src/*.cts`, never the emitted `.cjs` files.

**Barrel Files:**
- Avoid re-export barrel spines (`gsd-core/bin/lib/core.cjs` re-export spine was retired in #1267). Import directly from the owning module (e.g., `./io.cjs`, `./pattern.cjs`, `./security.cjs`).

---

*Convention analysis: 2026-12-28*
