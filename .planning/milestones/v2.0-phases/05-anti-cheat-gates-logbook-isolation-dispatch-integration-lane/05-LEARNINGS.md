---
phase: 05-anti-cheat-gates-logbook-isolation-dispatch-integration-lane
extracted_at: "2026-12-29T20:10:00Z"
artifacts_read:
  - 05-CONTEXT.md
  - 05-01-PLAN.md
  - 05-02-PLAN.md
  - 05-03-PLAN.md
  - 05-SUMMARY.md
  - 05-VERIFICATION.md
  - 05-REVIEW.md
  - STATE.md
  - STRYKER-BASELINE-ADVICE-V2.md
  - STRYKER-ROUND3-ADVICE.md
  - LANE-AUDIT-ADVICE.md
  - VERIFY-v3-phase5-fix.md
missing_artifacts:
  - 05-UAT.md
---

# Phase 5 Learnings: Anti-Cheat Gates, Logbook Isolation & Dispatch Integration Lane

## 1. Decisions

- **Per-module Stryker split + OS-aware execution**: Split `stryker.dispatch.config.mjs` by `DISPATCH_MODULE=contract|loop|verify|lane` with `concurrency` 6 on macOS and 2 on Windows, and stopped running Stryker on Windows (`node --test` + `eslint` only on Windows; Mac mini M4 runs mutation verification).
  - **Why**: Running all 4 modules together on Windows stalled >100m with lingering processes, whereas Mac runs `contract`/`loop`/`verify` in seconds.
  - **Source**: `05-01-PLAN.md`, `STRYKER-BASELINE-ADVICE-V2.md`, `05-SUMMARY.md`
- **Ratchet floor for orchestration module (`lane`) without lowering pure-logic `break: 80`**: Kept `thresholds.break: 80` for `contract` (80.32%), `loop` (84.17%), and `verify` (81.38%), while setting `break: 65` exclusively for `lane` (65.13%) and deferring the remaining `lane` gap to `v2.1` (`GATE-01` marked `Partial`).
  - **Why**: Pure-logic modules reached ≥80% cleanly; `lane` is an orchestration/subprocess layer where remaining survivors are dominated by prompt prose literals, Windows `taskkill` branches, and heavy controller/watchdog wiring.
  - **Source**: `LANE-AUDIT-ADVICE.md`, `stryker.dispatch.config.mjs`, `REQUIREMENTS.md`, `VERIFY-v3-phase5-fix.md`
- **Fail-closed `cfg.model` calibration + controller-only logbook**: Wired `verifyCalibratedModel(repoRoot, cfg.model ?? '')` into `runDispatchLoopController` (failing closed when model is unset, missing, mismatched, failed, or expired), excluded `skipCalibrationForTest` from CLI flags, and protected `DISPATCH-LOGBOOK.jsonl` inside `collectExtraProtectedPaths` with half-line tail validation (`validateLogbookTail`).
  - **Why**: Prevents silent calibration bypasses when `review.models.opencode` is omitted and prevents workers from tampering with `--force` audit trails.
  - **Source**: `05-02-PLAN.md`, `05-SUMMARY.md`, `VERIFY-v3-phase5-fix.md`
- **1:1 `REQUIREMENTS.md` definition-line contract + `W1` CI waiver to v2.1**: Restricted `extractActiveRequirementIds` in `src/dispatch/integration-lane.cts` to leading `**REQ-ID**` bullets / table first columns, and deferred `ubuntu-latest` CI `test.yml` (`HTTP 404` on fork default branch) to `v2.1` as first trigger item with `$0` spending budget confirmed.
  - **Why**: Avoided scraping example IDs (`WR-01`, `IN-01`, `LOOP-03`) out of requirement prose while keeping v2.0 verification honest.
  - **Source**: `05-03-PLAN.md`, `05-VERIFICATION.md`, `VERIFY-v3-phase5-fix.md`

## 2. Lessons

- **Adding coverage without field-level assertions inflates `survived`**: Simply executing a branch only moves mutants from `no cov` to `survived`; killing `ConditionalExpression` and `Regex` mutants requires table-driven positive/negative pairs plus exact field/error-string assertions.
  - **Context**: `lane` initial pass had +19 killed while `survived` rose from 749 to 801 until switching to per-function table-driven assertions.
  - **Source**: `STRYKER-BASELINE-ADVICE-V2.md`, `STRYKER-ROUND3-ADVICE.md`
