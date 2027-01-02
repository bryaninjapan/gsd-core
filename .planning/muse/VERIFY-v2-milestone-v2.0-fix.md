# VERIFY-v2-milestone-v2.0-fix — Milestone v2.0 完成关口复查（round 3，2026-12-30 14:26 JST 巡检）

- 审查对象：REVIEW-REQUEST.md（modified_at 2026-12-30T05:21:59Z，stage=completion，target=milestone-v2.0，zero_warning=false，note 声称 HEAD b53cbd28d；.git/refs/heads/my-feature 实读 b53cbd28d3f107ce47ea3cb0d2ab4b5b9cd45be9，一致）。实读 REQUIREMENTS/ROADMAP/STATE/v2.0-MILESTONE-AUDIT/INTEGRATION-CONTRACT.json/INTEGRATION-CHECK.md、src/dispatch/{contract,integration-lane,lane}.cts、tests/dispatch-{contract,integration-lane}.test.cjs 相关段、编译产物时间、opencode.log 时间链。home-repo 本轮无请求。
- 轮次：该对象既有报告 2 份（REVIEW-milestone-v2.0.md round 1 ISSUES；VERIFY-milestone-v2.0-fix.md round 2 PASS，BLOCKER 0 / WARNING 3），本轮 round=3。note 自称「Round 2」，与报告文件数计的 round 3 不一致，以文件数为准。zero_warning=false，只比 BLOCKER。
- 结论：**verdict=ISSUES，BLOCKER 1 / WARNING 4，next=arbitration。** 加固本身与真派集成检查都成立，但 contract.cts 在 round 2 PASS 之后又改了，GATE-01 contract 的 80.32% 是旧代码的分数、新 HEAD 未复验——REQUEST/STATE/AUDIT 自己都写了 pending。复验完成（或用户仲裁接受风险）之前，不许 /gsd-complete-milestone。round 3 BLOCKER 由 0 变 1，按停损规则转仲裁。

## BLOCKER

### B1 GATE-01 contract 分数已过期：contract.cts 改后 Stryker 未复验
- 证据：src/dispatch/contract.cts modified 2026-12-30T05:09:39Z、编译产物 contract.cjs 05:10:30Z，均在 round 2 PASS（13:57 JST）之后；新增 verdictPassRe/verdictFailRe 分支（contract.cts hasExplicitPassMarker 内）。REQUIREMENTS/ROADMAP/AUDIT 写的 contract 80.32%（killed 995，Mac 258657ce0）是改前代码的成绩，缓冲只有约 0.32 个百分点。REQUEST note 明写「contract.cts Mac Stryker >=80% re-verification pending user run on b53cbd28d」，STATE/AUDIT 同步披露 pending——披露老实，但等于承认结案依据里有一项未验证。lane.cts 同批改了 prompt（05:09:43Z），lane 65.13% 同样是旧分，只是它本来就是 Partial ratchet，影响小一号。
- 为什么是问题：GATE-01 Partial 的口径是「contract/loop/verify >=80，lane 65 ratchet」。现在 contract 在新 HEAD 上是否还 >=80 没人知道；直接 complete-milestone 就是把旧分数归档成新代码的成绩，正是状态如实性要拦的。新增分支带了回归测试（dispatch-contract.test.cjs:2147 verdict parsing 用例，覆盖 bare/bold/FAIL 优先/prose 不匹配/fail-closed），分数大概率不差，但「大概率」不是变异门禁的验收方式。
- 解法（仲裁三选一，推荐 1）：
  1. **用户在 Mac mini M4 对 b53cbd28d 跑 contract（顺带 lane）Stryker**，把分数写回 REQUIREMENTS/STATE/AUDIT 后再发一轮 REQUEST。利：结案依据完整，离 v2.0 真结案最近；弊：要用户动手跑一次，约一轮巡检的等待。
  2. 用户仲裁接受风险、按旧分结案，contract 复验登记 v2.1 第一批。利：马上能 complete；弊：归档分数与归档代码对不上，v2.1 开局先还一笔验证债，anti-cheat 里程碑以未验证结案，口径自伤。
  3. 回退 contract.cts/lane.cts 的 VERDICT 统一改动，回到 round 2 PASS 的代码直接结案。利：不用跑 Stryker；弊：丢掉已验证的 bold 容错加固（checker 写 **VERDICT: PASS** 会再次误判 FAIL），为结案牺牲真修复，不推荐。

## 已核成立（加固与真派）

