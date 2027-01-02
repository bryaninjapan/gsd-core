# REVIEW：Phase 5 规划关口方向终审第 1 轮（2026-12-29 10:12 JST 巡检）

审查对象：`REVIEW-REQUEST.md`（modified_at 2026-12-29T01:08:30Z，stage: planning、target: phase5、zero_warning: false，note 声称内部 gsd-plan-checker 0 blockers / 0 warnings）。实读请求清单全部 7 个文件（05-CONTEXT、05-RESEARCH、05-01-PLAN、05-02-PLAN、VERIFY-phase4-fix、REQUIREMENTS、ROADMAP），并抽查 PC 上 `package.json`、`stryker.config.mjs`、`src/` 目录核 research 真实性。规划关口按用户拍板收窄为方向审查五项，不重查内部 plan-check 的执行性维度。

轮次：`.planning/muse/` 无 phase5 既有报告，本轮 round=1，报告名 `REVIEW-phase5.md`。zero_warning=false，只比 BLOCKER。

先说结论：**verdict=ISSUES，BLOCKER 2、WARNING 5，next=fix，先别开工。** 四个 GATE 的数字口径（80%、20 样本、0 BLOCKER 偏差、半行守卫、1:1 映射）都原样带进来了，没偷改阈值；卡住的是两件方向问题：一是 Phase 4 残留 W1（CI 证据）查出了「根本没有 CI run」这个新事实，却没进任何 plan 的 must-haves，等于残留被静默放下；二是 GATE-02/03/04 在 plan 里做成了「库函数 + CLI 子命令」，但 CONTEXT 锁定的强制接线（拦模型切换、milestone 审计自动汇总、evidence 真核验）没有对应的 task，gate 建好了却没人被它拦——这正是 Phase 5 要防的 test theater，规划层先漏了。

---

## 方向五项逐条判定

### 1. locked decision 有没有被偷改 ⚠️ 部分
- 阈值与范围没偷改：`thresholds.break: 80`（05-01 must_haves）、20 样本 + 0 parse / 0 BLOCKER / ≤1 WARNING（05-02 must_haves）、baseline `nararouter/gpt-6-luna-free`、logbook 半行守卫 + `allowedPaths` 排除 + `extraProtectedPaths` + ESCALATED、integration contract 字段与 1:1 映射、LANE-04/05 与 WIN-01 继续 defer 到 v2.1——都与 05-CONTEXT 一致。`src/dispatch/` 整合（Option A）与保留 `src/dispatch-isolation.cts` 也照办。
- **GATE-01 的实现路线被换了，但合同文本没跟上**：CONTEXT §1、REQUIREMENTS GATE-01、ROADMAP 成功标准 1 都写 `command` runner、变异 `src/dispatch-{contract,loop,verify,lane}.cts`、经 `npm run test:mutation` 暴露；plan 改成 tap-runner 变异编译产物 `gsd-core/bin/lib/dispatch/*.cjs`、新脚本 `test:mutation:dispatch`。换路线本身有依据（见第 2 项，仓库既有 ADR-457 就是变异 `.cjs`），我不反对；问题是三份合同文件一个字没改、plan 里也没有改它们的 task。完成关口时拿哪份文本对账？这就是上一轮 W3 的「两张皮」重演。修法二选一：plan 加 task 把 CONTEXT/REQUIREMENTS/ROADMAP 的 GATE-01 口径改成 tap + 编译产物 + 新脚本名，或改回 command runner。别带着矛盾开工。→ 计入 WARNING 1（路线有据、文本未同步，暂不升 BLOCKER）。
- W3 同义词清单 plan 比 CONTEXT 多了 `PASSED`、`NO ISSUES FOUND`（05-01 Task 1.5 vs CONTEXT §4）。这是选了上一轮 VERIFY 给的「把合同补齐」路线，方向可接受，但 CONTEXT 清单也要同步补齐，且文档必须写清标题相邻 + 矛盾守卫 + `status:` 行的适用范围，不能只列词表把口径写宽。→ WARNING 2。