- **`t.mock.timers.enable(...)` is NOT reset by `t.mock.restoreAll()`**: Omitting `t.mock.timers.reset()` in `finally` leaves `Date`/`setTimeout`/`setInterval` frozen for subsequent tests in the same file, causing mysterious failures only when the full file runs.
  - **Context**: `dispatch-lane.test.cjs` `checklist 4 & 6` passed in isolation but failed after `checklist 2 & 5` until `t.mock.timers.reset()` was added.
  - **Source**: `tests/dispatch-lane.test.cjs`, Phase 5 execution log
- **Double `t.mock.method` on the same property leaks across tests**: Calling `t.mock.method(obj, 'fn', ...)` twice on the same method inside one test wraps the first mock, and `restoreAll()` may leave the wrapper active; use a single `t.mock.method` with a mode switch plus explicit `finally` restoration.
  - **Context**: `resolveLanePlan` mock leaked into `checklist 4 & 6` in `dispatch-lane.test.cjs`.
  - **Source**: `tests/dispatch-lane.test.cjs`
- **Downstream checks can mask upstream validation assertions**: When `restoreFromSnapshotDir` returns `{ ok: false, restored: [] }` for both upstream regex checks and downstream `.bak`/key checks, asserting only `ok: false` cannot kill the upstream mutant.
  - **Context**: `verify.cts` L680/L692 manifest validation mutants survived until noted as masked or replaced by non-masked targets.
  - **Source**: `STRYKER-ROUND3-ADVICE.md`

## 3. Patterns

- **Loop-index-free `skipNext` flag for `git status --porcelain -z` parsing**: Replace `if (code[0] === 'R' || code[0] === 'C') i += 1;` with `for (const entry of tokens)` + `let skipNext = false;`.
  - **When to use**: Whenever parsing paired records (`R`/`C` rename/copy entries in git porcelain `-z`) in code subject to mutation testing—eliminates the `i += 1` → `i -= 1` infinite-loop OOM (`exit=137`) mutant.
  - **Source**: `src/dispatch/lane.cts`, `LANE-AUDIT-ADVICE.md`
- **Strict JSON-line half-line guard + non-object guard**: Validate trailing `\n` and `JSON.parse` on the last line before `appendFileSync`, and validate `typeof parsed === 'object' && !Array.isArray(parsed)` on every line when aggregating.
  - **When to use**: Any append-only `.jsonl` audit logbook (`DISPATCH-LOGBOOK.jsonl`) that must fail closed on torn writes.
  - **Source**: `src/dispatch/logbook.cts`, `05-REVIEW.md` (`WR-02`)
- **Single-field isolation matrix for multi-condition equality checks**: When a merge/guard function checks `a === b && c === d && ...`, add one test case per condition where *only* that single field differs.
  - **When to use**: Killing `LogicalOperator` (`&&` → `||`) and `ConditionalExpression` mutants in deduplication/merge functions (`mergeFindingMaxSeverity`).
  - **Source**: `tests/dispatch-contract.test.cjs`

## 4. Surprises

- **`'🚀'` (4-byte UTF-8) sliced to 2 bytes becomes `\uFFFD` (3 bytes)**: `Buffer.from('🚀').subarray(0, 2).toString('utf8')` produces a 3-byte replacement character, making the result 1 byte *larger* than `4 MiB` (`4 MiB - 2 + 3`). Using a 2-byte character (`'é'`) tests exact byte-cap slicing cleanly.
  - **Source**: `tests/dispatch-lane.test.cjs` (`createAsyncWatchdogSpawn` 4 MiB truncation test)
- **Windows `git checkout` CRLF + `local/no-source-grep` ESLint rule**: `git checkout` in temp repos produces `\r\n` on Windows, and calling `.replace()` directly on `fs.readFileSync('...ts', 'utf8')` in tests triggers `local/no-source-grep`; checking `val === '...\n' || val === '...\r\n'` satisfies both.
  - **Source**: `tests/dispatch-verify.test.cjs`
- **GitHub Fork `workflow_dispatch` HTTP 404**: `gh workflow run test.yml --ref my-feature` fails with `HTTP 404: workflow test.yml not found on the default branch` when the fork's default branch hasn't registered/enabled Actions workflows.
  - **Source**: `05-VERIFICATION.md`, `VERIFY-v3-phase5-fix.md`

---

## 大白话翻译

