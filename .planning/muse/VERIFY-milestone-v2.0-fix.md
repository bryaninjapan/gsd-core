# VERIFY-milestone-v2.0-fix — Milestone v2.0 完成关口复查（round 2，2026-12-30 13:53 JST 巡检）

- 审查对象：REVIEW-REQUEST.md（modified_at 2026-12-30T04:52:22Z，stage=completion，target=milestone-v2.0，zero_warning=false，note 声称 HEAD d07a19d30）。实读请求清单（REQUIREMENTS/ROADMAP/STATE/v2.0-MILESTONE-AUDIT/INTEGRATION-CONTRACT.json/INTEGRATION-CHECK.md/04-VERIFICATION/05-VERIFICATION），并对账 src/dispatch/integration-lane.cts 原文、tests/dispatch-integration-lane.test.cjs、编译产物时间、opencode.log 时间链、抽查 checker 引用内容相关性。home-repo 本轮无请求。
- 轮次：该对象既有报告 1 份（REVIEW-milestone-v2.0.md round 1 ISSUES，BLOCKER 1 / WARNING 3），本轮 round=2。zero_warning=false，只比 BLOCKER，WARNING 登记 v2.1 must-haves 不挡结案。
- 结论：**verdict=PASS，BLOCKER 0 / WARNING 3，next=proceed。** 可以 /gsd-complete-milestone（GATE-01 Partial 口径不变，残留按已登记清单进 v2.1）。

## 上一轮遗留逐条判定

### B1 集成检查无真派证据 — 已修
- `.planning/INTEGRATION-CHECK.md` 存在（modified 2026-12-30T04:51:45Z，9010 bytes）：Verdict PASS、Model nararouter/gpt-6-luna-free、46 条 verified file:line citations、checker 输出逐条覆盖 DEBT-01..05 + GATE-01..04（9/9 WIRED，GATE-01 WIRED with WARNING），末尾 `VERDICT: PASS`。
- 真派时间链闭合（opencode.log 实读）：integration-lane.cts 修改 04:47:07Z → 编译产物 integration-lane.cjs 04:47:25Z → opencode `run --agent plan --model nararouter/gpt-6-luna-free` 于 04:49:02Z 启动（run=b5638fb1）→ INTEGRATION-CHECK.md 落盘 04:51:45Z → STATE 04:52:12Z / AUDIT 04:52:15Z → REQUEST 04:52:22Z。代码先行、外部 session 在窗口内、产物在请求前，不是自审冒充。
- 引用内容相关性抽查成立：`gsd-core/workflows/audit-milestone.md:107-111` 确为 logbook-audit + integration-contract/integration-check 编排段；`gsd-core/bin/gsd-tools.cjs:5666-5692`（实读 5600 起）确为 integration-contract/integration-check CLI 路由；`src/dispatch/integration-lane.cts:254-350` 为 runIntegrationCheckLane 本体。

### 修复循环新增三处（覆盖度 / 重复 id / basename）— 已修，带回归测试
- 覆盖度：runIntegrationCheckLane 解析 contract entries 的 id，checker 输出缺任一 id 即 failure `Integration checker omitted contract entries: ...` 判 FAIL；测试 3b 用双条目合同只提 GATE-04 验证 FAIL 且 failure 含 DEBT-01。
- 重复 id：buildIntegrationContract 对重复 entry.id 返回 ok:false `Duplicate integration contract entry for "..."`，不再静默覆盖；测试含 dupRes 断言。
- basename：verifyFileLineCitations 对无目录前缀引用建 basename 索引，唯一匹配才解析、多匹配报 ambiguous、零匹配报不存在；测试含 unique/ambiguous/traversal 三断言。范围引用 `file:1-2` 取起始行验证，测试已覆盖。
- 测试文件 tests/dispatch-integration-lane.test.cjs 修改 04:47:10Z，与源码同批；本巡检无 PC shell，未亲自重跑测试，测试通过与否为施工方自报（见 WARNING 3），但测试代码本身断言的是真行为（mock 的只是 asyncSpawn 外部进程，判定逻辑走真代码），不是形式覆盖。