### 2. research 结论是否真实 ⚠️ 大体真实，一处未验、一处遗漏
- 已核实：`package.json` 确有 `@stryker-mutator/core ^9.6.1`、`@stryker-mutator/tap-runner ^9.6.1`、`mutation-testing-metrics ^3.7.3` 与 `"test:mutation": "stryker run"`；`stryker.config.mjs` 确为 tap + `coverageAnalysis: 'perTest'` + 变异 `gsd-core/bin/lib/**/*.cjs`（ADR-457 注释明说变异已构建产物、避免逐 mutant 重编）；`src/dispatch-{contract,loop,verify,lane}.cts` 与 `src/dispatch-isolation.cts` 均存在。research §1/§2 的存量描述属实。
- **未验**：Windows spike 只验了「失败诊断」（默认 config 拷 5458 文件、在 `.opencode/plugins` EPERM，`task-2661.log` 不在请求清单内，我未能复核日志原文）；提出的 `ignorePatterns` 修法**没有跑过**，research 却写成「avoiding EPERM」既定事实，REQUEST note 更写「verified Windows Stryker spike diagnosis」。诊断 verified ≠ 修法 verified。CONTEXT 锁的是「planning MUST include an upfront spike task verifying ... runs cleanly on Windows **before full execution**」；plan 把 spike 放在 05-01 Task 2 内部、模块搬迁（Task 1）之后，且没有 spike 失败时的停损/回退分支。若 `ignorePatterns` 治不好 EPERM（例如 sandbox 仍要拷 `gsd-core/bin/**` 里的链接或权限文件），执行会卡在 Task 2 中段无预案。→ WARNING 3：spike 提前到搬迁之前或独立成 Task 0，并写明失败分支；research/note 把「修法未验」如实标注。
- **遗漏**：research 没提仓库已有的变异基础设施——`scripts/mutation-matrix.cjs`（per-module minScore ratchet、fail-closed 的 `MUTATION_BREAK`/`MUTATION_TEST_FILES` 解析）、`scripts/check-mutation-score-ratchet.cjs`，且默认 config 的 mutate glob 本就覆盖 `gsd-core/bin/lib/**/*.cjs`（dispatch 四模块不在 UNMUTATED 名单里）。新建 `stryker.dispatch.config.mjs` 等于在既有 ratchet 之外另起一套：新 config 的分数不进 ratchet、模块搬到 `lib/dispatch/` 后 mutation-matrix 的既有登记是否还对得上，plan 只字未提。要么说明为何不用既有矩阵登记 dispatch 的 80 分 floor，要么把登记/对齐写进 task。→ WARNING 4。
- CI 一节（research §3）：`gh run list --branch my-feature` 返回无 run，我无法在本机复跑 `gh` 复核，但该结论与上一轮 W1「CI 证据拿不到」方向一致，且是自曝其短、无造假动机，按真实采信。问题不在真实性，在处置——见第 3 项 BLOCKER 1。

### 3. 上一轮残留有没有带进 must-haves ❌ W1 掉了（BLOCKER 1）
上一轮 VERIFY-phase4-fix 的 3 条 WARNING：W2（code-review-fix 配置 fail-closed）✅ 进 05-01 must_haves + Task 1.4；W3（同义词对齐）✅ 进 must_haves + Task 1.5；**W1（CI 全量 test:unit + lint:ci:checks 证据）❌ 两个 plan 的 must_haves、tasks、success_criteria 全无**。research §3 查出更重的事实——`my-feature` 分支根本没有 GitHub Actions run——处置却只有一句「will be recorded honestly in Phase 5 VERIFICATION.md」，没有任何 task 负责记录、更没有 task 处理前提崩塌：REQUIREMENTS 的 B1-residual 明写「v2.0 maintains targeted Windows suites + **CI ubuntu-latest full test:unit**」，ROADMAP/REQUIREMENTS 的 Phase 4 Complete 也建立在「CI 兜底全量」之上。现在 CI 不存在，这个兜底是空的。CONTEXT §4 对 W1 的锁定动作是「Record actual CI status」——记录本身也没进 plan。照此开工，Phase 5 完成关口 W1 必然再次悬空，且 v2.0 的 standing gap 文本继续写着不存在的 CI。**修法**：plan 加 must_have + task，明确 W1 处置三选一并落盘——(a) 启用/触发 Actions 并记录真实 run 结果；(b) 用户拍板接受无 CI，把 REQUIREMENTS B1-residual 与相关文本改成如实口径（全量 test:unit 无兜底、风险明写）；(c) 本地/其他环境补跑全量并记录。选哪条是用户决定，但 plan 不能不选。

