---
last_mapped_commit: f75f491cbc0c315ee4d16176e8e4e5f956ecacd5
last_mapped_at: 2026-12-28
---
# External Integrations

**Analysis Date:** 2026-12-28

## APIs & External Services

**Web Search:**
- Brave Search API (`https://api.search.brave.com/res/v1/web/search`) - Powers `cmdWebsearch` in `src/commands.cts` (`redirect: 'manual'` to prevent token leakage across redirects)
  - SDK/Client: Built-in `fetch` (`src/commands.cts`)
  - Auth: `BRAVE_API_KEY` environment variable (`X-Subscription-Token` header)

**Package Registries & Update Checks:**
- npm Registry (`https://registry.npmjs.org/<name>`, `https://api.npmjs.org/downloads/point/last-week/<name>`) - Package legitimacy/metadata verification in `src/package-legitimacy.cts` and latest-version checks via `execNpm` (`npm view @opengsd/gsd-core version`) in `gsd-core/bin/check-latest-version.cjs` and `hooks/gsd-check-update-worker.js`
  - SDK/Client: Built-in `node:https` (`https.get` in `src/package-legitimacy.cts`) and `npm` CLI subprocess
  - Auth: Public read-only endpoints; publishing uses npm trusted publishing / CI release workflow (`.github/workflows/release.yml`)
- PyPI (`https://pypi.org/pypi/<name>/json`) & crates.io (`https://crates.io/api/v1/crates/<name>`) - Package legitimacy verification in `src/package-legitimacy.cts`
  - SDK/Client: Built-in `node:https` (`https.get`)
  - Auth: None (public read-only APIs)

**Remote Capability Sources:**
- HTTPS Tarballs & Git Repositories (`https://`, `ssh://`, `git://`, `git+`) - Fetching external capability bundles in `src/capability-source.cts` with SSRF pre-transport host validation (`assertFetchableUrl` blocks loopback, link-local, metadata, and non-`https` URLs for tarballs)
  - SDK/Client: Built-in `node:https` (`https.get`) and `git` CLI

**AI Coding Agent Hosts & Local LLM Runtimes:**
- Multi-host agent integration via `capabilities/*/capability.json` and `src/host-integration-adapters/` supporting: Claude Code (`.claude-plugin/plugin.json`), OpenCode (`.opencode/plugins/gsd-core.js`, `.opencode/plugins/gsd-statusline/tui.tsx`), Pi (`pi/gsd.cjs`), VS Code (`vscode/package.json`), Antigravity (`hooks/gsd-antigravity-adapter.js`), Cursor (`hooks/gsd-cursor-*.js`), Windsurf (`hooks/gsd-windsurf-*.js`), Codex, Cline, GitHub Copilot, Augment, CodeBuddy, Hermes, Kilo (`.kilo/plugins/gsd-core.js`), Kimi, Kimi Code, Qwen, Trae, and ZCode
- Companion MCP Server (`bin/gsd-mcp-server.js`, `src/mcp-server.cts`) - Stdio JSON-RPC 2.0 interface for any MCP-capable host
- Local OpenAI-compatible HTTP model servers (used as `/gsd-review` reviewer lanes in `capabilities/`):
  - Ollama (`http://localhost:11434`, `capabilities/ollama/capability.json`)
  - LM Studio (`http://localhost:1234`, `capabilities/lm-studio/capability.json`)
  - llama.cpp (`http://localhost:8080`, `capabilities/llama-cpp/capability.json`)
- External AI/Knowledge integrations declared in `capabilities/`: CodeRabbit (`.coderabbit.yaml`, `capabilities/coderabbit/capability.json`), Graphify (`capabilities/graphify/capability.json`, `hooks/gsd-graphify-update.sh`), and MemPalace (`capabilities/mempalace/capability.json`)

## Data Storage

**Databases:**
- None (file-based state management only)

**File Storage:**
- Local filesystem only — project state, plans, roadmaps, and codebase maps stored under `.planning/` (`src/state-io.cts`), update-check cache files written by `hooks/gsd-check-update-worker.js`

**Caching:**
- Node.js V8 on-disk compile cache (`node:module` `enableCompileCache?.()` in `hooks/gsd-check-update-worker.js`)
- Local ESLint cache (`node_modules/.cache/eslint/`), TypeScript incremental build info (`tsconfig.build.tsbuildinfo`), and Stryker incremental cache

## Authentication & Identity

**Auth Provider:**
- None (CLI/plugin tool operating in local user/host environments)
  - Implementation: API keys and CI tokens are passed via environment variables (`BRAVE_API_KEY`, `GITHUB_TOKEN`, `GSD_BOT_PR_TOKEN`, `DISCORD_CHANGELOG_WEBHOOK`)

## Monitoring & Observability

**Error Tracking:**
- None (errors surfaced via structured JSON/exit codes through `scripts/lib/cli-exit.cjs` and `src/observability/`)

**Logs:**
- Stdout/stderr structured JSON or plain CLI output; hook execution diagnostics and statusline rendering (`hooks/gsd-statusline.js`)

## CI/CD & Deployment

**Hosting:**
- npm Registry (`@opengsd/gsd-core` via `.github/workflows/release.yml`)
- GitHub Releases (`open-gsd/gsd-core`)
- Mintlify Documentation Site (`docs.opengsd.net` exported via `scripts/export-docs-site.cjs`)

**CI Pipeline:**
- GitHub Actions (`.github/workflows/`):
  - `test.yml` - Multi-OS/sharded unit, integration, security, install, slow, QA, coverage, and static lint gates
  - `security-scan.yml` - Secret and base64 scanning on PRs
  - `mutation.yml` - PR-scoped Stryker mutation testing
  - `release.yml` - Version validation, RC/finalize/hotfix release automation, and npm publish
  - `discord-changelog.yml` - Automated release summary posting to Discord
  - PR governance workflows (`auto-backmerge.yml`, `changeset-required.yml`, `docs-required.yml`, `install-smoke.yml`, `dependabot-auto-merge.yml`, `dependabot-vendor-refresh.yml`)
- CodeRabbit (`.coderabbit.yaml`) - Automated PR review configuration

## Environment Configuration

**Required env vars:**
- `BRAVE_API_KEY` - Optional at runtime; enables `cmdWebsearch` in `src/commands.cts` (gracefully skips if unset)
- `GSD_WEBSEARCH_TIMEOUT_MS` - Optional timeout override for Brave Search requests (default `10000` ms)
- `GSD_HOOK_RUNTIME` - Optional Node runtime override for `.opencode/plugins/gsd-statusline/tui.tsx`
- `DISCORD_CHANGELOG_WEBHOOK` / `DISCORD_WEBHOOK_URL` - CI-only secret for `.github/workflows/discord-changelog.yml` and `scripts/release-notes/discord-release-summary.cjs`
- `GITHUB_TOKEN` / `GSD_BOT_PR_TOKEN` - CI-only secrets in `.github/workflows/*.yml` for GitHub API, release creation, and back-merge PRs

**Secrets location:**
- GitHub Actions Repository Secrets (for CI/CD) and local user shell environment (for `BRAVE_API_KEY`)

## Webhooks & Callbacks

**Incoming:**
- None

**Outgoing:**
- Discord Webhook (`POST` to `DISCORD_WEBHOOK_URL` in `scripts/release-notes/discord-release-summary.cjs`, triggered on GitHub `release: published` via `.github/workflows/discord-changelog.yml`)

---

*Integration audit: 2026-12-28*
