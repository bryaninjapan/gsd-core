---
phase: 03-opencode-lane-extension-workflow-opt-in-ci-alignment
extracted: 2026-12-29T00:08:00+09:00
missing_artifacts:
  - 03-UAT.md
---

# Phase 3 Learnings: OpenCode Lane Extension, Workflow Opt-in & CI Alignment

## Decisions

### 1. 构建进 `gsd-core` 源码层并保持 `workflow.dispatch_loop.enabled` 默认关闭
决定直接在 `gsd-core/src/*.cts` 实现确定性调度模块，通过 `workflow.dispatch_loop.enabled`（默认 `false`）opt-in 接入 `plan-phase.md`、`code-review.md` 与 `code-review-fix.md`，不改变未开启项目的默认行为。  
**Rationale:** 避免外挂 `gsd-addon` 与核心状态/历史账本割裂，同时保证对现有用户和上游 PR 零侵入。  
**Source:** `03-CONTEXT.md`, `03-02-SUMMARY.md`, `STATE.md`

### 2. 双层只读防线（`--agent plan` + `prepareWriteRoleGuard` / `auditWriteRoleRound`）
决定对只读角色（`check`、`code-review`）既强制探测并传入 `--agent plan`（未确认直接 `dispatch_failed`，拒绝降级 `--auto`），又强制套用工作区快照与 `HEAD` 审计。  
**Rationale:** 真实 `opencode v2.6.7` 三项探针实测证明 `--agent plan` 虽拦截 `write`/`edit`，但仍可执行 `shell` 命令，模型自觉不等于硬沙箱。  
**Source:** `03-01-SUMMARY.md`, `src/dispatch-lane.cts`, `src/dispatch-verify.cts`

### 3. `zero_warning: true` 下范围外 `backlogFindings` 不阻塞 `CONVERGED`（仲裁定案）
决定遵循 `REQUIREMENTS.md` (`LOOP-03` 第 3 条)，即使在 `zero_warning: true` 下，Round 2+ 范围外发现（含 `critical` 与 `warning`）一律记入 `backlogFindings` 留痕，不阻断本轮 `CONVERGED`。  
**Rationale:** Round 2+ closed-scope 的核心目的就是防止无关旧代码阻塞当前任务收敛。  
**Source:** `ARBITRATION-phase3-decided.md`, `03-CONTEXT.md`, `REQUIREMENTS.md`, `src/dispatch-loop.cts`

### 4. Windows 测试验收口径修订为 Targeted 回归 + 真实 Linked-Worktree E2E
由于 `npm run test:unit` 64 分片运行器在 Windows 沙盒 chunk 1/64 挂起，仲裁修订为以 `25/25` `dispatch-*` + `530/533` 核心 4 套件 + `8/8` `4213` 套件作为本机验收，并在 `.planning/` 明确记录全量 runner 挂起现状。  
**Rationale:** 单文件直接执行 `4213` 仅耗时 `488.9ms`，问题在于 64 分片运行器在 Windows 沙盒下的管道/进程调度而非被测代码失败。  
**Source:** `ARBITRATION-phase3-decided.md`, `03-02-SUMMARY.md`, `03-VERIFICATION.md`

---

## Lessons

### 1. 同源盲区与“只做加法不收紧”陷阱
前几轮修复中多次出现只加新函数/新测试/改文档登记，却绕开收紧默认参数、删除兜底删文件逻辑或改状态标记的问题，导致独立审查连续多轮打回。  
**Context:** 例如 `scopedRevertFiles` 的 `git rm` 兜底、`normalizeSeverity` 被前缀掩盖、`--agent plan` 未确认时悄悄降级 `--auto`。  
**Source:** `VERIFY-phase3-fix.md`, `VERIFY-v2-phase3-fix.md`, `VERIFY-v3-phase3-fix.md`

### 2. 无头运行第三方 CLI（OpenCode）在 Windows 上的隐藏差异
1. Windows 上 `opencode` 实为 `.cmd` 包装器，直接 `spawnSync('opencode', ...)` 会静默失败，必须经过 `resolveExecutableBinary` + `cmd.exe /d /s /c`。
2. `opencode run` 无头模式必须显式注入 `--standalone --auto`，否则挂起等待后台 `serve` 或卡在权限提示。
3. OpenCode 默认会调用 `small_model` 给每个新 Session 生成标题，即使用户选了 `-free` 主模型也会触发少量默认小模型计费。  
**Context:** Phase 3 真实 OpenCode 接入与 NaraRouter 日志核对。  
**Source:** `03-01-SUMMARY.md`, `src/dispatch-lane.cts`, 2026-12-28 NaraRouter 请求日志核对

### 3. 锁与心跳必须防“同步阻塞 + 非原子抢占 + 错杀新锁”
如果 `verify` 用 `spawnSync` 同步阻塞事件循环，10 秒心跳就不会触发，活锁会被误判 stale；同时抢占旧锁必须使用独立 `.steal` 排他锁 + 原子 `retryRenameSync`，丢锁后生产主循环每次写状态前必须复核 token。  
**Context:** 第 3–4 轮终审围绕 `acquireControllerLock` 的连续深化修复。  
**Source:** `VERIFY-v2-phase3-fix.md`, `VERIFY-v3-phase3-fix.md`, `VERIFY-v4-phase3-fix.md`

---

## Patterns

