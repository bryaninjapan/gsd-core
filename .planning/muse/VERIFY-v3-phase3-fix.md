# VERIFY-v3：Phase 3 完成阶段终审第 4 轮（2026-12-28 23:37 JST 巡检）

审查对象：`REVIEW-REQUEST.md`（modified_at 2026-12-28T14:29:44Z，stage: completion、target: phase3、zero_warning: false，note 声称按 `ARBITRATION-phase3-decided.md` 修完第 3 轮 4 条 BLOCKER、8 条 WARNING 登记 STATE）。实读请求清单文档、四份 src 与四份 dispatch 测试相关段、REQUIREMENTS/ROADMAP/STATE/CONTEXT/SUMMARY/VERIFICATION，并核编译产物 `gsd-core/bin/lib/dispatch-*.cjs` 修改时间晚于对应 src（14:27–14:29Z）。未在用户 PC 执行测试（Windows app 无 shell），通过数为自述，只核断言存在、数字自洽与代码逻辑。

轮次：完成关口既有 REVIEW-phase3.md、VERIFY-phase3-fix.md、VERIFY-v2-phase3-fix.md，本轮 round=4。zero_warning=false（仲裁 §1），WARNING 不挡结案，只比 BLOCKER。

先说结论：**B1、B7 真修完，B3、B5 主体修完但各剩一条同类残留通道，note 的「fixed all 4 BLOCKERs」仍不成立。BLOCKER 2（上一轮 4，下降），WARNING 见下（不挡）。verdict=ISSUES，next=fix：只修下面两条、补对应回归测试后放第 5 轮请求；若第 5 轮仍有 BLOCKER，按停损直接 arbitration。结案权守住了：STATE/ROADMAP Phase 3/VERIFICATION/SUMMARY/REQUIREMENTS 全部 pending_external_review、checkbox 未勾。**

---

## 逐条判定

### B1 验收口径与数字对账 —— 已修 ✅
- 合同已按仲裁 §2 改：REQUIREMENTS WIRE-02（L42）明文 targeted suites + full 64-chunk test:unit hung at chunk 1/64；ROADMAP Phase 3 成功标准 3 同口径；03-CONTEXT L9/L47 一致。全文无「必须跑通完整 test:unit」残留。
- 数字四处一致：note / 03-02-SUMMARY / 03-VERIFICATION / STATE 均为 25/25 dispatch + 530/533 core 4-suite（0 failures、3 platform skips）+ 8/8 direct 4213，test:unit hung 明文注明。上一轮 530/533 vs 399/402 互斥已消除。
- 小不一致记 WARNING：REQUIREMENTS WIRE-02 Verify 行（L43）未列 8/8 套件，CONTEXT L47 与 Traceability L88 列了，验收清单以哪份为准应统一。

### B3 controller 锁 —— 部分修，残留 BLOCKER-1 ⚠️
已修主体（认账）：controller 真 await `runVerifyCommandsAsync`（dispatch-lane.cts:1276），实现为异步 spawn + 超时杀进程 + 250ms 强制 finish 防挂死 + 输出上限（dispatch-verify.cts:166、176、194-208、248-249）；心跳先读锁比对 token 才 utimes（lane:1093、1099），release 验 token（:1116-1117）；`verify_timeout_ms` 上限 600000 在严格 config 校验（lane:186，入口 :1132 fail-closed）；stale 阈值 `Math.max(60_000, totalTimeoutMs*2, verifyTimeoutMs*2)`（:1060-1062）且偷锁需 stale + pid 已死双条件（:1074），活锁偷不走；回归测试真断言了 9999999 被拒（tests/dispatch-lane.test.cjs:387-392）、锁竞争拒绝（:418）、foreign token 心跳报 inactive 且 release 不删 foreign 锁（:422-426）。

- **BLOCKER-1 偷锁非原子 + 丢锁不叫停**：偷锁序列 stat→read→判 stale+pid 死→re-read 比对（lane:1075）→`unlinkSync`（:1076）→`openSync('wx')`（:1078）非原子。两个 stealer 并发偷同一把死锁时，B 的 unlink 删掉的是 A 刚建的新锁，B 再 wx 成功 → 双持有；且生产调用（lane:1179-1181）没传 onHeartbeat，心跳发现 token 不符只是停心跳，旧 controller 本体不知情继续写 state，不会自愈。上一轮已点名「偷锁 re-read→unlink 非原子」，本轮未动。窗口小，但这正是锁要防的场景。
- 解决：偷锁改原子手段（如 rename 旧锁到唯一临时名再 wx 创建，rename 失败者放弃；或 unlink 后复核 inode/token 并在发现被换时退出）；生产路径接 onHeartbeat，丢锁即 abort controller。补并发偷锁 / 丢锁 abort 回归测试（现有测试未测真偷锁成功路径、未 stat 断言 mtime、未测 verify 期间心跳不阻塞，记 WARNING）。

