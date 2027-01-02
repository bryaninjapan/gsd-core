# VERIFY-v4：Phase 3 完成阶段终审第 5 轮（2026-12-28 23:55 JST 巡检）

审查对象：`REVIEW-REQUEST.md`（modified_at 2026-12-28T14:42:09Z，stage: completion、target: phase3、zero_warning: false，note 声称修完第 4 轮 `VERIFY-v3-phase3-fix.md` 剩余 2 条 BLOCKER）。实读请求清单全部文件（dispatch-contract/lane src 与测试、ARBITRATION-phase3-decided、03-CONTEXT、03-02-SUMMARY、03-VERIFICATION、REQUIREMENTS、ROADMAP、STATE）及上一轮报告，并核编译产物时间：`gsd-core/bin/lib/dispatch-contract.cjs` 14:42:23Z、`dispatch-lane.cjs` 14:43:37Z，均晚于对应 src（14:41:41Z / 14:43:19Z）。未在用户 PC 执行测试（Windows app 无 shell），通过数为自述，只核断言存在、数字自洽与代码逻辑。

轮次：完成关口既有 REVIEW-phase3、VERIFY-phase3-fix、VERIFY-v2、VERIFY-v3，本轮 round=5。zero_warning=false（仲裁 §1），WARNING 不挡结案，只比 BLOCKER。

先说结论：**第 4 轮 2 条 BLOCKER 均已真修，BLOCKER 2→0。verdict=PASS，next=proceed。结案权守住了：STATE/ROADMAP Phase 3/VERIFICATION/SUMMARY/REQUIREMENTS 全部 pending_external_review、Phase 3 checkbox 未勾，本 PASS 后方可标 Complete。WARNING 16 条（zero_warning=false 不挡）登记下一阶段，其中本轮新记 3 组见下，标 Complete 前须先把 SUMMARY/VERIFICATION/STATE 的轮次与测试数字同步到第 5 轮实际运行结果（见 W-新2）。**

---

## 逐条判定

### BLOCKER-1（第 4 轮）偷锁非原子 + 丢锁不叫停 —— 已修 ✅
- 偷锁改为互斥临界区：`.steal` wx 锁串行化 stealer（dispatch-lane.cts acquireControllerLock，stealLockPath openSync 'wx'），临界区内复查 stale + pid 已死双条件，再 `retryRenameSync(lockPath, claimPath)` 把旧锁原子 rename 到唯一 claim 名、删 claim、wx 创建新锁。两个 stealer 并发偷同一把死锁时只有一个进临界区，另一个见 steal pid 存活直接抛 holds lock；rename 窗口内普通 acquirer 抢先 wx 成功时 stealer 的 wx 失败抛错、单持有不双持有（fail-closed 方向）。
- 生产路径已接丢锁 abort：`runDispatchLoopController` 传 onToken + onHeartbeat（active=false 置 lockLost），且不只靠心跳——`isControllerLockHeld()` 每次 persist 前、循环顶部、verify/check/write role 返回后都复读锁文件比对 token，`persistOrThrowIfLockLost` 丢锁即抛错不写 state，catch 在 lockLost 时返回 ok:false。旧 controller 不再不知情继续写。
- 回归测试真断言：stale 死 pid 锁被偷且新锁 token 为本 pid、活 pid 过期 mtime 仍拒绝（tests/dispatch-lane.test.cjs:430-439）；生产 controller 中途锁被换 token 后 abort、error 匹配 /Controller lock lost/、foreign 锁不被删（:442-470）。
- 残留降 WARNING（W-新1）：`.steal` 锁自身的 stale 接管仍是 unlink→wx 非原子，且 finally 无条件 unlink stealLockPath 不验 token。需「stealer 崩在临界区留下死 .steal + 两个进程并发接管 + 精确交错」才可能双进临界区，且 persist 前 token 复读会让败者 abort 写 state，后果有界；与上一轮「两个 stealer 偷同一把死锁」是不同量级的窗口，不再记 BLOCKER。下一阶段修法：.steal 接管也走 rename-to-claim、finally 验 token 再 unlink。并发偷锁真并发测试仍缺（现有为单进程顺序断言），一并登记。

