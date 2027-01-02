# VERIFY：Phase 5 规划关口方向终审第 2 轮（2026-12-29 11:29 JST 巡检）

审查对象：`REVIEW-REQUEST.md`（modified_at 2026-12-29T02:25:08Z，stage: planning、target: phase5、zero_warning: false，note 声称 PHASE5-PLAN-ADVICE 全部条目已处理、真 opencode 规划环 2 轮 CONVERGED）。实读请求清单全部 9 个文件（05-CONTEXT、05-RESEARCH、05-01/02/03-PLAN、DISPATCH-STATE.json、VERIFY-phase4-fix、REQUIREMENTS、ROADMAP），对照上一轮 REVIEW-phase5.md（BLOCKER 2 / WARNING 5）与 PHASE5-PLAN-ADVICE.md，并核 opencode 真派时间链。规划关口按用户拍板只查方向五项，不重查内部规划环的执行性维度。

轮次：`.planning/muse/` 已有 REVIEW-phase5.md，本轮 round=2，报告名 `VERIFY-phase5-fix.md`。zero_warning=false，只比 BLOCKER。

先说结论：**verdict=PASS，BLOCKER 0、WARNING 2，next=proceed，可以开工。** 上一轮两个 BLOCKER 都真改了：CI 处置选了用户拍板的 A 并进了 must_haves+task，三个 gate 的强制接线（拦未校准模型、audit-milestone 汇总 force、file:line 真核验）都写成了带测试的 task；真派证据时间链完整对得上。剩下 2 条 WARNING 是校准强制点的两个小口子，执行时顺手堵、完成关口我会查。

---

## opencode 真派证据 ✅ 时间链完整

- DISPATCH-STATE.json：state=CONVERGED、iteration=2、opencodeSessions 三条——round1 check `ses_d4067a4eaffenwgmx3yZrz9wf5` 02:20:32Z、round1 revise `ses_d40668d33ffelsQcGk0ARlRshO` 02:22:47Z、round2 check `ses_d4063f38effel5Wieus6h21BsH` 02:24:17Z，与 REQUEST note 声称的 session 链一致。
- PC 侧物证：`opencode.db` modified 02:23:32Z、`opencode.db-wal` 02:24:16Z、snapshot 内层目录 `b92d9f7b.../a1ad2016...` modified 02:24:16Z，均落在 session 时间窗内。
- 时间链：plan 初版落盘 01:07Z < opencode 活动 02:20–02:24Z（期间 plan 被 revise 改到 02:21–02:22Z）< 末轮 check 02:24:17Z（晚于最后 plan 修改 02:22:15Z，审的是最终版）< REVIEW-REQUEST 02:25:08Z。成立，不是自述。
- 内部环 round1 抓的 3 critical + 2 warning（BL-PLAN-1..3、WR-PLAN-4/5）在修订后 plan 里逐条可见对应改法（见下），不是空转收敛。唯一小瑕疵：DISPATCH-STATE 里 round1Findings 的 disposition 仍写 open、靠 activeFindings=[] 表达已清——状态语义含糊，记 INFO，执行期顺手把 disposition 语义对齐，免得完成关口对账时吵架。

## 上一轮 BLOCKER/WARNING 逐条判定

