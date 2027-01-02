# Decision Proposal v2：全局规则层级归位（替代 v1 瘦身版）

- 提出：阿珍，2026-12-30。评审输入：DECISION-REVIEW-global-rules-slimming-gemini.md（Gemini）+ 用户裁决（背景解释进开发日志、Stryker 属工作区专用）。
- v1 问题：按低频/重复/过期分类删改，没点明病根——gsd-core 专用内容进了全局常驻文件，每个无关 session 都付 token。v2 按层级归位治本。
- 基线：GEMINI.md 16,100B + AGENTS.md 7,553B = 23,653B（每 session 约 8,000 token）。
- 状态：已批准并执行（用户 2026-12-30 17:30 JST 对话指令批准按 v2 执行）。

## 三层落点

### 1. 全局常驻（~/.gemini/config/GEMINI.md + AGENTS.md，目标 ~12KB）
只留跨项目通用纪律：
- 三关口/结案权/停损仲裁、zero_warning 口径
- fail-closed、真派证据（session+时间链）、计数如实
- 开工先读 .planning/muse/ 最新 *-ADVICE.md 与未归档 ARBITRATION
- 编码与修补纪律、验证分层（targeted 优先）
- 通用一句：变异/长耗时验证不在 Windows 跑、分数注明环境与 hash
- 强触发指针（指向下方 skill，命中必须先读）

### 2. 工作区（gsd-core 项目 AGENTS.md，进项目才加载）
- Stryker 跑法：Mac mini M4、per-module 配置、break/ratchet、分数口径
- dispatch 模块细节、integration lane 细节
- mock timers 隔离、变异防 OOM（for...of + skipNext）

### 3. 按需 Skill（~/.gemini/config/skills/，启动注入触发摘要）
- gsd-prephase-routing：pre-phase 路线图 + 基线五条 + 冻结四条（全局留 2 行强触发句）
- frontend-delivery-workflow：原 AGENTS.md 第 3 节
- rea-large-binary-triage：原 AGENTS.md 第 5 节

### 4. 开发日志（gsd-core 开发日志）
- 全部背景解释、日期拍板原因、历史变更叙事迁入；常驻只留约束 + 一句指针。

## 直接修正项（零风险，随第一批）
- 第 6 节 hook 退避描述改现行 cron 巡检（每 10 分钟查两工作区）
- extract-learnings 细则压缩为一句
- discuss/research 重复表述去重（细则保留）
- 状态标记如实只保留 GEMINI.md 正本

## 打折项（用户已裁决口径）
- 背景解释：迁开发日志（不全删、不压短保留），预计省 2–3KB
- ASCII 流程图：保留不压（角色分工是信息）；只删图上下重复散文，约 300B
- 与 /gsd-* 原生重叠：只删能指认原生 skill 原文已写的条目，逐条对照表交阿珍审，拿不准留

## 防踩坑细节（Gemini 评审，用户 2026-12-30 批准并入）
- 触发指针写死精确路径（如 `~/.gemini/config/skills/gsd-prephase-routing/SKILL.md`）：skill 超预算被折叠只剩名字时，按路径直接 read_file，不依赖 <skills> 摘要可见性。
- 开发日志可见性边界：迁走的纯粹是背景解释；约束条件和动作本身必须留在全局/Skill，执行时逐条确认。

## 执行顺序（可回滚）
1. 先建 3 个 skill + 工作区 AGENTS.md 内容 + 开发日志迁入，验证触发句可达（新 session 能命中 skill 摘要）。
2. 再删全局对应段落，留强触发指针。
3. 回读验证：全局字节数、触发句、护栏清单（三关口/结案权/停损/真派/fail-closed）逐条在。
4. 双机同步边界：外移文档只落 ~/.gemini/config/ 固定目录，不落 brain/ 对话目录或单一工作区 .planning/。

## 预期收益
全局常驻 23.6KB → 约 12KB（省约 50%）；专用内容进项目才付费；背景溯源在开发日志不丢。