### 4. 验收标准有没有相对 ROADMAP/REQUIREMENTS 缩水 ❌ 强制接线缩水（BLOCKER 2）
数字没缩水，接线缩了。CONTEXT 锁的是「gate 能拦人」，plan 交付的是「gate 的零件」：
- **GATE-02**：CONTEXT「Block model switching (`review.models.opencode`) / fail `dispatch-calibrate`」。plan 只有 `evaluateCalibrationSuite` + `runModelCalibrationHarness`（「persisting calibration result if passed and refusing model switch on failure」）+ `dispatch-loop calibrate` CLI。没写：校准结果存哪、与哪个 model id 绑定、有效期多久、dispatch 正式 run 时谁检查「当前配置模型是否已校准通过」。结果就是：改 config 换个未校准模型直接跑 dispatch，没有任何东西拦；甚至校准 A 模型的结果可能被 B 模型冒用。这不是 block switching，是一个可绕过的自检命令。另：20 样本的「live probe」怎么把样本喂给模型、期望 severity 如何判定，plan 未定义，Test 1 只测注入结果的 evaluator——样本若只是喂给 parser 的固定文本，测的就不是模型校准。**修法**：must_have 写明强制点（dispatch run / config 读取路径校验校准记录的 model id + 时效，未校准 fail-closed）与 live probe 的样本投喂/判定方式，并有对应 task 与测试。
- **GATE-03**：CONTEXT「`audit-milestone` / Milestone Gate 3 MUST aggregate `--force` entries across all phase logbooks」。plan 只有 `aggregateForceLogbookEntries` 函数 + `dispatch-loop logbook-audit` CLI，files_modified 里没有任何 audit-milestone workflow 文件。没人调用的聚合函数不构成 milestone 审计。**修法**：把聚合接进 audit-milestone 流程（或明写由哪个关口步骤强制调用并 fail-closed），进 must_haves。
- **GATE-04**：CONTEXT/REQUIREMENTS 要「verified `file:line` evidence」。plan 的 `runIntegrationCheckLane` 只「parses PASS/FAIL + file:line evidence、failing closed on missing file:line evidence」——验的是格式存在，不是 file:line 真实存在、内容与 contract 相符。编一个 `src/foo.cts:9999` 就能过。另：`buildIntegrationContract({touchpoints})` 的 touchpoints 由调用方传入，CLI 路径下谁生成、registration obligations 与 workflow wiring 如何枚举、「active requirements」含不含已 Complete 的 DEBT-01..05 与 deferred 项，plan 未定义，1:1 检查有自证自的空间。**修法**：must_have 写明 evidence 的真实性核验（文件存在 + 行号在范围内，至少这一层）与 touchpoints 的生成来源/枚举口径。
三条同属「must_haves 声称的 truth 强于 tasks 实际交付」，合并记 1 个 BLOCKER。内部 plan-check 查的是 task 可执行性，这类 truth-vs-task 缩水正是方向终审要拦的。

### 5. 范围有没有膨胀 ✅ 基本没有
`src/dispatch/` 整合是 CONTEXT Option A 锁定项，不算膨胀；新增 `logbook-audit`/`calibrate`/`integration-check` 三个 CLI 子命令是 GATE 的必要接线面；deferred 三项没被偷偷捞回来。唯一提醒：模块搬迁的引用面 plan 只列了 `gsd-tools.cjs` + 5 个 dispatch 测试，但 research 自己提到 `scripts/lint-test-file-count.cjs`，仓库还有 mutation-matrix、docs、workflows 等可能引用 `dispatch-*.cjs` 旧路径；05-01 的 verify 只有 build+lint+dispatch 测试，static checks 要到 05-02 才跑。搬迁 task 应先全仓 grep 旧路径引用并把命中文件纳入 files_modified，05-01 verify 加 static checks，别把断链留到 05-02 才发现。→ WARNING 5。

## 其他 WARNING（不挡开工、完成关口会看）
- 变异范围只含旧四模块：05-02 新增的 `calibration/logbook/integration-lane` 三个 anti-cheat 模块不在 mutate scope 内，05-02 verification 重跑 `test:mutation:dispatch` 仍只测旧四件——新 gate 自己的代码逃过变异门禁。CONTEXT 锁定范围确为四模块，所以不记偷改；但建议 plan 明写这是已知盲区并登记后续扩围，或顺手把三新模块纳入（阈值不变）。另 CONTEXT 要求 mutation report「MUST explicitly state exact scope」，plan 只在 done 里写「(scope explicitly recorded)」，落点（SUMMARY/VERIFICATION）应写死。→ 并入 WARNING 4 一并处置亦可，单独记为 WARNING 5 之外的附带项，完成关口查。
- logbook 的 per-phase 路径构造（`.planning/phases/<phase>/` 如何由 lane 解析）、「atomic append」的实现口径（validate-then-append 的竞态、半行损坏后 fail-closed 的修复路径）plan 未写；方向无误，执行细节由内部环把关，完成关口抽查。

## 总评
**方向大体对、数字没缩水，但两个 BLOCKER 不修不能开工**：(1) W1/CI 残留必须进 plan 并选定处置，否则 v2.0 的 CI 兜底前提是假的、完成关口必再卡；(2) GATE-02/03/04 必须把「拦人」的强制接线写进 must_haves 与 tasks，否则 Phase 5 交付的是三个可绕过的自检零件，与 anti-cheat 的立项目的自相矛盾。WARNING 5 条（GATE-01 合同文本同步、W3 清单同步、spike 提前+失败分支、既有 mutation ratchet 对齐、搬迁引用面全查）建议本轮一并改 plan，改完发新 REQUEST 走 VERIFY 复查。停损：round=1，未触发。✅
