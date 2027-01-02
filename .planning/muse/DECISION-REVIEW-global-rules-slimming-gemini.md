# Decision Review：全局 GEMINI.md / AGENTS.md 减负提案评审

- **评审对象**：[DECISION-PROPOSAL-global-rules-slimming.md](./DECISION-PROPOSAL-global-rules-slimming.md)（阿珍提出，2026-12-30）
- **评审方**：Gemini（2026-12-30）
- **当前基线**：`GEMINI.md` 16,100 字节 + `AGENTS.md` 7,553 字节 = 23,653 字节（每 session 常驻约 8,000 token）
- **状态**：待用户与阿珍共同拍板，未批准前不执行任何删改。

---

## 一、同意项（可直接批准执行）

| 提案条目 | 意见 | 说明 |
|---|---|---|
| **1. 第 6 节 hook 退避描述改现行 cron** | **同意** | 修正过期描述，零风险。 |
| **3. 第 4 节 `extract-learnings` 细则压缩** | **同意** | 低频收尾动作，压缩为一句不影响执行。 |
| **4. 第 1 节 `discuss`/`research` 重复表述去重** | **同意** | 去除与流程图重叠的表述，细则保留。 |
| **7. `AGENTS.md` 第 6 节 `mock timers` 隔离 + 变异防 OOM 下放** | **同意（附边界提醒）** | 变异测试防 OOM（`for...of` + `skipNext`）仅与 `gsd-core` Stryker 相关，应下放项目 `AGENTS.md`；`t.mock.timers` 隔离为 `node:test` 通用陷阱，若其他项目暂不用 `node:test` 可一并下放，否则建议留全局或移入 Node 测试 Skill。 |
| **8. `状态标记如实` 仅保留 `GEMINI.md` 正本** | **同意** | 消除两处规则重叠。 |

---

## 二、反对 / 建议修正项

### 1. 反对将指针落点放在「实战手册」（影响提案第 2、5、6 条）
- **问题所在**：目前的「实战手册」仅存放在单次对话的 Artifact 目录（`brain/<conversation-id>/`）中，**既不跨会话稳定暴露，也无法在 Mac mini M4 与新工作区之间自动发现**。若新开一个非 GSD 或新会话项目，Gemini 无法知道应去哪个对话目录检索该手册，常驻触发句会在关键时刻失效。
- **修正建议（推荐）**：将低频但跨项目需要的流程迁入 **`~/.gemini/config/skills/<skill-name>/SKILL.md`** 作为按需加载的独立 Skill：
  - Antigravity 会在每个会话启动时自动在 `<skills>` 列表中注入所有 Skill 的**一句话触发摘要与绝对路径**；
  - 系统规则强制要求「命中相关 Skill 必须先读 `SKILL.md`」；
  - 非 GSD 项目同样可以稳定触发且不占用常驻规则字节，并便于在 Windows / Mac 间统一同步 `~/.gemini/config/`。
  - *建议拆分出的 3 个按需 Skill*：
    1. `gsd-prephase-routing`（对应提案第 2 条）
    2. `frontend-delivery-workflow`（对应提案第 5 条：`AGENTS.md` 第 3 节）
    3. `rea-large-binary-triage`（对应提案第 6 条：`AGENTS.md` 第 5 节）

### 2. 第 2 条（pre-phase 路线图）建议连同「基线/冻结判定」一并按需化
- **原因**：「基线五条 + 冻结四条」只在**新建 GSD 项目 / 接手外部文档**时使用，日常 Phase 讨论、规划、执行、验收完全不会用到。
- **修正建议**：将「基线五条 + 冻结四条 + pre-phase 路线图」整体迁入 `gsd-prephase-routing/SKILL.md`，在 `GEMINI.md` 常驻区仅保留 2 行强触发句（例如：「新建 GSD 项目或接手外部文档选路线前，必须先读取 `gsd-prephase-routing` Skill 并逐条核对基线/冻结清单后交用户拍板」）。这比只迁路线图能额外多省约 **800 字节**，且触发更集中可靠。

---

## 三、未讨论到的 4 个盲区（可进一步减负 2.5–3KB）

1. **最大字节大户是「历史变更日志与原因解释」而非低频内容**
   - `GEMINI.md` 中包含大量日期戳与背景解释（如 `（2026-12-28 用户拍板）`、`（避免 W-新2 时序错位）`、`Stryker 在 Windows 上慢且主进程不退出...`）。
   - 规范只需保留**可执行约束与边界**，历史拍板原因与日期可归档至独立 `DECISIONS.md`（或留在对话/Skill 背景中），仅此项即可再省约 **2–3KB**。
2. **与 `/gsd-*` Skill 原生工作流重叠的条款未剥离**
   - `GEMINI.md` 第 1–5 节中有不少内容在复述 `/gsd-*` Skill 本身的标准步骤（如 `discuss` 落 `CONTEXT.md`、`research` 落 `RESEARCH.md`、`audit-milestone` 先于 `complete-milestone`）。
   - 全局规则只需保留**覆盖或加严原生流程的差异化硬门禁**（如：三关口外审、禁止 `--skip-verify`、code-review 自动修复闭环、开工先读 `*-ADVICE.md`），其余交给各 Skill 自身维护即可。
3. **第 6 节 ASCII 大流程图与上下文字重复**
   - ASCII 图本身约占 **1.2KB**，且核心节点在前后段落重复出现。可压缩为紧凑单行流（`discuss → research → plan → [规划环] → [关口一] → execute → [代码环] → verify/summary → [关口二] → audit → [关口三] → complete`），省约 **800 字节** 且不损失可读性。
4. **Windows ↔ Mac mini M4 双机同步边界**
   - 凡指针化外移的文档或 Skill，必须落在 `~/.gemini/config/` 等固定全局配置目录下，不能留在单一工作区 `.planning/` 或某个会话的 `brain/` 目录中，以确保双机环境一致。

---

## 四、建议的最终执行方案

1. **第一批（直接采纳提案）**：执行提案 **1、3、4、7、8**，并将第 6 节 hook 描述更新为现行 cron 巡检。
2. **第二批（修正落点）**：将 **2（含基线/冻结判定）、5、6** 迁入 `~/.gemini/config/skills/` 下的 3 个独立 Skill（而非指向对话 Artifact「实战手册」），常驻文件仅保留强触发指针。
3. **第三批（可选深度瘦身）**：清理日期标签/背景解释、压缩 ASCII 流程图、剥离与 `/gsd-*` 重叠的标准步骤描述。

- **预期收益**：在保留全部核心护栏（三关口、结案权、停损、真派证据、Fail-Closed 纪律）的前提下，总减负可由原提案的 **3.6KB（15%）** 提升至 **6KB+（25% 以上）**。