### W1 STATE 计数/状态过时 — 已修
- STATE.md：total_plans=5 / completed_plans=5，status=milestone_audit_complete_pending_external_review，last_updated 2026-12-30T04:52:01Z，未僭越结案。
### W2 AUDIT 时间戳超前 — 已修
- audited=2026-12-30T04:52:01Z，早于文件 modified 04:52:15Z 与 REQUEST 04:52:22Z，且在 INTEGRATION-CHECK 落盘（04:51:45Z）之后，时序合理。
### W3 CONTRACT evidence 相关性弱 — 已修
- GATE-04 evidence 改为 src/dispatch/integration-lane.cts:197（verifyFileLineCitations 附近），其余条目抽查（GATE-02 lane.cts:1380、DEBT-05 CLI-TOOLS.md:1568）与 checker 引用区间一致；合同 9 条 id 与 REQUIREMENTS 9 条 1:1（GATE-01 复选框未勾、Traceability Partial，口径老实）。

## WARNING（登记 v2.1 must-haves，不挡本轮结案）

1. **合同文件本身损坏时覆盖度检查 fail-open**：runIntegrationCheckLane 解析 INTEGRATION-CONTRACT.json 时 JSON 损坏被 catch 忽略、entries 缺失/为空/id 非字符串时 contractIds 为空，missingContractIds 恒为空——只要 checker 引一条真引用并写 VERDICT: PASS 就能过。buildIntegrationContract 也不拒多余 entry（只查 missing，不查 extra），「1:1」实际是「≥」。当前合同文件完好、9/9 真覆盖，本轮结论不受影响；但这是 anti-cheat gate，v2.1 应改 fail-closed：合同解析失败/条目为空/重复 id 直接 FAIL，build 时 extra id 报错，并补回归测试。
2. **STATE 残留清单已过时一处**：Pending Todos 仍把 IN-02（duplicate-ID guard）列为 v2.1 待办，但本轮已实修并有测试；Session Continuity 的 Next action 也停在 audit 前。complete-milestone 归档前顺手对齐，避免归档历史自相矛盾（IN-01/IN-03 仍为真残留，保留）。
3. **AUDIT 的「11/11 targeted integration tests passed」无产物落盘**：INTEGRATION-CHECK.md 不含测试结果，测试文件只有 2 个 test() 块（含多子断言），11 的口径无法从落盘材料复算；AUDIT frontmatter status=passed_with_partial_gate01 亦在终审前先行（正文写 awaiting gate，未实际僭越）。结案依据是真派 checker + 本报告，不靠这句；v2.1 起测试声称附命令与输出文件，或删数字只写命令。

## 已核成立

- 结案权未僭越：ROADMAP v2.0 仍 🚧 in progress；STATE/AUDIT 均标 pending_external_review / awaiting gate；Phase 4/5 Complete 有各自 PASS 报告（VERIFY-phase4-fix、VERIFY-v3-phase5-fix，blocker 0）。
- GATE-01 Partial 四处一致（REQUIREMENTS/AUDIT/ROADMAP/05-VERIFICATION：contract 80.32 / loop 84.17 / verify 81.38 / lane 65.13 ratchet 65），未写全过。
- v2.1 残留登记齐：W1-CI、WIN-01、lane 80%、contract buffer、IN-01/IN-03、LANE-04/05、Skill（IN-02 见 WARNING 2）。
- logbook-audit 声称 {ok:true, entries:[]} 与无 DISPATCH-LOGBOOK.jsonl 现状不矛盾（自报，INFO）。

## 总评（白话）

上一轮卡住的那句话现在有证据了：外部 opencode 真的在代码修完后跑了一轮集成检查，46 条引用逐条验过、9 条需求逐条点名，时间链一环扣一环；顺带修的三个 fail-open 洞（漏查一条也能过、重复 id 静默覆盖、裸文件名误判）代码和回归测试都在。**实际后果：v2.0 可以结案了，/gsd-complete-milestone 放行；GATE-01 的 lane 65% 仍是明账 Partial，进 v2.1 继续打，不影响结案。影响范围：WARNING 1 是合同文件被弄坏时才会触发的理论漏洞，当前文件完好，不影响这份 PASS，但 v2.1 第一批应修。用户要不要动手：不用你动手，让 Gemini 执行 complete-milestone 并把 3 条 WARNING 登记进 v2.1 must-haves 即可。** ✅
