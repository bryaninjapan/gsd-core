---
last_mapped_commit: f75f491cbc0c315ee4d16176e8e4e5f956ecacd5
last_mapped_at: 2026-12-28
---
# Codebase Structure

**Analysis Date:** 2026-12-28

## Directory Layout

```text
gsd-core/
├── .claude-plugin/          # Claude Code marketplace & plugin manifests
├── .github/                 # CI workflows (30+ checks), issue/PR templates, rulesets
├── .githooks/               # Local git pre-commit and pre-push hooks
├── .kilo/                   # Kilo plugin adapter (mirrors OpenCode subprocess-reuse)
├── .opencode/               # OpenCode plugin adapter & TUI statusline
├── .planning/               # GSD project planning state (this repo's own .planning/)
├── agents/                  # 65 specialized subagent prompt definitions (*.md)
├── assets/                  # Branding logos and terminal SVGs
├── bin/                     # Top-level npm package binaries (install.js, gsd-mcp-server.js)
├── capabilities/            # 62 declarative feature & runtime capability packages
├── commands/                # 73 user-facing slash command definitions (commands/gsd/*.md)
├── docs/                    # Architecture, CLI, user docs, generated manifests, and ADRs
├── eslint-rules/            # 45+ custom ESLint rules enforcing architectural invariants
├── examples/                # Standalone examples (e.g., dynamic-context-management)
├── gsd-core/                # Core runtime payload copied to target environments
│   ├── bin/                 # gsd-tools.cjs CLI, shared JSON manifests, compiled lib/
│   │   ├── lib/             # Compiled .cjs modules (from src/*.cts) + committed registries & vendor/
│   │   └── shared/          # Canonical JSON/sh manifests (config-schema, exit-codes, model-catalog)
│   ├── contexts/            # Mode context presets (dev.md, research.md, review.md)
│   ├── references/          # 143 shared reference guides @-referenced or read lazily
│   ├── templates/           # 40 Markdown/JSON templates for .planning/ artifacts
│   └── workflows/           # 210 orchestration workflow files, modes/, steps/, templates/
├── hooks/                   # Lifecycle & security guard hooks + hooks.json + hooks/lib/
├── pi/                      # Pi (pi.dev) extension (gsd.cjs), package-skills/, package-agents/
├── scripts/                 # 410 build, codegen, drift-lint, test-runner, and release scripts
├── skills/                  # 73 Agent Skills bundles (skills/gsd-*/SKILL.md)
├── src/                     # TypeScript (.cts) source of truth for gsd-core/bin/lib/*.cjs
├── tests/                   # 1,906 Node test runner suites (*.test.cjs) and fixtures
└── vscode/                  # VS Code desktop & browser extension entries
```

## Directory Purposes

**`src/`:**
- Purpose: Authoritative TypeScript source (`*.cts`) for the CLI engine, installer engine, gates, state transitions, and MCP server; compiles to `gsd-core/bin/lib/*.cjs` via `npm run build:lib`.
- Contains: Domain modules, `*-command-router.cts` routers, `gate-*.cts` gate modules, plus subdirectories:
  - `src/health-diagnostic-rules/` — Modular `.planning/` health check rules
  - `src/installer-migrations/` — Numbered install-time migrations (`000-*.cts`–`011-*.cts`)
  - `src/observability/` — Structured event, logger, and secret-redaction seams
  - `src/vendor/` — `.d.cts` type declarations for vendored CJS libraries
- Key files: `src/command-routing-hub.cts`, `src/install-engine.cts`, `src/state-transition.cts`, `src/mcp-server.cts`, `src/runtime-name-policy.cts`

**`gsd-core/`:**
- Purpose: Self-contained runtime payload deployed to user config directories (`~/.claude/gsd-core/`, etc.).
- Contains: `bin/` (CLI + compiled `lib/` + `shared/` manifests), `workflows/`, `references/`, `templates/`, `contexts/`.
- Key files: `gsd-core/bin/gsd-tools.cjs`, `gsd-core/bin/lib/capability-registry.cjs`, `gsd-core/bin/shared/config-schema.manifest.json`, `gsd-core/bin/shared/exit-codes.json`

**`bin/`:**
- Purpose: Package-level npm `bin` entry points (not copied into per-runtime `gsd-core/` folders).
- Contains: `bin/install.js` (`gsd-core` installer CLI) and `bin/gsd-mcp-server.js` (`gsd-mcp-server` stdio MCP entry).