这一阶段我们给调度器装上了**四道防作弊门禁**：
1. **变异测试抓「假测试」（`GATE-01`）**：以前测试只跑通主路、不仔细检查返回值，改坏代码测试照样绿。现在用 Stryker 故意在代码里制造几千个小故障，逼着测试去抓。纯逻辑的三个核心模块（`contract` 80.32%、`loop` 84.17%、`verify` 81.38%）全过了 80 分线；负责调进程和看门狗的 `lane` 模块太重，按你的仲裁在 65.13% 先收手，剩下的留到 v2.1。
2. **模型校准门禁（`GATE-02`）**：换用新模型前必须先考 20 道标准题，解析出错或把 BLOCKER 漏判成小问题直接一票否决；而且把「没配模型时跳过检查」的漏洞也堵死了。
3. **日志只许主控写（`GATE-03`）**：外包子代理绝对不能改 `DISPATCH-LOGBOOK.jsonl`，谁碰谁被回滚并升级处理；每次 `--force` 强行放行也必须记一笔账，写入前先检查上一行有没有写残。
4. **集成对账单（`GATE-04`）**：先从 `REQUIREMENTS.md` 自动拉出 1:1 需求清单，再派只读检查员去核对，报告里写的每一个 `文件:行号` 都必须真在硬盘上存在且行号不越界。

**避开的大坑**：
- 在 Windows 跑 Stryker 慢且容易卡死进程，果断拆成单模块并全量交给 Mac 跑；
- 发现 `git status` 解析里的 `i += 1` 一旦被变异成 `i -= 1` 就会死循环把 Mac 内存吃爆（`exit=137`），改成 `skipNext` 布尔开关后彻底根除；
- Node 测试里开了假时钟 `t.mock.timers.enable` 必须配 `t.mock.timers.reset()`，否则会把后面的真实定时器全冻住；
- 写文件前必须先读 `05-REVIEW` 和阿珍的 `VERIFY` 报告，不能自己悄悄标 Complete。

---

## 规范与 Skill 收录建议

### 1. 建议写入「全局规范（`~/.gemini/config/AGENTS.md` / `GEMINI.md`）」
- **Node.js `t.mock.timers` 与 `t.mock.method` 隔离纪律**：凡在 `node:test` 使用 `t.mock.timers.enable(...)`，`finally` 必须同时调用 `t.mock.timers.reset()` 与 `t.mock.restoreAll()`；同一方法需要多种 mock 行为时只用一次 `t.mock.method` 配状态开关，禁止连续两次 `t.mock.method` 覆盖同一属性。（通用跨项目防串扰，建议立即收入全局 `AGENTS.md`）
- **变异测试下的循环防 OOM 纪律**：在需要跑 Stryker 变异测试的解析/状态机循环中，优先使用 `for...of` + 布尔状态标志（如 `skipNext`），禁止用可被变异为 `i -= 1` 的索引算术控制循环终止。（通用编码安全，建议收入全局 `AGENTS.md`）
- **Stryker 跨平台分工**：已在用户工作流中确立「Windows 仅跑 `node --test` + `eslint`，Stryker 变异测试统一在 Mac 验证」，已在 `STRYKER-BASELINE-ADVICE-V2.md` 固化，无需重复加进全局通用编程规范（仅限有 Stryker 的仓库）。

### 2. 建议写入「仅限当前工作区规范（`gsd-core/AGENTS.md`）」
- **`stryker.dispatch.config.mjs` 门槛分层约定**：`contract`/`loop`/`verify` 维持 `break: 80`，`lane` 暂设 ratchet 地板 `break: 65`（v2.1 补至 80）；每次改动 `src/dispatch/*.cts` 或 `tests/dispatch-*.test.cjs` 前需确认不破坏已过线的 Mac 变异分数。
- **Windows 测试换行符与 `local/no-source-grep` 约定**：临时 git 仓测试断言文件内容需兼容 `\r\n`/`\n` 且避免在 `.ts/.cts` 测试读取结果上直接链式调用 `.replace()` / `.includes()`。

### 3. 建议沉淀为「全局或工作区专属 Skill（及打包时机）」
- **工作区或全局 Skill 候选：`stryker-mutation-hardening`（变异测试定向补强工作流）**
  - **包含内容**：按模块拆分 `stryker` 配置、从 JSON 报告按函数/变异类型分组导出 `survived + no cov`、表驱动单字段隔离补断言法、下游掩盖识别、以及防 `i += 1 -> i -= 1` OOM 炸弹模式。
  - **建议打包时机**：待 `v2.1` 把 `lane` 补到 80% 并跑通 `ubuntu-latest` CI 变异门禁后，再打包为独立 Skill（目前模式已稳定，v2.1 实战验证完编排层打法后一次封版最省返工）。
