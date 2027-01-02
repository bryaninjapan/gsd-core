---
last_mapped_commit: f75f491cbc0c315ee4d16176e8e4e5f956ecacd5
last_mapped_at: 2026-12-28
---
# Technology Stack

**Analysis Date:** 2026-12-28

## Languages

**Primary:**
- TypeScript 6.0 (`^6.0.3` in `package.json`) - Core runtime library modules in `src/**/*.cts` (compiled to `gsd-core/bin/lib/**/*.cjs` via `tsconfig.build.json`, ADR-457 build-at-publish)
- JavaScript (CommonJS `.cjs` and `.js`, ESM `.mjs`) - CLI entry points (`bin/install.js`, `bin/gsd-mcp-server.js`, `gsd-core/bin/gsd-tools.cjs`), host hooks (`hooks/*.js`, `hooks/lib/*.js`), host plugins/extensions (`.opencode/plugins/gsd-core.js`, `pi/gsd.cjs`, `vscode/*.js`), build/lint/test scripts (`scripts/**/*.cjs`, `scripts/build-hooks.js`), custom ESLint rules (`eslint-rules/*.cjs`), and test suites (`tests/**/*.test.cjs`)

**Secondary:**
- TSX / TypeScript (`tsconfig.json`, `.opencode/plugins/gsd-statusline/tui.tsx`) - OpenCode 2.x terminal statusline UI plugin
- POSIX Shell (`sh` / `bash`) - Launcher and hook wrappers (`gsd-core/bin/gsd_run`, `hooks/gsd-node-runner.sh`, `hooks/gsd-phase-boundary.sh`, `hooks/gsd-session-state.sh`, `hooks/gsd-validate-commit.sh`, `hooks/gsd-graphify-update.sh`, `.release-monitor.sh`)
- Markdown / MDX (`docs/`, `agents/`, `commands/`, `skills/`) - Agent prompts, slash-command definitions, skills, ADRs, and Mintlify documentation export (`scripts/export-docs-site.cjs`)

## Runtime

**Environment:**
- Node.js `>=24.0.0` (enforced via `engines.node` in `package.json`, pinned in `.nvmrc` as `24`, and validated by `scripts/check-env.cjs` and `.github/workflows/*.yml`)

**Package Manager:**
- npm `>=10.0.0` (enforced via `engines.npm` in `package.json`)
- Lockfile: `package-lock.json` present (integrity verified in CI via `scripts/check-npm-integrity.cjs`)

## Frameworks

**Core:**
- `@anthropic-ai/claude-agent-sdk` `^0.2.84` (`package.json`) - Anthropic Claude Agent SDK runtime dependency
- `ws` `^8.21.0` (`package.json`) - WebSocket client/server library shipped as a runtime dependency
- Hand-rolled JSON-RPC 2.0 stdio MCP server (`src/mcp-server.cts`, `bin/gsd-mcp-server.js`) - Zero-extra-dependency MCP server exposing `gsd_invoke_command`, `gsd_read_state`, and `gsd_write_state`

**Testing:**
- Node.js built-in test runner (`node:test` / `node --test`) orchestrated by `scripts/run-tests.cjs` (supports `--suite unit|integration|install|security|slow|qa` and LPT cost-balanced `--shard`)
- `c8` `^11.0.0` - V8 code coverage (`npm run test:coverage` enforces 70% lines / 60% branches on `gsd-core/bin/lib/**/*.cjs`; `test:coverage:scripts-floor` enforces 55% lines on `scripts/**/*.cjs`)
- `fast-check` `^4.8.0` - Property-based testing (`*.property.test.cjs`)
- `@stryker-mutator/core` `^9.6.1` & `@stryker-mutator/tap-runner` `^9.6.1` (`stryker.config.mjs`) - Mutation testing against compiled `gsd-core/bin/lib/**/*.cjs` using `tap-parser` `18.3.4` and `mutation-testing-metrics` `^3.7.3`

**Build/Dev:**
- TypeScript compiler (`tsc -p tsconfig.build.json`) - Compiles `src/**/*.cts` to `gsd-core/bin/lib/` targeting `ES2022` with `module: nodenext`, `strict: true`, and `lib: ["ES2022", "ES2025.RegExp"]`
- `esbuild` `0.28.2` - Bundling/build tooling in `devDependencies`
- `eslint` `^9.39.4` (`eslint.config.mjs`) with `@eslint/js` `^9.39.4`, `typescript-eslint` `^8.60.0`, `eslint-plugin-n` `^17.24.0`, `eslint-plugin-no-only-tests` `^3.4.0`, `globals` `^16.5.0`, and 40+ custom project AST rules in `eslint-rules/*.cjs`
- `scripts/build-hooks.js` - Validates JS syntax via `node:vm` and atomically stages/copies `hooks/*.js` to `hooks/dist/`