**`capabilities/`:**
- Purpose: Declarative registry of 62 feature and runtime capabilities (`capabilities/<id>/capability.json`), optional `fragments/*.md`, and `docs/`.
- Contains: 17+ runtime descriptors (`claude`, `codex`, `opencode`, `antigravity`, `cursor`, `cline`, `copilot`, `windsurf`, `trae`, `augment`, `kilo`, `kimi`, `kimi-code`, `qwen`, `hermes`, `pi`, `vscode`, `zcode`) and feature capabilities (`tdd`, `graphify`, `ai-integration`, `mempalace`, `code-review`, etc.).
- Key files: `capabilities/<id>/capability.json` (source for `scripts/gen-capability-registry.cjs`).

**`commands/`, `skills/`, `agents/`:**
- Purpose: Prompt-level user and subagent definitions written in Claude Code format and transformed per runtime during install.
- Contains:
  - `commands/gsd/*.md` — 73 slash commands (including `ns-*.md` namespace routers)
  - `skills/gsd-*/SKILL.md` — 73 skill definitions mirroring commands
  - `agents/*.md` — 65 specialized subagent definitions (e.g., `gsd-planner.md`, `gsd-executor.md`, `gsd-verifier.md`, `gsd-code-reviewer.md`)

**`hooks/`:**
- Purpose: Host lifecycle and security enforcement hooks.
- Contains: `hooks/hooks.json` (hook registration manifest), `hooks/gsd-*.js` (Node hooks), `hooks/*.sh` (shell hooks), `hooks/lib/*.js` (shared hook helpers like `hook-exit.js`, `injection-patterns.js`, `git-cmd.js`), and `hooks/managed-hooks-registry.cjs`. Built into `hooks/dist/` via `scripts/build-hooks.js`.

**`pi/`, `.opencode/`, `.kilo/`, `vscode/`, `.claude-plugin/`:**
- Purpose: Host-native plugin/extension wrappers and manifests.
- Contains: `pi/gsd.cjs` + generated `pi/package-skills/` & `pi/package-agents/`, `.opencode/plugins/gsd-core.js`, `.kilo/plugins/gsd-core.js`, `vscode/extension.js` + `vscode/browser.js`, `.claude-plugin/plugin.json` + `marketplace.json`.

**`scripts/`:**
- Purpose: Build pipeline, code generation (`gen-*.cjs`), drift/parity linters (`lint-*.cjs`), test runners (`run-tests.cjs`, `run-affected-tests.cjs`), and release tooling.
- Contains: 410 scripts orchestrating `npm run build`, `npm run regen:derived`, `npm run lint:ci`, and `npm test`.

**`eslint-rules/`:**
- Purpose: Custom ESLint rules enforcing codebase invariants (e.g., `no-adhoc-regex-escape.cjs`, `no-unconfined-path-join.cjs`, `require-registered-exit.cjs`, `no-runtime-name-literal.cjs`).

**`docs/`:**
- Purpose: Contributor and user documentation, ADRs (`docs/adr/`), generated manifests (`docs/CLI-SURFACE-MANIFEST.json`, `docs/INSTALL-MANIFEST.json`, `docs/INVENTORY-MANIFEST.json`, `docs/CONTEXT-INDEX.json`), and `docs/ARCHITECTURE.md`.

**`tests/`:**
- Purpose: Automated test suites (`*.test.cjs`) and adversarial/fixture data covering unit, CLI, installer, hook, security, and contract parity tests.

## Key File Locations

**Entry Points:**
- `bin/install.js`: `gsd-core` installer/uninstaller CLI
- `bin/gsd-mcp-server.js`: `gsd-mcp-server` stdio MCP server binary
- `gsd-core/bin/gsd-tools.cjs`: `gsd-tools` main CLI dispatcher
- `pi/gsd.cjs`: Pi extension entry
- `.opencode/plugins/gsd-core.js`: OpenCode plugin entry
- `vscode/extension.js`: VS Code desktop extension entry (`vscode/browser.js` for web)

**Configuration:**
- `package.json`: Package metadata, bin mappings, npm scripts, and dependency declarations
- `tsconfig.build.json` / `tsconfig.json`: TypeScript `.cts` → `.cjs` build and typecheck configs
- `eslint.config.mjs`: ESLint configuration wiring `eslint-rules/*.cjs`
- `stryker.config.mjs`: Mutation testing configuration
- `gsd-core/bin/shared/config-schema.manifest.json`: Authoritative `.planning/config.json` schema

**Core Logic:**
- `src/command-routing-hub.cts`: Pure-result command dispatch hub
- `src/install-engine.cts`: Layout-driven runtime artifact installer/uninstaller
- `src/state-transition.cts` / `src/state-io.cts`: `STATE.md` transaction and preservation pipeline
- `src/runtime-name-policy.cts`: Runtime ID normalization, aliases, and retired-runtime guards
- `src/runtime-config-adapter-registry.cts`: Capability-driven install plan resolver
- `src/gate-verdict.cts` / `src/gate-evaluation-scope.cts`: Workflow gate verdict and scope owners
- `src/mcp-server.cts` / `src/mcp-catalog.cts`: MCP protocol handler and resource/prompt catalog

