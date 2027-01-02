# REVIEW：Phase 4 规划关口方向终审第 1 轮（2026-12-29 02:41 JST 巡检）

审查对象：`REVIEW-REQUEST.md`（modified_at 2026-12-28T17:37:37Z，stage: planning、target: phase4、zero_warning: false，note 声称 DEBT-01..05 规划已过内部 gsd-plan-checker 0 blockers、context 决策 1A/2A/3A locked）。实读请求清单全部文件（04-CONTEXT、04-01-PLAN、04-02-PLAN、VERIFY-v4-phase3-fix、REQUIREMENTS、ROADMAP），并补读 CONTEXT/REQUIREMENTS 引用的 V2-SCOPE-DECISION、NEXT-PHASE-CANDIDATES、VERIFY-milestone-v1.0-fix，抽查源码行号引用（dispatch-contract hasExplicitPassMarker ~863、dispatch-lane strictReadDispatchLoopConfig ~147、acquireControllerLock ~1047，均属实）与现有否定句测试。规划关口按用户拍板只查方向五项，不重查内部 plan-check 的执行性维度。

轮次：该对象无既有报告，本轮 round=1。zero_warning=false，只比 BLOCKER。

先说结论：**verdict=PASS，BLOCKER 0、WARNING 6，next=proceed，可进 execute。** locked decision 没被偷改、12 条 actionable 残留逐条进了 must_haves、验收相对 REQUIREMENTS/ROADMAP 基本没缩水、Phase 5 的东西（Stryker/校准/logbook/Hermes）没被提前塞进来。WARNING 是验收契约的边角没写死，执行时顺手补，不必为此再放一轮规划 REQUEST——但完成关口会逐条对账这 6 条。

---

## 方向五项逐条判定

### 1. locked decision 有没有被 plan 偷改 —— 没有 ✅
- 1A（DEBT-03/W4 每轮 roundBaselineDirtyFiles 基线重置）：04-02 truth 3 + Task 1 Test 3 原样带入（git status 快照存 DISPATCH-STATE、new round/resume 丢已提交/已删、verify 产物与 fixerOnlyDirtyFiles 分离），04-01 补了该字段的 strict 校验。没偷改。
- 2A（DEBT-04/W-r4-passed 严格 PASSED 标题相邻契约）：04-01 truth 1 + Task 1 原样带入（## Result/## Summary 紧邻 standalone PASSED/No issues found.、禁任意行 bare PASSED、剥 ~~~ 与 4 空格缩进、status metadata 须 unquoted/unfenced）；前缀-严重度不一致记 drift severity 也在。唯一放宽是「immediately followed (ignoring blank lines)」——CONTEXT 写 immediately，plan 允许中间空行。Markdown 里标题后空行是常态，这不构成方向偷改，记 INFO 不挡。
- 3A（DEBT-02 timeout cap 600_000 + Phase 4 --force 写 forcedRuns）：04-02 truth 2/5 + Task 1 原样带入，cap 写死 <=600000 没留「or configured max」的后门（REQUIREMENTS 的括号备选被 locked 决策收紧，方向正确）。forcedRuns 的 reason 出处没定义，见 WARNING 3。
- CONTEXT §4 其余 DEBT-01..05 closure rules 逐项在两份 plan 的 must_haves 里找得到对应 truth，无静默删除。

### 2. research 结论是否真实 —— 无 RESEARCH.md，靠上一轮报告 + 抽查属实 ⚠️
Phase 4 目录只有 CONTEXT + 两份 PLAN，没有 RESEARCH.md。CONTEXT 的来源是用户决策 1A/2A/3A + V2-SCOPE-DECISION + VERIFY-v4-phase3-fix——这是还账型 phase，条目全部来自已终审的残留清单，不依赖外部 research 结论，所以缺 RESEARCH 不判材料不足。plan 里引用的源码位置抽查三处全部对得上真代码（见开头），不是编的行号。记 INFO：今后若 plan 引用未抽查的内部细节，完成关口仍以代码对账为准。

### 3. 上一轮残留有没有带进 must-haves —— 12 条 actionable 全带，B1 按拍板挂账 ✅
VERIFY-v4 登记 16 条 WARNING，里程碑终审对账为 13 open（W2/W3/W4/W5/W8/W9/W10/B1-residual/W-r4 三条/W-新1/W-新3）+ 3 resolved。Phase 4 的映射：DEBT-01=W9、DEBT-02=W2+W3+W-r4-timeout-cap、DEBT-03=W4+W5+W-新1、DEBT-04=W-r4-passed+W-r4-backlog-drift+W-新3、DEBT-05=W8+W10，合计 12 条 actionable 全部进了 04-01/04-02 的 must_haves 与 behavior 测试项（逐项核对无遗漏：含 .steal rename-to-claim+token finally、并发偷锁+mtime 测试、ledger WR/IN+FATAL 回归、refuseIfOverCap 真断言、resolve 精确 slot+missing 非静默）。B1-residual 按 V2-SCOPE-DECISION §3 维持 targeted+CI、登记挂账，CONTEXT 明写，不算漏带。NEXT-PHASE-CANDIDATES 的用户新增项里 AUTO_MODE 接线已并入 DEBT-01，其余四项（变异/校准/logbook/integration lane）按 V2 方案 A 进 Phase 5，plan 没提前做、也没丢——REQUIREMENTS GATE-01..04 有登记。里程碑终审的 3 条文档 WARNING 没进 plan，见 WARNING 5。