## Key Dependencies

**Critical:**
- `@anthropic-ai/claude-agent-sdk` `^0.2.84` - Core runtime dependency declared in `package.json`
- `ws` `^8.21.0` - Core WebSocket runtime dependency declared in `package.json`
- `fallow` `^3.34.0` (`optionalDependencies` in `package.json`) - Optional static/dead-code analysis tool

**Infrastructure & Dev Parsing:**
- `js-yaml` `^4.3.2` (with vendored types `src/vendor/js-yaml.d.cts`) - YAML frontmatter and config parsing
- `re2js` `^2.8.7` (with vendored types `src/vendor/re2js.d.cts`) - Linear-time ReDoS-safe regular expression engine
- `saxes` `6.0.0` (with vendored types `src/vendor/saxes.d.cts`) - Streaming XML parser
- `unified` `^11.0.5`, `remark-parse` `^11.0.0`, `remark-stringify` `^11.0.0`, `remark-gfm` `^4.0.1`, `remark-math` `^6.0.0`, `remark-mdx` `^3.1.1` - Markdown/MDX AST parsing and docs-site export (`scripts/export-docs-site-page.cjs`)
- `gpt-tokenizer` `4.0.0` - Token counting for context budgeting
- `espree` `^10.4.0` - JS AST parsing for custom lint/static analysis scripts
- `glob` `^14.0.6` - File globbing in build/lint/test scripts

**Security Overrides (`package.json` `overrides`):**
- Pins minimum safe versions for `katex` (`0.18.2`), `qs` (`>=6.15.2`), `body-parser` (`>=2.3.0`), `@hono/node-server` (`>=2.0.5`), `hono` (`>=4.13.26`), `minimatch` (`>=11.0.1`), and `glob` (`^14.0.6`)

## Configuration

**Environment:**
- Project runtime configuration stored in `.planning/config.json` (hot-reloaded by `hooks/gsd-config-reload.js`)
- `.editorconfig` - Formatting defaults across editors
- `.secretscanignore` and `.base64scanignore` - Allowlists for CI security scanning (`.github/workflows/security-scan.yml`)
- No `.env` file committed at repo root; runtime env vars include `BRAVE_API_KEY`, `GSD_WEBSEARCH_TIMEOUT_MS`, `GSD_HOOK_RUNTIME`, `CLAUDE_ENV_FILE`, and `NODE_V8_COVERAGE`

**Build:**
- `tsconfig.json` - Editor/CI typechecking (`noEmit: true` over `src/**/*.cts`)
- `tsconfig.build.json` - Emit configuration (`src/**/*.cts` → `gsd-core/bin/lib/`, incremental via `tsconfig.build.tsbuildinfo`)
- `eslint.config.mjs` - Flat ESLint config enforcing custom AST safety/portability rules
- `stryker.config.mjs` - Per-shard incremental mutation testing configuration
- `scripts/export-docs-site.config.json` - Mintlify docs export configuration

## Platform Requirements

**Development:**
- Node.js `>=24.0.0` and npm `>=10.0.0`
- Cross-platform support across Linux, macOS, and Windows (PowerShell/cmd/WSL) — enforced by custom ESLint portability rules (`eslint-rules/no-unguarded-nonportable-exec.cjs`, `eslint-rules/no-crlf-fragile-split.cjs`, `eslint-rules/require-userprofile-with-home.cjs`, `eslint-rules/require-full-tmpdir-triad.cjs`)
- `git` CLI for repository state, worktrees, and release tooling

**Production:**
- Distributed as npm package `@opengsd/gsd-core` exposing `bin`: `gsd-core` (`bin/install.js`), `gsd-tools` (`gsd-core/bin/gsd-tools.cjs`), `gsd_run` (`gsd-core/bin/gsd_run`), and `gsd-mcp-server` (`bin/gsd-mcp-server.js`)
- Also packaged as a Claude Code plugin (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`), OpenCode plugin (`.opencode/plugins/gsd-core.js`, `.opencode/plugins/gsd-statusline/tui.tsx`), Pi package (`pi/gsd.cjs`), Kilo plugin (`.kilo/plugins/gsd-core.js`), and VS Code extension (`vscode/package.json`, `vscode/extension.js`, `vscode/browser.js`, targeting `vscode ^1.105.0`)

---

*Stack analysis: 2026-12-28*