### BLOCKER-2（第 4 轮）未知 severity 被 id 前缀掩盖 —— 已修 ✅
- `normalizeSeverity`（dispatch-contract.cts:109-134）顺序已改：已知词（BLOCKER/CRITICAL/WARNING/INFO）先判，其后非空未知词一律 `{severity: null, drifted: true}`，前缀回退只在 severity 缺失（空）时才走。`WR-01+FATAL`、`IN-01+FATAL` 不再降 warning/info。
- ledger 路径对账：`openFindingToNormalized`（contract:455-459）对 `!norm.severity || norm.drifted` 升 critical + driftDetected=true，故上述组合经 loadOpenFindingsWithHistory 必为 critical+drift，代码逻辑闭合。
- 回归测试真断言：normalizeSeverity('FATAL','WR'/'IN') 均为 null+drifted，parsePlanIssuesToFindings 的 WR-01/IN-01+FATAL 均为 critical+driftDetected（tests/dispatch-contract.test.cjs:451-466）。
- 小缺口记 WARNING（W-新3）：上一轮要求补的 loadOpenFindingsWithHistory ledger 路径测试仍未补，现有覆盖是 unit + plan 解析器；代码已逐行对账确认，但回归网少一层，下一阶段补。

### 结案权 —— 守住 ✅
STATE status pending_external_review、ROADMAP Phase 3 checkbox 未勾且 Progress 表标 pending_external_review、VERIFICATION status pending_external_review、SUMMARY completed: pending_external_review、REQUIREMENTS Phase 3 五项 checkbox 未勾。无僭越。8 条 deferred WARNING 仍登记 STATE Next-Phase Must-Haves，符合仲裁 §1。本报告 PASS 后 Gemini 方可标 Complete/passed。

## WARNING（zero_warning=false，不挡结案；登记下一阶段）

沿用第 4 轮 13 条（deferred 8 条 W2/W3/W4/W5/W8/W9/W10/B1-residual + PASSED 任意行触发、backlog 政策文本 drift 例外未声明、验收清单 8/8 三处不齐、ROADMAP 顶部旧表述未同步、review.timeouts.opencode 无上限等 5 组），本轮新记 3 组：

1. **W-新1** `.steal` stale 接管 unlink 非原子 + finally 无条件 unlink 不验 token + 无真并发偷锁测试（见 BLOCKER-1 残留）。
2. **W-新2** 文档与时序未同步第 5 轮：SUMMARY/VERIFICATION/STATE 仍写「awaiting Round 4」、25/25 为第 4 轮数字（verified 14:35Z，早于本轮代码 14:41–14:43Z）；且 dispatch-lane src/测试 modified 14:43:19Z/14:43:22Z 晚于请求落盘 14:42:09Z 约 70 秒——请求先于 lane 修复落盘完成。标 Complete 前必须：重跑 targeted suites 并把 SUMMARY/VERIFICATION/STATE/ROADMAP 同步为第 5 轮实际数字与 PASS 结论；若重跑数字与 25/25+530/533+8/8 不符，以实际为准并回报考知，不得沿用旧数结案。今后 REQUEST 应在代码与测试全部落盘后再放。
3. **W-新3** ledger 路径（loadOpenFindingsWithHistory）WR/IN+FATAL 回归测试未补（见 BLOCKER-2 小缺口）。

warning_count 口径：13（沿用）+ 3（新记）= 16。

## 总评

**两条残留 BLOCKER 都按上一轮开出的修法真修了：偷锁有了互斥临界区+原子 rename、丢锁在生产路径 abort 且每次写 state 前复读 token；未知 severity 先判 drift、前缀只兜底缺失。BLOCKER 4→2→0 收敛。verdict=PASS，next=proceed，Phase 3 可结案——条件是先按 W-新2 同步文档与实际测试数字再标 Complete，WARNING 16 条进下一阶段 must-haves。** ✅