### 1. 「双环外包 + 独立终审停损（阿珍监理）」混合流水线
内部自检（`gsd-plan-checker` / `dispatch-loop` / `eslint`）负责快速发现与修复，外部独立审查（`.planning/muse/REVIEW-REQUEST.md` → `REVIEW-DONE.md`）掌握唯一结案权，超过 3 轮未清零自动触发 `ARBITRATION.md` 人工拍板，避免 AI 自转烧额度。  
**When to use:** 涉及多模块状态机、安全边界或跨文件核心重构的高风险 Phase。  
**Source:** `GEMINI.md` 第 6 节, `ARBITRATION-phase3-decided.md`, `VERIFY-v4-phase3-fix.md`

### 2. 请求落盘必须在代码改动与最终测试全部落盘之后
第 5 轮审查发现 `REVIEW-REQUEST.md` 时间戳早于最终 `dispatch-lane` 修改约 70 秒。标准顺序必须是：改代码 → 跑最终测试 → 写文档同步测试数字 → 提交推送 → 最后写 `REVIEW-REQUEST.md`。  
**When to use:** 所有提交外部审查或 CI 门禁的收口流程。  
**Source:** `VERIFY-v4-phase3-fix.md` (`W-新2`)

---

## Surprises

### 1. `--agent plan` 仍能执行 `shell` 工具
实测 `opencode v2.6.7 --agent plan` 拦截了 `write`，但 `echo SHELL_OK` 通过 `shell` 工具正常执行完毕，彻底证实不能依赖外部模型 CLI 的模式标志充当安全沙箱。  
**Impact:** 强化了只读角色也必须强制 `prepareWriteRoleGuard` + `HEAD` 比对 + `auditWriteRoleRound` 的设计必要性。  
**Source:** `03-01-SUMMARY.md`

### 2. OpenCode 免费池限流与 NaraRouter 环境变量作用域
`opencode/*-free` 共享全局免费额度，完整多轮审校（15k–18k tokens/轮）极易触发 `429 FreeUsageLimitError`；而 Windows `setx` 写入的 `User` 环境变量不会自动热加载到已运行的宿主进程，子进程需从注册表或新进程读取。  
**Impact:** 本机自动化脚本和真实 E2E 选定 `nararouter/gpt-6-luna-free`（33s 单轮完成结构化输出）并显式读取 `User` 作用域 Key。  
**Source:** `03-E2E-RUN.md`, Phase 3 E2E 调试记录

---

## 大白话翻译

这轮 Phase 3 干完了一件核心大事：**把“让外部免费 AI 帮我们自动查计划、查代码、改漏洞，直到彻底收敛”的流水线真正接通了，并且拿真实模型在真代码仓上跑通了。**

中间踩过三个最大的坑，也顺手全填平了：
1. **不能指望 AI 模型自己守规矩**：原以为给 OpenCode 开个只读模式（`--agent plan`）它就改不了文件，结果一测发现它虽然不能直接写文件，但能悄悄跑终端命令（`shell`）。所以我们自己在代码里加了“前后拍照比对 + 发现乱改立刻回滚并叫停”的硬保安。
2. **修漏洞不能只“贴创可贴”**：以前改 bug 习惯在旁边加个新判断、补条测试就完事，旧的宽松默认值还在，结果审了一轮又一轮。这次在独立监理（Muse）连续 5 轮严格对账下，把假通过文本、锁被并发偷走、错误前缀掩盖严重度这些隐蔽后门全按“默认最严”收紧了，还在遇到第 3 轮僵局时按停损规矩停下来让你人工拍板（放开 warning 门禁、只死磕 blocker），最后第 5 轮一次性拿到了 `PASS`。
3. **测试工具也有环境脾气**：全量测试在 Windows 沙盒里会卡死，但把相关模块拆开跑全部绿灯；同时发现 OpenCode 后台还会偷偷用默认小模型起会话标题扣几毛钱，以后配 `small_model` 就能真正零花费。

---

## 规范与 Skill 收录建议

1. **建议写入「全局规范（`~/.gemini/config/AGENTS.md` / `GEMINI.md`）」**：
   - **提交终审的严格落盘时序**：必须先完成全部代码编辑、在最终代码上重跑完验证命令、把实测数字同步进 `SUMMARY`/`VERIFICATION`，最后才允许写 `REVIEW-REQUEST.md`（来源：`VERIFY-v4-phase3-fix.md` `W-新2`）。
   - **Windows CLI 子进程 `.cmd` 包装器兼容**：在 Windows 上调用外部 CLI 工具（如 `opencode`）不能裸传命令名给 `spawnSync`/`spawn`，必须做 `.cmd`/`.bat` 解析后经 `cmd.exe /d /s /c` 执行。
2. **建议写入「仅限当前工作区规范（`gsd-core` 项目 `AGENTS.md`）」**：
   - **Windows 沙盒测试口径**：记录 `npm run test:unit` 64 分片运行器在 Windows 沙盒易挂起，本地开发验证优先跑 `tests/dispatch-*.test.cjs` + 受影响核心套件单跑，全量 64 分片交由 CI `ubuntu-latest` 验证。
   - **OpenCode 免费全链路配置提醒**：使用 `nararouter/*-free` 时需在 `~/.config/opencode/opencode.jsonc` 同步配置 `small_model` 为免费模型，避免会话标题生成走付费默认模型。
3. **建议沉淀为「全局或工作区专属 Skill」**：
   - 目前 **暂不需要新建独立 Skill**；Phase 3 沉淀的 `dispatch-loop` 规则已直接固化在 `gsd-core` 的 `src/dispatch-*.cts` 与 `workflows/` 中。待后续开启 **v2（`LANE-04` Hermes / `LANE-05` 外部 `execute` 角色）** 或开始清偿 [STATE.md](file:///C:/Users/user/Documents/gsd-core/.planning/STATE.md) 中的 16 条 `WARNING` 时，可直接把这些模式作为标准上下文输入即可。