**Testing:**
- `scripts/run-tests.cjs`: Main test runner
- `scripts/run-affected-tests.cjs`: Git-diff-scoped affected test runner
- `TESTING-STANDARDS.md` / `TEST-EXAMPLES.md`: Test authoring standards and examples

## Naming Conventions

**Files:**
- TypeScript source modules: `kebab-case.cts` in `src/` (compiled to `kebab-case.cjs` in `gsd-core/bin/lib/`)
- Command family routers: `<family>-command-router.cts` in `src/`
- Workflow gate modules: `gate-<gate-name>.cts` in `src/`
- Numbered installer migrations: `<NNN>-<slug>.cts` in `src/installer-migrations/`
- Hooks: `gsd-<purpose>.js` (or `.sh`) in `hooks/`
- Workflows & commands: `kebab-case.md` in `gsd-core/workflows/` and `commands/gsd/`
- Agents: `gsd-<role>.md` in `agents/`
- Skills: `skills/gsd-<name>/SKILL.md`
- Tests: `<subject>.test.cjs` in `tests/`

**Directories:**
- `kebab-case` across all source, capability, skill, workflow, and doc directories (e.g., `health-diagnostic-rules/`, `installer-migrations/`, `discuss-phase/modes/`).

## Where to Add New Code

**New CLI Command Family or Subcommand:**
- Domain logic: `src/<domain>.cts`
- Command router: `src/<family>-command-router.cts` (register in `HOST_COMMAND_ROUTERS` in `gsd-core/bin/gsd-tools.cjs`, or declare in `capabilities/<id>/capability.json` and run `npm run gen:capability-registry`)
- Surface & tests: Update `src/cli-surface.cts`, run `npm run build`, add `tests/<family>.test.cjs`

**New Workflow Gate:**
- Gate module: `src/gate-<name>.cts` returning `GateResult` from `src/gate-verdict.cts`
- Router wiring: `src/check-command-router.cts`
- Tests: `tests/gate-<name>.test.cjs`

**New Slash Command / Skill / Workflow:**
- Command entry: `commands/gsd/<name>.md`
- Skill bundle: `skills/gsd-<name>/SKILL.md`
- Workflow logic: `gsd-core/workflows/<name>.md` (keep within tier byte budget; split large modes into `gsd-core/workflows/<name>/modes/`)
- Sync generated rosters: `npm run regen:derived`

**New Capability or Runtime Adapter:**
- Manifest: `capabilities/<id>/capability.json` (+ optional `fragments/*.md`)
- Regenerate registry: `npm run gen:capability-registry`
- Runtime-specific conversion/paths (if runtime): `src/runtime-name-policy.cts`, `src/runtime-artifact-conversion.cts`, `src/runtime-hooks-surface.cts`

**New Hook:**
- Script: `hooks/gsd-<name>.js` using `hooks/lib/hook-exit.js` (`HOOK_ON_CRASH` declared)
- Registration: `hooks/hooks.json` and `HOOKS_TO_COPY` in `scripts/build-hooks.js`
- Build dist: `npm run build:hooks`

**New Installer Migration:**
- Migration module: `src/installer-migrations/<NNN>-<name>.cts`
- Register in: `src/installer-migrations.cts`

## Special Directories

**`gsd-core/bin/lib/`:**
- Purpose: Target output directory for `tsc -p tsconfig.build.json` (`src/*.cts` → `*.cjs`), plus committed generated registries (`capability-registry.cjs`, `command-names.generated.cjs`, `exit-code-registry.cjs`, `loop-host-contract.cjs`, `package-identity.cjs`) and `vendor/`.
- Generated: Yes (compiled `.cjs` files from `src/*.cts` + `gen-*.cjs` registries).
- Committed: Mixed — compiled `src/*.cts` outputs are gitignored; `vendor/` and `gen-*.cjs` outputs are committed.

**`hooks/dist/`:**
- Purpose: Validated copy of shippable hooks produced by `scripts/build-hooks.js`.
- Generated: Yes (`npm run build:hooks`).
- Committed: No (gitignored).

**`pi/package-skills/` and `pi/package-agents/`:**
- Purpose: Pi-formatted skills and agents generated from `skills/` and `agents/` for the Pi package.
- Generated: Yes (`npm run gen:pi-package-skills`).
- Committed: Yes.

**`.planning/`:**
- Purpose: GSD planning artifacts for the `gsd-core` repository itself (`codebase/`, phases, state).
- Generated: Maintained by GSD workflows.
- Committed: Per repo `.gitignore` / `commit_docs` config.

---

*Structure analysis: 2026-12-28*
