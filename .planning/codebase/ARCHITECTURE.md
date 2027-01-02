---
last_mapped_commit: f75f491cbc0c315ee4d16176e8e4e5f956ecacd5
last_mapped_at: 2026-12-28
---
<!-- refreshed: 2026-12-28 -->
# Architecture

**Analysis Date:** 2026-12-28

## System Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                         HOST AI RUNTIMES & SURFACES                     │
├──────────────────┬──────────────────┬──────────────────┬────────────────┤
│ Slash Commands & │ Hook Adapters    │ Programmatic     │ Companion MCP  │
│ Agent Skills     │                  │ Extensions       │ Server         │
│ `commands/gsd/`  │ `hooks/`         │ `pi/gsd.cjs`     │ `bin/gsd-mcp-  │
│ `skills/`        │ `hooks/hooks.json│ `.opencode/`     │  server.js`    │
│ `agents/`        │ `hooks/lib/`     │ `vscode/`        │ `src/mcp-      │
│                  │                  │                  │  server.cts`   │
└────────┬─────────┴────────┬─────────┴────────┬─────────┴────────┬───────┘
         │                  │                  │                  │
         ▼                  ▼                  ▼                  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                      WORKFLOW & ORCHESTRATION LAYER                     │
│  `gsd-core/workflows/*.md`  |  `gsd-core/references/*.md`               │
│  `capabilities/*/capability.json` + `fragments/`                        │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        CLI & ENGINE LAYER (CJS)                         │
│  Entry: `gsd-core/bin/gsd-tools.cjs` (lazy-requires `gsd-core/bin/lib/`)│
│  TS Sources: `src/*.cts` ──(tsc)──► `gsd-core/bin/lib/*.cjs`            │
│  Dispatch: `src/command-routing-hub.cts` + `*-command-router.cts`       │
│  Installer: `bin/install.js` + `src/install-engine.cts`                 │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                  FILE-BASED STATE & GIT REPOSITORY                      │
│  `.planning/` (`STATE.md`, `ROADMAP.md`, `REQUIREMENTS.md`, `phases/`,  │
│  `config.json`, `codebase/`) + host config dirs (`~/.claude/`, etc.)    │
└─────────────────────────────────────────────────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | File |
|-----------|----------------|------|
| CLI Engine Entry | Single-process CLI dispatcher, global flag parsing (`--json-errors`, `--exit-contract`), workstream/root resolution, capability & host family routing | `gsd-core/bin/gsd-tools.cjs` |
| Command Routing Hub | Pure-result, no-throw CJS dispatch with closed error taxonomy (`UnknownCommand`, `InvalidArgs`, `HandlerRefusal`, `HandlerFailure`, `VerificationStatusInvalid`, `LockUnavailable`) | `src/command-routing-hub.cts` |
| Installer & Engine | Multi-runtime deployment, path/command rewriting, manifest tracking, migrations, patch backup, and uninstall across 16 CLI runtimes | `bin/install.js`, `src/install-engine.cts` |
| Runtime Policy & Adapters | Runtime alias resolution, retired-runtime guards, and capability-driven install surface/hook surface selection | `src/runtime-name-policy.cts`, `src/runtime-config-adapter-registry.cts` |
| Capability Registry | Role-partitioned registry of 62 feature and runtime capabilities, config schemas, workflow fragment injections, and command families | `capabilities/*/capability.json`, `gsd-core/bin/lib/capability-registry.cjs` |
| State Transition & IO | Locked `.planning/` mutations, frontmatter-from-body re-derivation, `FIELD_CLASSIFICATION` preservation policies, and `StateTransaction` tracking | `src/state-transition.cts`, `src/state-io.cts`, `src/planning-workspace.cts` |
| Check & Gate Modules | Pure verdict-returning workflow gates (`GateResult`: `GateVerdict` or `GateUsageFailure`) and single-owner evaluation scope resolution | `src/gate-*.cts`, `src/check-command-router.cts`, `src/gate-evaluation-scope.cts` |
| Companion MCP Server | Stdio JSON-RPC 2.0 server exposing `gsd_invoke_command`, `gsd_read_state`, `gsd_write_state`, resources, and prompts | `bin/gsd-mcp-server.js`, `src/mcp-server.cts`, `src/mcp-catalog.cts` |
| Host Extensions & Plugins | Subprocess-reuse adapters translating host events/commands to `gsd-tools.cjs` and `hooks/*.js` | `pi/gsd.cjs`, `.opencode/plugins/gsd-core.js`, `.kilo/plugins/gsd-core.js`, `vscode/extension.js` |
| Lifecycle & Security Hooks | Stdin/stdout JSON hooks for session bootstrap, secret/read/write guards, injection scanning, worktree isolation, and context monitoring | `hooks/*.js`, `hooks/lib/*.js`, `hooks/hooks.json` |
| Workflow & Agent Prompts | Thin orchestrator markdown workflows, specialized subagent definitions, shared references, and artifact templates | `commands/gsd/*.md`, `skills/*/SKILL.md`, `gsd-core/workflows/*.md`, `agents/*.md` |

## Pattern Overview

**Overall:** Meta-prompting Orchestrator + Build-at-Publish CJS Engine + Capability-Driven Multi-Runtime Adapter

**Key Characteristics:**
- **Build-at-publish TypeScript (`ADR-457`):** Source modules live in `src/*.cts` and compile via `tsconfig.build.json` (`module: nodenext`, `target: ES2022`) into `gsd-core/bin/lib/*.cjs` (most `.cjs` files in `gsd-core/bin/lib/` are gitignored build artifacts, while generated registries and vendored libraries are committed).
- **Thin Orchestrators, Fresh Subagent Contexts:** Workflow markdown files (`gsd-core/workflows/*.md`) stay lightweight by loading state via `gsd-tools.cjs init <workflow>`, spawning specialized agents (`agents/*.md`) with clean context windows, and writing results back to `.planning/`.
- **Subprocess-Reuse Host Integration:** Programmatic host extensions (`pi/gsd.cjs`, `.opencode/plugins/gsd-core.js`, `vscode/extension.js`) and the MCP server (`src/mcp-server.cts`) delegate command execution to `gsd-tools.cjs` via `dispatchGsdCommand` (`src/shell-command-projection.cts`) and spawn `hooks/*.js` as child processes rather than re-implementing engine logic.
- **File-Based Durable State:** All project state is persisted as human-readable Markdown and JSON under `.planning/` (`STATE.md`, `ROADMAP.md`, `REQUIREMENTS.md`, `config.json`, `phases/`), guarded by lockfiles (`src/planning-workspace.cts`) and atomic writes.
- **Enforcement by Construction:** Architectural invariants (no ad-hoc regex escaping, no unbounded spawns, no raw `STATE.md` writes, no retired runtime names, no ungrounded path joins) are enforced at lint/CI time via 45+ custom ESLint rules in `eslint-rules/*.cjs` and drift linters in `scripts/lint-*.cjs`.

## Layers

**1. Prompt & Skill Surface Layer:**
- Purpose: User-facing entry points (`/gsd-*` commands, agent skills, and two-stage `gsd-ns-*` namespace routers) and specialized subagent personas.
- Location: `commands/gsd/`, `skills/`, `agents/`, `pi/package-skills/`, `pi/package-agents/`
- Contains: Markdown files with YAML frontmatter (`name`, `description`, `allowed-tools`, `tools`, `color`).
- Depends on: `gsd-core/workflows/*.md`, `gsd-core/references/*.md`, `gsd-core/templates/`
- Used by: Host AI runtimes after installation/rewriting by `bin/install.js`.

**2. Orchestration & Capability Layer:**
- Purpose: Step-by-step phase lifecycle orchestration, shared reference knowledge, and declarative feature/runtime capability manifests.
- Location: `gsd-core/workflows/`, `gsd-core/references/`, `gsd-core/templates/`, `gsd-core/contexts/`, `capabilities/`
- Contains: Fragmented workflow Markdown (`<!-- gsd:section -->`), mode-split sub-workflows (e.g., `gsd-core/workflows/discuss-phase/modes/`), capability descriptors (`capability.json`), and prompt fragments (`fragments/*.md`).
- Depends on: `gsd-core/bin/gsd-tools.cjs` for state, init, query, and check gates.
- Used by: Command/skill entry points and spawned subagents.

**3. Hook & Runtime Adapter Layer:**
- Purpose: Intercept host lifecycle events (`SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop`, `PreCompact`, `FileChanged`) and bridge host-specific APIs (OpenCode, Kilo, Pi, VS Code, Cursor, Windsurf, Antigravity) to GSD's core engine.
- Location: `hooks/`, `hooks/lib/`, `pi/`, `.opencode/`, `.kilo/`, `vscode/`
- Contains: Pure Node.js hook scripts, shared hook utilities (`hooks/lib/hook-exit.js`, `hooks/lib/injection-patterns.js`), shell helpers (`hooks/*.sh`), and host plugins.
- Depends on: `gsd-core/bin/gsd-tools.cjs` and selected `gsd-core/bin/lib/*.cjs` modules (`runtime-name-policy.cjs`, `capability-registry.cjs`, `shell-command-projection.cjs`).
- Used by: Host AI runtimes at runtime.

**4. CLI, Routing & Domain Engine Layer:**
- Purpose: Deterministic state management, roadmap/phase CRUD, verification gates, git/worktree operations, research caching, and multi-runtime installation.
- Location: `gsd-core/bin/gsd-tools.cjs`, `bin/install.js`, `bin/gsd-mcp-server.js`, `src/*.cts`, `gsd-core/bin/lib/*.cjs`
- Contains: TypeScript `.cts` modules compiled to `.cjs`, family routers (`*-command-router.cts`), gate modules (`gate-*.cts`), installer migrations (`src/installer-migrations/*.cts`), and health rules (`src/health-diagnostic-rules/*.cts`).
- Depends on: Node.js `>=24.0.0` built-ins (`node:fs`, `node:path`, `node:child_process`), vendored CJS libraries (`gsd-core/bin/lib/vendor/`), and `@anthropic-ai/claude-agent-sdk` / `ws`.
- Used by: Workflows, hooks, host extensions, MCP clients, and users.

## Data Flow

### Primary Request Path (CLI Command Execution)

1. Entry point `gsd-core/bin/gsd-tools.cjs` invokes `runMain(() => main(processStartedAt))` (`gsd-core/bin/gsd-tools.cjs:6697-6701`).
2. `main()` (`gsd-core/bin/gsd-tools.cjs:6202`) extracts `--` passthrough tokens, splices position-independent global flags (`--json-errors`, `--exit-contract=<v>`), handles `run-with-timeout`, resolves project root (`src/project-root.cts`) and active workstream (`src/active-workstream-store.cts`), and enforces CLI skew/surface checks (`src/cli-skew-check.cts`, `src/cli-surface.cts`).
3. `runCommand()` (`gsd-core/bin/gsd-tools.cjs:6653`) dispatches the command in priority order:
   - First-party capability families via `dispatchCapabilityCommand` against `gsd-core/bin/lib/capability-registry.cjs`.
   - Installed third-party overlay capabilities via `dispatchOverlayCapabilityCommand` (consent-gated via ledger and path-confined to the capability install root).
   - Core host command families via `dispatchHostCommand` (`HOST_COMMAND_ROUTERS`) into `*-command-router.cts`, which delegate to `createHub()` in `src/command-routing-hub.cts`.
4. Domain modules read/mutate `.planning/` files through `src/io.cts`, `src/state-io.cts`, `src/state-transition.cts`, and `src/planning-workspace.cts`, writing JSON or `--raw`/`--pick` output to `stdout` and exiting via `ExitError` (`src/cli-exit.cts`).

### Installer & Runtime Adaptation Flow

1. `bin/install.js` (delegating orchestration to `src/install-engine.cts`) resolves target runtime(s) and scope (`global` vs `local`) via `src/install-scope.cts` and `src/runtime-homes.cts`.
2. `src/runtime-config-adapter-registry.cts` reads `capabilities/<id>/capability.json` via `gsd-core/bin/lib/capability-registry.cjs` to produce an `InstallPlan` (`installSurface`, `writesSharedSettings`, `finishPermissionWriter`, `hooksSurface`, `sandboxTier`).
3. `src/install-file-plan.cts` computes deterministic file copies from package sources, `src/workflow-fragments.cts` strips/composes `<!-- gsd:section -->` markers, and `src/runtime-artifact-conversion.cts` rewrites tool names, `~/.claude/` paths, and `/gsd:<cmd>` slash forms for the target host.
4. `src/installer-migrations.cts` runs numbered migrations (`src/installer-migrations/000-*.cts` through `011-*.cts`), `src/install-engine.cts` writes files through `src/install-fs-adapter.cts` (`installFs()`), and `writeManifest()` records `gsd-file-manifest.json` alongside `gsd-local-patches/` backups.

### Phase Orchestration & Verification Flow

1. User invokes `/gsd-discuss-phase`, `/gsd-plan-phase`, `/gsd-execute-phase`, or `/gsd-verify-work` via a host command/skill.
2. Workflow loads project/phase context with `gsd-tools.cjs init <workflow>` (`src/init.cts`) and resolves agent models via `src/model-resolver.cts` / `src/model-profiles.cts`.
3. Orchestrator spawns specialized subagents (`agents/gsd-phase-researcher.md`, `agents/gsd-planner.md`, `agents/gsd-plan-checker.md`, `agents/gsd-executor.md`, `agents/gsd-verifier.md`) in dependency waves.
4. Gates (`src/gate-*.cts`) validate research package legitimacy (`src/package-legitimacy.cts`), decision coverage, TDD evidence, evaluation scope (`src/gate-evaluation-scope.cts`), and codebase/schema drift (`src/drift.cts`, `src/gate-codebase-drift.cts`) before committing artifacts to `.planning/`.

**State Management:**
- Authoritative project state lives in `.planning/STATE.md` (body is authoritative; YAML frontmatter is re-derived on every save via `syncStateFrontmatter` and `applyStatePreservation` in `src/state-transition.cts` using `StateTransaction`).
- Concurrent wave commits serialize `.planning/` writes using lockfiles in `src/planning-workspace.cts`.

## Key Abstractions

**Command Routing Hub (`src/command-routing-hub.cts`):**
- Purpose: Centralizes CJS command-family dispatch with a closed `ERROR_KINDS` taxonomy (`UnknownCommand`, `InvalidArgs`, `HandlerRefusal`, `HandlerFailure`, `VerificationStatusInvalid`, `LockUnavailable`).
- Examples: `src/state-command-router.cts`, `src/phase-command-router.cts`, `src/check-command-router.cts`, `src/roadmap-command-router.cts`
- Pattern: Pure-result `hub.dispatch()` catches ordinary exceptions and re-throws only `ExitError` (`src/cli-exit.cts`) so `runMain()` handles process termination.

**Capability Descriptor & Registry (`capabilities/*/capability.json`, `gsd-core/bin/lib/capability-registry.cjs`):**
- Purpose: Single source of truth for both feature capabilities (e.g., `ai-integration`, `graphify`, `tdd`, `mempalace`) and runtime host capabilities (e.g., `claude`, `codex`, `opencode`, `antigravity`, `vscode`).
- Examples: `capabilities/antigravity/capability.json`, `capabilities/claude-orchestration/capability.json`, `src/capability-loader.cts`
- Pattern: Declarative JSON manifests compiled by `scripts/gen-capability-registry.cjs` into a frozen CJS registry.

**Gate Verdict (`src/gate-verdict.cts`, `src/gate-*.cts`):**
- Purpose: Standardizes every `gsd-tools check <gate>` result into a typed `GateResult` (`GateVerdict` with `outcome`, `block`, frozen ordered `payload`, or `GateUsageFailure`).
- Examples: `src/gate-evaluation-scope.cts`, `src/gate-decision-coverage-plan.cts`, `src/gate-codebase-drift.cts`
- Pattern: Single-owner verdict modules; routers translate `GateResult` to CLI output without embedding policy logic.

**Injectable FS & CLI Test Seams (`src/install-fs-adapter.cts`, `gsd-core/bin/lib/in-process-cli.cjs`):**
- Purpose: Allow full installer runs and `gsd-tools.cjs` CLI invocations in-process without real destination disk I/O or subprocess spawn overhead.
- Examples: `withInstallFs()` in `src/install-engine.cts`, `runCli()` / `runCliSync()` in `gsd-core/bin/gsd-tools.cjs`
- Pattern: Ambient synchronous adapter swap / stream-capturing harness.

## Entry Points

**CLI Engine (`gsd-tools`):**
- Location: `gsd-core/bin/gsd-tools.cjs`
- Triggers: Invoked by workflows, hooks, host extensions, and users (`node gsd-core/bin/gsd-tools.cjs <cmd>` or `gsd-tools` bin).
- Responsibilities: Global flag parsing, root/workstream resolution, command dispatch, and JSON/raw output formatting.

**Installer (`gsd-core`):**
- Location: `bin/install.js`
- Triggers: `npx @opengsd/gsd-core` or `gsd-core` bin (`--global`, `--local`, `--uninstall`, runtime flags).
- Responsibilities: Interactive/flag-driven runtime selection, orchestrating `src/install-engine.cts`, settings/hook registration, and manifest writing.

**Companion MCP Server (`gsd-mcp-server`):**
- Location: `bin/gsd-mcp-server.js` → `src/mcp-server.cts`
- Triggers: Spawned over stdio by MCP-capable hosts (`npx gsd-mcp-server`, `--no-prompts`).
- Responsibilities: JSON-RPC 2.0 loop exposing `gsd_invoke_command`, `gsd_read_state`, `gsd_write_state`, resources, and prompts.

**Host-Native Extensions:**
- Location: `.opencode/plugins/gsd-core.js`, `.kilo/plugins/gsd-core.js`, `pi/gsd.cjs`, `vscode/extension.js`, `vscode/browser.js`
- Triggers: Loaded by OpenCode, Kilo, Pi (`pi.dev`), or VS Code extension host.
- Responsibilities: Register commands/tools/chat participants (`@gsd`) and bridge host lifecycle events to `gsd-tools.cjs` and `hooks/*.js`.

**Lifecycle & Guard Hooks:**
- Location: `hooks/hooks.json` → `hooks/gsd-*.js`, `hooks/*.sh`
- Triggers: Host tool/session events (`SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop`, `PreCompact`, `FileChanged`).
- Responsibilities: Enforce read/write/secret/worktree/isolation guards, inject canonical paths, check updates, and monitor context usage.

## Architectural Constraints

- **Threading / Concurrency:** Single-threaded Node.js (`>=24.0.0`) event loop for CLI and MCP; parallelism occurs across spawned subagents and wave tasks, with `.planning/STATE.md` writes serialized by lockfiles in `src/planning-workspace.cts`.
- **Global State & Ambient Seams:**
  - `src/install-fs-adapter.cts` holds an ambient `installFs()` pointer swapped synchronously via `withInstallFs()`.
  - `src/cli-exit.cts` and `src/io.cts` hold process-level exit-contract version and `--json-errors` mode flags (reset between `runCli()` in-process calls).
  - `src/mcp-server.cts` caches `cachedServerVersion` and `cachedCatalog` once per process.
- **Lazy Loading for Startup Latency:** `gsd-core/bin/gsd-tools.cjs` lazy-requires domain modules inside handlers rather than eagerly at top-level so individual commands load ~32 modules instead of ~220.
- **Retired Runtime Guardrails:** `src/runtime-name-policy.cts` (`RETIRED_RUNTIME_DETAILS`) and `scripts/lint-retired-runtime-name.cjs` must remain in sync; retired IDs (e.g., `gemini`) throw `RetiredRuntimeError` rather than falling back to Claude Code defaults.
- **Overlay Confinement:** Third-party capability routers in `gsd-core/bin/gsd-tools.cjs` (`dispatchOverlayCapabilityCommand`) must be synchronous, consent-committed in the capability ledger, and confined to the capability's install root via `realpath` containment.

## Anti-Patterns

### Calling `createHub()` Without a Family Registry

**What happens:** Calling `commandRoutingHub.createHub()` with no arguments (as early host integrations did) causes every dispatch to return `UnknownCommand`.
**Why it's wrong:** No single monolithic hub factory exists in `gsd-core`; each `*-command-router.cts` builds a single-family hub for its own commands.
**Do this instead:** Out-of-process or host-level dispatchers (`pi/gsd.cjs`, `vscode/extension.js`, `src/mcp-server.cts`) must route through `dispatchGsdCommand` in `src/shell-command-projection.cts`.

### Direct Unvalidated `STATE.md` or Frontmatter Writes

**What happens:** Mutating `.planning/STATE.md` frontmatter directly or writing without re-deriving from the body causes frontmatter/body drift and breaks `updated` change reporting.
**Why it's wrong:** The `STATE.md` body is authoritative; `FIELD_CLASSIFICATION` policies govern what survives a write.
**Do this instead:** Route all `STATE.md` mutations through `openStateTransaction()` and `applyStatePreservation()` in `src/state-transition.cts` (enforced by `scripts/raw-state-write-guard.cjs`).

### Eager `@`-Importing Conditional Workflow References

**What happens:** Placing `@gsd-core/references/...` inside conditional prose blocks of `gsd-core/workflows/*.md` or `agents/*.md`.
**Why it's wrong:** Host runtimes resolve `@`-imports eagerly regardless of surrounding conditions, bloating context windows and violating workflow byte budgets (`tests/workflow-size-budget.test.cjs`).
**Do this instead:** Reference mode-specific or MVP-only docs by plain path and instruct the agent to `Read` them lazily only when that branch is active (e.g., `gsd-core/workflows/discuss-phase/modes/`).

### Bare `process.exit()` in Enforcement Hooks

**What happens:** Calling `process.exit(N)` directly inside `hooks/gsd-*.js`.
**Why it's wrong:** Hides whether the hook fails open (`ALLOW`) or fails closed (`DENY`) on unexpected errors.
**Do this instead:** Declare `HOOK_ON_CRASH` (`ALLOW` or `DENY`) and exit through `allow()`, `deny()`, or `crash()` in `hooks/lib/hook-exit.js`.

## Error Handling

**Strategy:** Typed result unions inside command hubs (`ERROR_KINDS`), explicit `ERROR_REASON` codes + `ExitError` at the CLI boundary (`src/cli-exit.cts`), and declared `HOOK_ON_CRASH` policies in hooks (`hooks/lib/hook-exit.js`).

**Patterns:**
- CLI errors call `error(message, reason)` (`src/io.cts`), which emits either `"Error: ..."` or structured JSON `{ ok: false, reason, message }` when `--json-errors` / `GSD_JSON_ERRORS=1` is set, then throws `ExitError` caught only by `runMain()`.
- Gate modules return `GateResult` (`GateVerdict` | `GateUsageFailure`) without throwing; `check-command-router.cts` formats the verdict and sets exit status.
- Advisory hooks wrap execution in `try/catch` and exit `0` silently so host sessions are never disrupted.

## Cross-Cutting Concerns

**Logging:** Structured observability events (`src/observability/event.cts`, `src/observability/logger.cts`) with automatic secret redaction (`src/observability/redaction.cts`).
**Validation:** Schema-driven config validation (`src/config-schema.cts`, `gsd-core/bin/shared/config-schema.manifest.json`), path-containment (`src/security.cts` `tryWithinRoot` / `tryWithinRootLexical`), and frontmatter fence-aware parsing (`src/frontmatter-fence.cts`, `src/markdown-sectionizer.cts`).
**Authentication & Trust:** No user auth server; third-party capability trust is enforced via consent ledgers (`src/capability-consent.cts`, `src/capability-ledger.cts`, `src/capability-trust.cts`), and supply-chain safety is enforced via `src/package-legitimacy.cts` and `hooks/gsd-secret-read-guard.js`.

---

*Architecture analysis: 2026-12-28*