### 4. 验收标准有没有相对 ROADMAP/REQUIREMENTS 缩水 —— 基本没有，边角见 WARNING ⚠️
ROADMAP Phase 4 四条 Success Criteria 与 REQUIREMENTS DEBT-01..05 的 Verify 行，逐条能在 plan 的 verification/success_criteria 找到对应 targeted suite + lint:ci:checks。两处边角缩水记 WARNING 不记 BLOCKER，理由是现有代码/测试网还兜着：
- DEBT-04 REQUIREMENTS 写了「multi-line contradictions」，CONTEXT 与 04-01 的 must_haves 都没带这句（WARNING 1）。
- 成功标准只写 targeted suites 全绿，没写 CI 全量 test:unit（WARNING 4）。

### 5. 范围有没有膨胀 —— 没有 ✅
两份 plan 的 files_modified 全部落在 dispatch 四模块 + 三个 workflow + CLI-TOOLS + 对应测试内。forcedRuns 是 CONTEXT 3A 明写的 Phase 4 过渡动作，不是把 Phase 5 的 logbook 提前；Stryker、校准、logbook 隔离、LANE-04/05 都留在 deferred。04-01 扩的前缀不一致判定（IN-*+WARNING、CR-*/BL-*+INFO 也记 drift）超出 CONTEXT 的举例范围，方向是收紧不是膨胀，但有误报风险，见 WARNING 6。

---

## WARNING（zero_warning=false，不挡 execute；完成关口逐条对账）

1. **DEBT-04「multi-line contradictions」没进 must_haves**：REQUIREMENTS DEBT-04 明写 disallowing「multi-line contradictions」，04-01 truth 1 与 Task 1 behavior 都没提。现有代码有否定句守卫（dispatch-contract.cts hasExplicitPassMarker 的 NOT PASSED/BLOCKERS REMAIN 等正则）、现有测试也覆盖 negated prose 且 plan 的 verify 跑整份 dispatch-contract.test.cjs，所以重写时若误删守卫会被现有网抓住——这才不记 BLOCKER。执行时请在 04-01 补一条显式用例：`## Result\nPASSED\nBLOCKERS REMAIN`（及 code-review 版）不得 explicitPass，把 REQUIREMENTS 的原话落进测试名。
2. **workflow 非 CONVERGED 分支的保留没写进 must_haves**：04-02 truth 1 只写「failed dispatch-loop run without DISPATCH-STATE.json」fail closed。现有 plan-phase.md 的语义是：有 state 且 ESCALATED/CONFLICT 时呈报用户走 resolve、只有 CONVERGED/ESCALATED_PROCEEDED 才 proceed。plan 的 action 没说要删这段，但 must_haves/测试也没钉住它，改 workflow 时容易把「非零退出但有 state」误处理成继续往下走。执行时 workflow markdown 检查应加一条：三份 workflow 均保留 ESCALATED/CONFLICT 不 proceed 的分支断言。
3. **forcedRuns 的 reason 出处未定义**：CONTEXT 3A 与 04-02 都写 `{timestamp, mode, reason}`，但 plan 没说 reason 从哪来（CLI 参数？固定字符串？），也没说 --force 时若 DISPATCH-STATE.json 还不存在怎么写。reason 若填空串/占位符，Phase 5 logbook 审计接的是一条没信息量的记录。执行前在 plan 或代码注释里定死：reason 来源（建议 --force-reason 或明确的固定语义）+ 无 state 时的落盘方式，测试断言 reason 非空。
4. **成功标准没提 CI 全量 test:unit**：V2-SCOPE-DECISION §3 的口径是「targeted（Windows）+ CI 全量」，B1-residual 挂账的前提就是 CI 那半边。04-01/04-02 的 success_criteria 只写 targeted + lint。完成关口我会查 CI 全量结果；执行时 SUMMARY 应附 CI test:unit 结论，拿不到就明写未验，不得只报 targeted 就声称 DEBT 全关。
5. **ROADMAP 与里程碑文档小项未同步**：ROADMAP Phase 4 仍写「Plans: TBD (pending discuss -> plan)」、Progress 表 0/TBD Not started，plan 已落盘却没同步；VERIFY-milestone-v1.0-fix 的 3 条文档 WARNING（预写时间戳、03-VERIFICATION 旧计数 16、integration 27 计数口径）按 V2 方案「文档小项顺手清」应在本 phase 顺手清或明写已清，plan 里没提。执行时一并同步 ROADMAP 状态，3 条文档项清掉或在 SUMMARY 里逐条交代去向。
6. **前缀不一致判定扩张的误报面**：04-01 Task 1 把 IN-* 声明 WARNING、CR-*/BL-* 声明 INFO 也记 drift。CONTEXT 只举 WR-*+BLOCKER/CRITICAL。IN 前缀配 WARNING 在真实 review 输出里未必是模型漂移（可能是降级后的真实严重度），记 drift 会推高 driftCount、可能触发不必要的 escalation。执行时请用真实样本或既有 ledger 数据验证这组扩张不会误伤；验证不了就收回 CONTEXT 举例的范围，别凭对称性扩大。

INFO：无 RESEARCH.md（见方向 2）；标题与 PASSED 之间允许空行（见方向 1）；maxRounds 上限 plan 写「e.g. <= 10」，具体值执行时定死并写进测试，别留 e.g.。

## 总评

**方向没走偏：1A/2A/3A 原样进 plan、12 条残留逐条有主、B1 按拍板挂账、Phase 5 的门禁没被提前塞、验收只差边角没写死。verdict=PASS，next=proceed，进 execute。WARNING 6 条不挡开工，但完成关口会逐条对账——尤其 1（多行矛盾用例）、3（reason 非空）、4（CI 全量结论）三条，SUMMARY 里要有交代。** ✅
