# Phase 5 计划修改建议（阿珍，2026-12-29）

依据：REVIEW-phase5.md（关口一终审 ISSUES，BLOCKER 2 / WARNING 5）+ 用户同日拍板。Gemini 改 plan 时逐条带进 must_haves，改完发新 REVIEW-REQUEST 走 VERIFY 复查。

## BLOCKER 1：CI 兜底处置（用户选 A）

- 启用 GitHub Actions 对 `my-feature` 分支真跑全量 test:unit，实测结果写进报告。
- 仓库为私有：免费额度每月 2000 分钟 Linux；启用前用户在 GitHub Settings → Billing → Actions 设 spending limit = 0，超额度自动停、不扣费。
- CI 结果（run 链接/结论/耗时）落盘，终审对账；CI 若红，回来处理，不许改文本绕过。

## BLOCKER 2：gate 接线（Gemini 已理清改法，落盘为 task）

1. dispatch-loop 运行入口校验当前模型校准记录与时效：校准记录存哪、绑哪个 model、时效多久、谁检查，全部写死；未校准/过期模型跑 dispatch 直接拦。
2. `aggregateForceLogbookEntries` 接入 audit-milestone：里程碑关口汇总各 phase DISPATCH-LOGBOOK.jsonl 的 force 记录对账。
3. `runIntegrationCheckLane` 校验 file:line 真实存在及行数范围；内容相关性由终审抽查兜底，plan 注明。
4. INTEGRATION-CONTRACT.json 对照 REQUIREMENTS 逐条映射生成，不许凭记忆列清单。

## 新增：opencode 真派证据（用户 2026-12-29 拍板）

- Phase 5 规划环未真派 opencode 已坐实：opencode.db 最后活动 2026-12-28 22:08 UTC、snapshot 最新 16:35 UTC，plan 2026-12-29 01:07 UTC 落盘后无新 session。初审同源，复查前必须真跑规划环。
- dispatch 代码改：每轮把 opencode session id 写进 DISPATCH-STATE.json。
- 终审对账（阿珍）：DISPATCH-STATE 的 session id + 时间，对 `C:\Users\user\.local\share\opencode\` 的 snapshot 目录与 opencode.db 修改时间；时间链须为 plan 落盘 < opencode 活动 < REVIEW-REQUEST。断链判材料不足 ISSUES。
- REQUEST 的 files 必须包含规划环记录（DISPATCH-STATE.json 路径）。

## WARNING 5 条一并处理

1. GATE-01 路线变更（tap-runner+编译产物）同步 CONTEXT/REQUIREMENTS/ROADMAP 合同文本，不留 command runner 旧述；变异分数注明只覆盖 5 个 dispatch 测试文件对应模块。
2. W3 同义词清单 plan 与 CONTEXT 对齐（多出的两词要么进合同要么删）。
3. Windows spike 提前并写失败分支；`ignorePatterns` 修法真跑验证。
4. 既有 mutation-matrix ratchet 与新 Stryker config 如何对齐写明。
5. 模块搬迁全仓 grep 旧路径，引用面列全，不只 gsd-tools+测试。

## 已定参数（不许偷改）

- Stryker thresholds.break = 80；校准样本 20 条、解析失败 0%、BLOCKER 级零偏差、WARNING 级最多 1 条；基准模型 nararouter/gpt-6-luna-free（用户选定）。
- Logbook：phase 目录 DISPATCH-LOGBOOK.jsonl，只许 controller 写，jsonl 追加前校验上一行完整防半行。
- Phase 4 W2（fail-closed）/W3（同义词对齐）本 phase 收口。
- zero_warning=false；三关口照常；结案权在终审。
