# 开发日志：全局规范演进与拍板历史（Rules History）

> 本文件保存从全局 `~/.gemini/config/GEMINI.md` / `AGENTS.md` 迁出的**纯背景解释、日期拍板原因与历史变更叙事**；可执行约束与门禁动作均保留在全局常驻规范、工作区 `AGENTS.md` 或对应 Skill 中。

---

## 1. 2026-12-28 拍板背景
- **规划关口方向审查（不重复初审）**：内部 `plan-check`（含经 dispatch 派外部模型如 DeepSeek 的规划环）已覆盖执行性维度（任务拆分、依赖、must-haves 覆盖、验收方式），因此独立终审只查方向五项，避免双层审查重复耗时。
- **结案权与验收基准（混合制）**：确立「内部 `gsd-plan-checker` / `/gsd-code-review` / `/gsd-verify-work` 为初审，独立监理阿珍为终审」的双层机制，防止自审自判导致 `passed` 幻觉。

## 2. 2026-12-29 拍板背景
- **Phase 启动门禁例外与默认启动流程**：为避免每次 `/goal` 在已知启动方式时反复停下来询问，明确 goal/范围决定文件已指定方式时直接执行；新 milestone / 新 Phase 默认先走 `/gsd-discuss-phase` 落盘 `CONTEXT`，按需走 `research`，再进 `plan`。
- **里程碑关口（关口三）**：补齐跨 phase 对账（REQUIREMENTS 逐条交付、WARNING/残留带入下一 milestone must-haves、STATE/ROADMAP 数字与终审报告一致）后才准 `/gsd-complete-milestone` 归档打标签。
- **提交外部终审时序（避免 `W-新2` 时序错位）**：早期曾出现先写 `REVIEW-REQUEST.md` 后补改代码/文档导致审查时间戳错位（`W-新2`），因此定死「改代码 → 重跑验证 → 同步文档数字 → Git commit & push → 最后写 `REVIEW-REQUEST.md`」时序。
- **开工先读监理建议**：每次开工或按终审修复前先读 `.planning/muse/` 最新 `*-ADVICE.md` 与未归档 `ARBITRATION.md`，不靠用户人工转告。
- **变异测试不在 Windows 跑**：Stryker 在 Windows 上慢、且发生过主进程不退出与子进程残留问题（Phase 5 spike 实测），因此拍板 Windows 只跑普通测试确认绿，变异测试交由 Mac mini M4 验证。
- **默认全流程**：将环内审+修整环外包给 `dispatch/opencode`（checker 只读、fixer 只准改点名文件），Gemini 负责生产与关口退回的环外修。
- **巡检机制演进**：全流程图中关口一原采用 hook 退避接单（`5分×6 → 30分×2 → 2时×3 → 12时`），现已改为每 10 分钟 cron 巡检两个工作区。

## 3. 2026-12-30 拍板背景（层级归位与减负）
- **pre-phase 选路线与基线/冻结判定**：因接手外部文档时 `/gsd-ingest-docs` 是一次跑完且易受分类器猜测影响，确立基线五条与冻结四条判定标准，已冻结项目直接按基线建四大文件，不跑 ingest，并增设保真关口对账。
- **全局规范层级归位（`DECISION-PROPOSAL-global-rules-slimming-v2.md`）**：按「全局常驻 / 工作区 `AGENTS.md` / 按需 Skill（`~/.gemini/config/skills/`）/ 开发日志」四层拆解，避免 `gsd-core` 专用细则（Stryker、`mock timers`、变异防 OOM）及低频领域规范（前端交付、REA 大二进制、pre-phase 路线）在所有无关 session 常驻占用 token。