### B5 假通过解析 —— 部分修，残留 BLOCKER-2 ⚠️
已修主体（认账）：显式通过整行锚定（dispatch-contract.cts:882-883，只容忍尾随句号/大小写/首尾空白），`PASSED but 3 blockers`、`CLEAN except auth race` 不再触发；blockquote 与反引号围栏剥离（:852-857），`> status: passed`、围栏内示例不触发；否定否决表覆盖 not yet passed / never passed / PASSED? No（:867、870）；结构化 findings 优先于 PASSED 行（:911-912、924-925）；`openFindingToNormalized` 缺失/drift severity 升 critical + drift（:463-464、480-481），不再 `?? 'warning'`；HIGH/MEDIUM/LOW 与无前缀未知词正确 drift（:125-132）。回归测试真断言了上述反例（tests/dispatch-contract.test.cjs:421-448）。

- **BLOCKER-2 未知 severity 被 id 前缀掩盖**：contract:128-130 已知前缀回退在未知词判定之前——`WR-01` + `FATAL` → warning 且 `drifted:false`，`IN-01` + `FATAL` 甚至变 info，不升 critical、不标 drift。note 声称「openFindingToNormalized unknown severity drift」，此组合恰好不成立；且与 HIGH 的处理自相矛盾。现有 FATAL 测试测的是 plan 解析器（test:429），ledger 路径此组合零覆盖。
- 解决：非空且不在已知词表时先判 drift/critical，前缀回退只用于 severity 缺失；补 `WR-01+FATAL`、`IN-01+FATAL` 回归测试（走 loadOpenFindingsWithHistory 路径）。
- 降级说明：任意行整行 PASSED 即通过（contract:886-888，条件/示例换行版、~~~ 围栏、缩进代码块仍可触发）本轮记 WARNING 不记 BLOCKER——上一轮开出的修法就是「只认整行」，已照做；收紧到标题后紧邻行是下一阶段 must-have，不在本轮临时加码。

### B7/W6 backlog 口径 —— 已修 ✅
三处明文一致定死「不挡门」：REQUIREMENTS LOOP-03 第 3 项（L23）、03-CONTEXT L48、dispatch-loop.cts:529-532 注释；代码 gate 只数 inScope（loop:567、598-601），out-of-scope critical/warning 进 backlogFindings 不参与 converged/stall；回归测试真断言 zeroWarning=true 下 out-of-scope CR-88 critical + WR-88 → CONVERGED 且 backlog 含 critical（tests/dispatch-loop.test.cjs:360-383）。小歧义记 WARNING：drift finding 含 backlog 仍触发 ESCALATED（loop:558、572，fail-closed 合理）但政策文本未声明此例外；CONTEXT L34 与 REQUIREMENTS L50 两处表述未限定 in-scope，单读易误判。

### 结案权 —— 守住 ✅
STATE status pending_external_review、ROADMAP Phase 3 checkbox 未勾且 Progress 表标 pending_external_review、VERIFICATION status pending_external_review、SUMMARY completed: pending_external_review、REQUIREMENTS checkbox 未勾。无僭越。8 条 deferred WARNING 已登记 STATE Next-Phase Must-Haves（W2/W3/W4/W5/W8/W9/W10 + B1-residual），符合仲裁 §1。

## WARNING（zero_warning=false，不挡结案；登记下一阶段）

1. deferred 8 条（STATE 已登记）：W2 config/force 留痕、W3 state 校验、W4 verify 产物冒充 fixer 改动、W5 isolationOverride/CAS 等 seq、W8 测试标题冒充与回归缺口、W9 workflow AUTO_MODE/PHASE_NUMBER 接线、W10 CLI-TOOLS 文档与只读探针、 B1-residual 全量 test:unit 在 CI 跑通或修 Windows runner。
2. PASSED 任意行触发（见 B5 降级说明）：条件/示例换行版、~~~ 围栏、缩进代码块、下一行矛盾（`PASSED` + `but 3 blockers exist`）仍可假触发；severity 与前缀矛盾不标 drift；全文否定否决会误杀「previously FAILED, now PASSED」（fail-closed 方向）。
3. backlog 政策文本未声明 drift 例外；两处未限定 in-scope 的旧表述（见 B7）。
4. 验收清单 8/8 套件三处不齐（见 B1）。
5. ROADMAP 顶部仍写 Phase 3「B1 real opencode E2E pending」、Phase 2 checkbox 未勾但 Progress 表标 Complete，与正文矛盾，未同步（W10 残留）。
6. `review.timeouts.opencode` 无上限（lane:205-218），配天文数字会拖爆 stale 阈值致锁长期不可偷；同步版 runVerifyCommands 仍导出、超时 taskkill 与 git 探针为有界 spawnSync 阻塞（verify:197、lane:1012）；lock 测试未断言 mtime 真变化与真偷锁路径。

warning_count 口径：deferred 8 条 + 本轮新记 5 组（2–6）= 13。

## 总评

**四条 BLOCKER 修完两条、另两条各剩一截：锁的偷锁竞态与 severity 前缀掩盖都是上一轮已点名的同类通道，不是新加码。** BLOCKER 4→2 在下降，不触发停损仲裁；next=fix，只修 BLOCKER-1、BLOCKER-2 并补对应回归测试后放第 5 轮请求（zero_warning=false 不变）。第 5 轮若仍有 BLOCKER，按停损直接 arbitration，不再自修自审。终审 PASS 前维持 pending_external_review，不得标 Complete/passed。⚠️
