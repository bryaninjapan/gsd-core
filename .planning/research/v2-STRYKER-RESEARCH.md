# Technical Research: Node.js Stryker Mutation Testing on Windows + TypeScript (`.cts`) + CommonJS (`node --test`)

**Date:** 2026-12-29  
**Context:** Milestone v2.0 candidate requirement — Mutation Testing gate for `src/dispatch-*.cts` (`@stryker-mutator/core`).

## Key Findings

1. **Test Runner Choice (`command` runner required)**:
   - Stryker does not ship a first-party plugin for Node.js's built-in `node --test` runner (community plugins like `siryn-node-test` target ESM, whereas `gsd-core` compiles `.cts` -> `.cjs` CommonJS).
   - Therefore, Stryker must use `"testRunner": "command"` with `"commandRunner": { "command": "node --test tests/dispatch-*.test.cjs" }`.

2. **Build Step (`buildCommand`)**:
   - Because `node --test` executes compiled `gsd-core/bin/lib/dispatch-*.cjs` rather than raw `.cts`, Stryker MUST run `"buildCommand": "npm run build:lib"` inside its sandboxed copy for each mutated source batch.
   - Note on `.cts` extension: `@stryker-mutator/core` supports TypeScript AST mutation via `@stryker-mutator/typescript-checker` (or JS/TS instrumenter) on `.ts`/`.cts` — verify during Phase implementation whether `.cts` is matched by default or needs explicit `mutate: ["src/dispatch-contract.cts", "src/dispatch-loop.cts", "src/dispatch-verify.cts", "src/dispatch-lane.cts"]` + `disableTypeChecks` / `tsconfigFile: "tsconfig.build.json"`.

3. **Performance & Scoping on Windows**:
   - Because the `command` runner spawns `npm run build:lib` + `node --test` per mutant, mutating the entire repo is prohibitively slow.
   - **Recommended Gate Design**: Scope `mutate` strictly to critical dispatch files (`src/dispatch-contract.cts`, `src/dispatch-loop.cts`, `src/dispatch-verify.cts`, `src/dispatch-lane.cts`) or `--mutate <changed-files>` on completion gate only (not per-round), with `"concurrency": 2–4` and a minimum mutation score threshold (e.g., `thresholds.break: 60` or `70` initially).

4. **Upstream PR Hygiene**:
   - Keep `stryker.config.json` / `@stryker-mutator/core` devDependency decision explicit so it either lives cleanly in `package.json` (if intended for upstream) or runs via `npx` / local config without polluting `src/`.

## Sources
- Stryker Mutator docs & command runner configuration (`stryker-mutator.io`, `context7.com`)
- Node.js native test runner (`node --test`) + TypeScript CommonJS `buildCommand` pattern on Windows (`github.com/stryker-mutator`)