- 真派时间链闭合：源码 05:09:39–46Z → 测试 05:09:50–05:10:08Z → 编译产物 05:10:30–31Z → opencode `run --agent plan --model nararouter/gpt-6-luna-free` run=7c4c48ea 于 05:18:22Z 启动 → INTEGRATION-CHECK.md 落盘 05:21:21Z（61 verified citations，9/9 WIRED，末尾 bare `VERDICT: PASS`）→ STATE 05:21:52Z / AUDIT 05:21:55Z → REQUEST 05:21:59Z。此前 05:14:50Z 有一次同参数 run=5bfa02a4，05:17:25Z wait 返回 499 后重跑，AUDIT 未提这次失败尝试（见 WARNING 2），但最终产物确由外部 session 产生，不是自审冒充。
- bold 容错 fail-closed 成立：integration-lane.cts hasPass/hasFail 均锚定行首、容忍 ** 包裹，hasFail 优先（`!hasPass || hasFail` 判 FAIL）；contract.cts 先 strip fences/缩进/引用、否定词与 verdictFailRe 先行拦截，findings 存在时 explicitPass=false。prompt 三处统一 bare VERDICT（lane.cts:585/587 check 与 code-review、integration-lane prompt 段）。回归测试覆盖 bare/bold 四变体、FAIL 优先、prose 不匹配、缺 verdict fail-closed、覆盖度缺 id、重复 id、basename unique/ambiguous/traversal（dispatch-integration-lane.test.cjs 3b/3c/4 段）。本巡检无 PC shell，未亲自重跑测试，通过与否为施工方自报；测试断言的是真判定逻辑（mock 的只是 asyncSpawn），不是形式覆盖。
- 结案权未僭越：ROADMAP v2.0 仍 🚧 in progress；STATE status=milestone_audit_complete_pending_external_review；AUDIT 正文 awaiting Muse gate。GATE-01 Partial 四处一致，未写全过。
- 引用相关性抽查成立：integration-lane.cts:330 附近确为 missingContractIds 覆盖度判定，contract.cts:885 起确为 hasExplicitPassMarker，lane.cts:585/587 确为统一 VERDICT prompt。

## WARNING（zero_warning=false，不单独挡结案；B1 仲裁时一并处理）

1. **round 2 WARNING 1 未修：合同文件损坏时覆盖度检查仍 fail-open**。integration-lane.cts 解析 INTEGRATION-CONTRACT.json 的 catch 仍是 `// ignore malformed contract JSON here`，entries 缺失/为空时 contractIds 为空、missingContractIds 恒空；buildIntegrationContract 仍不拒 extra entry，「1:1」实际是「≥」。当前合同完好（9 条），不影响本轮真派结论；登记 v2.1 fail-closed 化并补回归测试，不要在结案前再改代码触发新一轮复验。
2. **AUDIT 数字对不上**：写「all 10 contract entries covered」，合同实为 9 条（DEBT-01..05 + GATE-01..04）；「11/11 targeted integration tests passed」仍无命令/输出落盘（round 2 WARNING 3 未修）；05:14 首跑 499 失败未提。结案前把 10 改 9、测试声称附命令或删数字。
3. **round 2 WARNING 2 未修：STATE 残留清单过时**。Pending Todos 仍把 IN-02（duplicate-ID guard）列 v2.1 待办，但已实修有测试；Session Continuity 的 Next action 仍停在 audit 前。complete-milestone 归档前对齐（IN-01/IN-03 仍为真残留，保留）。
4. **DEBT-04 规矩文字与新实现漂移**：REQUIREMENTS DEBT-04 与 ROADMAP Phase 4 判据 4 仍写 hasExplicitPassMarker「require ## Result/## Summary heading、disallowing bare PASSED anywhere」，但新实现接受无 heading 的 bare/bold `VERDICT: PASS` 行。这是 prompt 统一后的有意设计（fence/引用/否定/FAIL 优先仍 fail-closed），不是偷放行；但合同文字不改，下一轮审查按字面就会判偷改 locked decision。归档前把 DEBT-04 文字补上 VERDICT 标记这一条。

## 总评（白话）

这一轮的活是真的：外部 opencode 真跑了、61 条引用逐条验过、bold 版 VERDICT 不再误杀、FAIL 永远优先，时间链一环扣一环。卡住的只有一件事——改完 contract 解析之后，那个只高出及格线 0.32 分的变异分数还没在新代码上重测，施工方自己也写了 pending。**实际后果：现在直接结案，归档里 contract 80.32% 对应的是上一版代码，v2.0 这个「防假通过」里程碑会以一处未验证收尾。影响范围只在结案这一步，已交付代码不受影响。用户要不要动手：要，三选一——推荐在 Mac 上对 b53cbd28d 跑一次 contract Stryker（顺带 lane），分数回写后发 REQUEST，我复查通过立刻放行 complete-milestone；或你仲裁接受旧分结案、复验进 v2.1；回退加固不推荐。** ⚠️