- **BLOCKER 1（W1/CI 残留掉队）已修**：05-CONTEXT §4 锁定用户 Option A（`gh workflow run test.yml --ref my-feature`、spending limit=0、结果记 05-VERIFICATION+STATE、CI 红了修不许绕）；05-01 must_haves 第 5 条 + Task 2.2 落成 task，verify 是机器断言（url 非空、status=completed、conclusion=success、startedAt/updatedAt 算 duration），files_modified 也补了 STATE 与 05-VERIFICATION。内部环 WR-PLAN-5 抓的 duration/文件清单缺口也一并补了。
- **BLOCKER 2（gate 只建零件不拦人）已修**：GATE-02 校准记录落点/绑定/时效全写死（`.planning/DISPATCH-CALIBRATION.json`、model+calibratedAt+ttlMs 604800000、passed 及偏差计数），`runDispatchLoopController` 运行时 fail-closed 校验（05-02 must_haves+Task 1，含缺失/不匹配/passed:false/过期四种拒绝测试），失败结果也落盘（finally-safe，内部环 BL-PLAN-1 的修正），live probe 禁注入 runner 冒充（BL-PLAN-2 的修正，05-02 Test 3 + 05-03 CLI Test 1 双处写死）；GATE-03 `aggregateForceLogbookEntries` 接进 `audit-milestone.md` 强制步骤（05-02 Task 2，files_modified 含该 workflow）；GATE-04 contract 由 REQUIREMENTS 确定性枚举 1:1、未映射 fail-closed，`runIntegrationCheckLane` 验 file:line 存在+行号范围、内容相关性明写终审抽查（05-03 Task 1）。三条接线都有 task+测试，不再是自检零件。
- **WARNING 1（GATE-01 合同文本同步）已修**：REQUIREMENTS GATE-01、ROADMAP Phase 5 成功标准 1、05-CONTEXT §1 三处统一为 tap-runner + 编译产物 `gsd-core/bin/lib/dispatch/{contract,loop,verify,lane}.cjs` + `test:mutation:dispatch` + break 80，旧 command runner 口径已清。变异范围（4 模块对 5 测试文件、新三模块不在内）CONTEXT 与 05-03 Task 2.4 都明写。
- **WARNING 2（W3 同义词清单）已修**：05-CONTEXT §4 与 05-01 Task 1.6 清单逐字一致（7 词 + unfenced/unquoted status 行 + heading-adjacent/contradiction-guard 范围），两张皮合上了。
- **WARNING 3（spike 提前+失败分支）已修**：05-01 Task 0 独立在搬迁之前，失败分支写明（记错误、换 tempDirName/command runner、停在重构之前）；RESEARCH §1 如实标注 ignorePatterns 修法未验、Task 0 必须先证明，不再把诊断说成修法已验。
- **WARNING 4（mutation ratchet 对齐）已修**：RESEARCH §1 写明既有 `scripts/mutation-matrix.cjs` ratchet 现状（仅 dispatch-isolation 登记）、新 config 独立执行 80 分门禁、路径变化时检查/更新 matrix；05-01 files_modified 含 `scripts/mutation-matrix.cjs`、Task 1.4 要求记录对齐。
- **WARNING 5（搬迁引用面全查）已修**：05-01 Task 1.1 要求全仓引用审计（source/tests/scripts/docs/workflows/生成物/package 元数据）、审计失败条件与记录落点写明，files_deleted 列全 8 个旧扁平文件（内部环 WR-PLAN-4 的修正），verify 含 static checks，不再拖到下一 plan。

## 方向五项

1. **locked decision** ✅：80% / 20 样本 / 0 parse / 0 BLOCKER 偏差 / ≤1 WARNING / baseline `nararouter/gpt-6-luna-free` / 半行守卫 / controller-only logbook / 1:1 映射 / LANE-04/05+WIN-01 defer v2.1 / src/dispatch 整合 Option A，全部原样，无偷改。opencodeSessions 每轮记录（用户新增拍板）进了 05-01 must_haves+Task 1.3，且要求在调用边界统一埋点+每条路线测试（内部环 BL-PLAN-3 的修正），不是只校验字段形状。
2. **research 真实性** ✅：存量描述与上一轮抽查一致；ignorePatterns 未验如实标注为假设；CI 无 run 的事实与触发条件（next/main/PR+workflow_dispatch）写清，处置与用户 Option A 对齐。
3. **残留带入** ✅：Phase 4 W1/W2/W3 全进 must_haves（见上）；上一轮 BLOCKER/WARNING 全处置。
4. **验收缩水** ✅（2 条 WARNING 见下）：数字与接线均未相对 ROADMAP/REQUIREMENTS/CONTEXT 缩水。
5. **范围膨胀** ✅：新增 05-03 是把 GATE-04+CLI 从原两 plan 拆出，内容仍在 GATE 范围内；deferred 三项没被捞回。

## WARNING（zero_warning=false，不挡开工，完成关口查）

1. **校准强制点两个小口子**：05-02 Task 1.2 写「when `cfg.model` is set and `!opts.skipCalibrationForTest`」才校验——(a) `cfg.model` 未设时走默认模型则不校验，与 CONTEXT「fail-closed if missing」口径有缝；(b) `skipCalibrationForTest` 是运行时开关，plan 没写死生产 CLI 路径不可达。执行时二选一堵死：未设 model 时解析有效模型再校验或直接 fail-closed；skip 开关只许测试注入、CLI 不暴露，并各加一条回归测试。完成关口我会按这两条查。
2. **CI 触发前置没进 task**：spending limit=0 是用户在 GitHub Billing 侧的一次性动作，05-01 Task 2 直接 push+trigger，没写触发前确认该设置。私有仓免费额度内风险低，但开工前请用户确认已设（或执行者在触发前提醒一次），别把「不扣费」建立在假设上。

INFO：DISPATCH-STATE round1Findings disposition=open 与 CONVERGED 并存（见真派证据节）；ROADMAP Phase 5「Plans: TBD」未同步为 3 plans，执行期顺手改。

## 总评

**上一轮卡开工的两件事都真解决了，内部规划环这轮也真派了 opencode 且抓到了真问题（失败校准不落盘、注入 runner 冒充 live probe、session 记录无埋点），修订逐条对得上。verdict=PASS，BLOCKER 0、WARNING 2，next=proceed——可以按 05-01→02→03 开工。** 执行期盯两处：Task 0 spike 若 EPERM 治不好就按失败分支停、别硬闯重构；W1 的 CI run 若红，修完再继续，完成关口拿 run 链接对账。✅
