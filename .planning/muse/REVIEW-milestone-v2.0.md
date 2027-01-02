# REVIEW-milestone-v2.0 — Milestone v2.0 完成关口终审（round 1，2026-12-30 05:34 JST 巡检）

- 审查对象：REVIEW-REQUEST.md（modified_at 2026-12-29T20:21:06Z，stage=completion，target=milestone-v2.0，zero_warning=false）。实读请求清单全部文件（v2.0-MILESTONE-AUDIT.md、REQUIREMENTS.md、ROADMAP.md、STATE.md、INTEGRATION-CONTRACT.json、VERIFY-phase4-fix.md、VERIFY-v3-phase5-fix.md），并对账 05-SUMMARY/05-VERIFICATION/05-REVIEW、Phase 5 DISPATCH-STATE.json、src/dispatch/integration-lane.cts 原文、opencode 痕迹目录时间。
- 轮次：该对象既有报告 0 份，本轮 round=1。zero_warning=false，只比 BLOCKER。
- 结论：**verdict=ISSUES，BLOCKER 1 / WARNING 3，next=fix。** Phase 4/5 两关口 PASS、GATE-01 Partial 口径老实、v2.1 残留登记齐全，这些都成立；但 milestone audit 声称的 gsd-integration-checker 9/9 PASS 拿不出真派证据，时间链断。补上真跑产物（或改口径如实说明）之前，不许 /gsd-complete-milestone。

## BLOCKER

### B1 集成检查声称无证据：无 INTEGRATION-CHECK.md，opencode 时间链断
- 证据：v2.0-MILESTONE-AUDIT.md 声称「gsd-integration-checker: VERDICT: PASS — 9/9 entries wired，0 orphaned exports，11/11 tests passed」。但：
  1. 真跑 lane 的产物不存在：src/dispatch/integration-lane.cts 定义 INTEGRATION_CHECK_FILENAME='INTEGRATION-CHECK.md'，runIntegrationCheckLane 成功失败都写 .planning/INTEGRATION-CHECK.md；.planning 全目录搜索无此文件。
  2. opencode 时间链断：INTEGRATION-CONTRACT.json generatedAt 2026-12-29T19:16:25Z，audit 落盘 20:21:02Z；opencode.db / opencode.db-wal 最后修改 19:15:27Z（早于合同生成），snapshot 目录 18:53Z。合同生成之后到 audit 之间没有任何 opencode 活动，外部 lane 不可能在这窗口跑过。
  3. REQUEST files 里也没有集成检查输出或 DISPATCH-STATE（Phase 5 的 DISPATCH-STATE.json 是规划环产物，opencodeSessions 停在 02:24Z，规划关口已核）。
- 为什么是问题：GATE-04 的合同原文是「execute milestone integration checking via external read-only dispatch lane … to produce verified file:line evidence」。Phase 5 关口 PASS 验的是 lane 实现 + 合同 9/9 映射；milestone audit 新增的「checker 已跑且 PASS」是新声称，必须有新证据。现在这声称要么是内部子代理自审冒充外部 lane，要么跑了没落盘——两种都不能作为结案依据。这正是真派对账要抓的同源自审。
- 解法（二选一）：① 真跑 `dispatch-loop integration-check`（外部 opencode lane），把 .planning/INTEGRATION-CHECK.md 加入下一轮 REQUEST files，session 时间须落在合同生成之后、REQUEST 之前；② 若 checker 实际是内部子代理，audit 改口径如实标注 internal，并说明 GATE-04 外部 lane 实跑延期到何时、登记 v2.1——但这样 GATE-04 的 Complete 口径要同步降格，不能两头占。

## WARNING（zero_warning=false，不挡结案，修 B1 时一并改）

1. **STATE.md 计数与状态过时**：progress total_plans=3 / completed_plans=3，但 Phase 4（2 plans）+ Phase 5（3 plans）= 5；last_updated 2026-12-29T20:00Z、status=phase5_complete_ready_for_milestone_audit，audit 已落盘（20:21Z）未同步。complete-milestone 前对齐，否则归档进历史的数字是错的。
2. **AUDIT 时间戳超前**：frontmatter audited="2026-12-29T20:22:00Z"，但文件 modified_at 20:21:02Z、REQUEST 20:21:06Z——审计时间写在文件落盘和发请求之后约 1 分钟。像是预填的未来时间，改成实际时间。
3. **INTEGRATION-CONTRACT evidence 相关性弱**：抽查 GATE-04 evidence=src/dispatch/integration-lane.cts:55，该行在 extractActiveRequirementIds 内部，与「read-only checker file:line」合同关系不大；其余 8 条本轮未逐行核内容相关性（只核了 9/9 id 与 REQUIREMENTS 一致）。真跑 checker 时让它逐条引相关行，或人工把 evidence 换到真正实现处。

## 已核成立

- 结案权未僭越 milestone 层：ROADMAP v2.0 仍 🚧 in progress、未标 shipped；AUDIT 正文写 awaiting Muse Milestone Completion Gate。Phase 4/5 标 Complete 有各自 PASS 报告撑（VERIFY-phase4-fix PASS、VERIFY-v3-phase5-fix PASS，blocker 均为 0）。
- GATE-01 口径老实：REQUIREMENTS 复选框未勾、Traceability 标 Partial，contract 80.32 / loop 84.17 / verify 81.38 / lane 65.13 ratchet 四处一致（AUDIT/REQUIREMENTS/ROADMAP/05-VERIFICATION），没写全过。
- v2.1 残留登记齐：W1-CI、WIN-01、lane 80%、contract buffer、IN-01..03、LANE-04/05、Skill 在 AUDIT Deferred 与 STATE Pending Todos 对得上；Phase 5 round 4 的 WARNING 1（05-REVIEW 正文 Status 两张皮）已修（正文已改 warnings_resolved_in_955ce9977），WARNING 2（ROADMAP 判据/Progress）已同步。
- logbook-audit 声称 {ok:true, entries:[]} 与 .planning 下无 DISPATCH-LOGBOOK.jsonl 的现状不矛盾（无日志文件时空审计为真）；但同样无输出产物落盘，属自报，记 INFO 不单列。

## 总评（白话）

v2.0 的活本身是真的：两个 phase 都过了我这关，变异分、校准、日志隔离都验过，没过的 lane 和 CI 也老实登记了。卡住的只有最后一道自检的证据——audit 说「外部集成检查跑了、9/9 通过」，但机器上既没有检查报告文件，opencode 在那个时间段也没动过，等于这句话现在没法证明。**实际后果：现在直接 complete-milestone，就是拿一句没证据的话给整个 v2.0 结案，GATE-04 防自审的意义就没了。影响范围只在结案这一步，不影响已交付代码。用户要不要动手：不用你动手，让 Gemini 真跑一次 integration-check 把报告落盘、再发一轮 REQUEST，我复查通过就能结案；若你拍板接受内部检查口径，告诉我，我按仲裁改判。** ⚠️
