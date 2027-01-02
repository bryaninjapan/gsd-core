# VERIFY-v2：Phase 3 完成阶段终审第 3 轮（2026-12-28 23:07 JST 巡检）

审查对象：`REVIEW-REQUEST.md`（modified_at 2026-12-28T14:07:29Z，stage: completion、target: phase3、zero_warning: true，note 声称 resolved 上一轮 `VERIFY-phase3-fix.md` B1-B6/W1-W8、真 Phase 3 linked-worktree E2E 两环 CONVERGED、25/25 dispatch 测试、530/533 core 回归、lint:ci:checks 通过，test:unit 64-chunk runner hung）。实读请求清单文档与 e2e-artifacts、四份 src 全文（lane 1437 行、contract 904 行、verify 727 行、loop 789 行）、五份 dispatch 测试、gsd-tools dispatch 段、三份 workflow dispatch 段。未在用户 PC 执行测试（Windows app 无 shell），通过数均为自述，只核断言存在与文档自洽。

轮次：完成关口既有 REVIEW-phase3.md、VERIFY-phase3-fix.md，本轮 round=3。zero_warning=true，WARNING 计入阻断。

先说结论：**这一轮真修了很多——只读降级堵住、revert 删文件通道删除、结案状态全面回退 pending_external_review、E2E 换成真仓库 linked worktree 两环收敛且留了 DISPATCH-STATE。但「B1-B6/W1-W8 resolved」仍不成立：合同写死的 `npm run test:unit` 仍 hung 被取消、note 的 530/533 与 SUMMARY 的 399/402 对不上；PASSED 解析仍可被尾随文本触发；controller 锁在同步 verify 阻塞心跳时仍可被偷；zero_warning 下 backlog 躺 critical 仍 CONVERGED 的口径问题未拍板。BLOCKER 4、WARNING 8（zero_warning 阻断 12，上一轮 14）。复查满 3 轮仍有阻断，按停损规则 next=arbitration，不再开第 4 轮自修自审，等用户仲裁。**

---

## BLOCKER

### B1 验收仍未达合同：test:unit 未跑完 + 声称数字互斥（部分修）
- 已修：E2E 不再是玩具仓——03-E2E-RUN.md 记录在 gsd-core 真 linked worktree 对 Phase 3 跑 plan 环（iter 2 CONVERGED、stateSeq 6）与 code 环（iter 3 CONVERGED、stateSeq 9），e2e-artifacts/ 有两份 DISPATCH-STATE.json 与最终轮原始输出，zero_warning=true。
- 残留：REQUIREMENTS WIRE-02 与 ROADMAP 成功标准 3 写死 `npm run test:unit` pass；03-02-SUMMARY.md 与 03-VERIFICATION.md 均明写 full test:unit 64-chunk runner hung on chunk 1/64 and was cancelled。请求 note 声称「530/533 core regression tests」，03-02-SUMMARY.md 写的是 cli-surface/review-lane 三份 399/402——两个数字对不上且无出处文件，属过度声称。原始输出只存最终轮（plan PASSED / code No issues found 各 4 行），Round 1 原始输出未存，traceable 只到 state 层。E2E finding 本身带人工埋点痕迹（BL-PLAN-1 描述 plan 含 explicit 'stalled: missing verify' marker；VR verify 命令是检查源码含 'critical: 3,' 的定制探针），证明的是真布局下管线通，不是自然卡住 phase 的收敛。
- 解决（仲裁项）：test:unit 跑完，或用户确认改合同验收口径（改合同需用户拍板）；530/533 给出处或撤回。

### B3 controller 锁仍可被偷：同步 verify 阻塞心跳（部分修）
- 已修主体：stale 阈值 Math.max(60_000, totalTimeoutMs*2) 默认 600s（dispatch-lane.cts:1051）、偷锁前探活 pid（:1063）、10s 心跳 utimes（:1080-1088）、释放验 token（:1098-1100）。
- 残留：心跳无条件 utimesSync(lockPath) 不验 token，锁被偷重建后旧持有者替新锁续命；runVerifyCommands 是 spawnSync 同步阻塞（lane:1256），阻塞期间 unref 心跳不触发，而 verify_timeout_ms 无上限（lane:186 只设 min），单次 verify 超 600s 时活锁仍可被偷；偷锁 re-read→unlink（:1064-1065）非原子。五份测试无 lock 字样，零回归覆盖。
- 解决：verify 改异步或心跳独立进程/线程；心跳验 token；verify_timeout_ms 设上限且 stale 阈值与之对齐；补偷锁回归测试。

### B5 假通过解析残留：PASSED 尾随文本仍触发（部分修）
- 已修：否定句黑名单（dispatch-contract.cts:847）、通过标记锚定 ## Result/Summary 段或独立行/status 行（:850-862）、plan 未知/缺失 severity 一律 critical+drift（:765-794）；测试补了 NOT PASSED 与 FATAL→critical+drift（dispatch-contract.test.cjs 约 :405-425）。
- 残留：`## Result\nPASSED but 3 blockers` 因 \b 仍触发 explicitPass；`status: passed` 出现在引用/示例里也触发；否定变体未覆盖（not yet passed / never passed / PASSED? No）；ledger 路径 openFindingToNormalized 未知 severity 仍 ?? 'warning'（contract:462），靠 drift 升级兜底。
- 解决：显式通过只认整行恰为 PASSED/No issues found；补尾随文本与引用场景回归测试。

### B7/W6 口径未拍板：zero_warning 下 backlog 躺 critical 仍 CONVERGED（未修，等仲裁）
- 证据：evaluateRound 只按 inScope 计数（dispatch-loop.cts:588-595），backlog 不进 gate；测试末条断言 zeroWarning=true、out-of-scope warning 进 backlog → CONVERGED，plan 侧 preDowngrade=critical 进 backlog 同样 CONVERGED。REQUIREMENTS LOOP-03 与 VERIFICATION 已明文声明此口径，但无用户确认记录。上一轮定性为需用户拍板，本轮代码无变化。
- 解决（仲裁项）：用户确认「backlog 不挡门」口径并记录，或改判定为 backlog 含 critical/warning 时不 CONVERGED。

## WARNING（zero_warning=true，全部计入阻断）

### W2 config/force 残留（部分修）
未知键报错（lane:168-172）、严格类型与上下限（:115-131、:180）、executeDispatchRole 查 enabled（:655-666）已修。残留：verifyCommands/allowEmptyVerify/maxFixerFiles 续跑不比对（state 未存）；autoMode 未显式给出时静默沿用旧值；force 全文件只有绕过判断（:655、1129、1287、1385）无任何留痕，测试只测拒绝未测 force 放行，CLI-TOOLS 只列 [--force] 无语义；review 容器类型错误静默当 {}（:200-204），未知键只查 dispatch_loop 不查 review.*。

### W3 state 校验残留（部分修）
旧 loadDispatchState 已删（loop:157）、save 遇 corrupt 抛错（:290-294）、isFindingShape 补 dimension/sourceKind（:141-150）、多字段校验（:188-216）已修。残留：finding 的 preDowngradeSeverity/description/recurrence/driftDetected 未校验、id 空串放行；arbitrationHistory 只查数组；pendingConflict 子字段与 escalation/failureReason 类型未查；maxRounds 无上限。

### W4 verify/dirty 残留（部分修）
verify 挪到 LLM check 之前（lane:1245-1278）、dirty 探针失败前后 ESCALATED（:1246-1274）、closed-scope 改喂 fixerOnlyDirtyFiles（:1365-1367）已修。残留：fixerOnlyDirtyFiles 续跑用 state.expectedDirtyFiles 初始化（:1217-1218），上一轮 verify 产物续跑后仍冒充 fixer 改动；expectedDirtyFiles 只增不减（:1277、1416），文件删/提交后仍永久放行 guard。

### W5 isolation/CAS 残留（部分修）
worktree 声明须真 linked worktree 否则 abort（lane:570-583）、loop lock 探活+释放验 token（loop:254-257、281-282）、CAS 无条件执行（:295-307）已修。残留：isolationOverride 路径仍无条件接受 worktree 声明不验真身（lane:539-544）；CAS 只拒 callerSeq<diskSeq，等 seq 陈旧副本仍可覆盖（loop:298），双方无 seq 时直接放行；loop lock stale 仍 30s（:223）。

### W8 测试标题冒充未修 + 回归缺口（部分修）
25 个 test() 真实存在（8/5/5/4/3）。残留：dispatch-lane.test.cjs:78 标题「prompt over cap refused」正文（约 :114-123）只断言 hugePrompt.length>500_000，从未调拒绝路径——上一轮点名项原样保留；force 放行、phase 歧义、CLI 非 CONVERGED 退出码、resolve 子串陷阱（Prop A vs A2）、controller 锁、code-review 侧 FATAL 均无回归测试；resolve 实现只勾第一行（gsd-tools.cjs:5643-5652）但仍子串匹配、slot 缺失静默回 ok:true（:5635、5666-5667）。

### W9 workflow 接线残留（部分修）
config-get 失败三处 fail-closed exit 1（plan-phase.md:1086、code-review.md:130、code-review-fix.md:79）、--ws 文本转发已修。残留：AUTO_MODE 三文件实际传不进 --auto（plan-phase:1090、code-review:134 用 ${AUTO_MODE:-false} 但无定义，code-review 实际变量 FIX_AUTO；code-review-fix:70-73 定义与 :83 使用跨 fence）；plan-phase:1091 用 ${PHASE_NUMBER} 而 init 只写小写 phase_number（:112）无别名；enabled 畸形值无分支落入手动流程 fail-open；run 非零退出/无 DISPATCH-STATE 三处无检查；code-review-fix dispatch 在 code_review 门（:110）之前，开启时绕门。

### W10 文档声称残留
ROADMAP 顶部仍写 Phase 3「B2..B6/W1..W8 fixed; B1 real opencode E2E pending」、Phase 2「B1 real OpenCode E2E pending」，与本轮 note「B1 resolved」及 E2E 记录矛盾，未同步。docs/reference/coverage-matrix.md:168 记 dispatch-loop 9/9 Fully documented，实际 CLI-TOOLS.md:1564 只有一行签名无语义，属覆盖冒充。B2/B4/W1/W7 主体已修（只读未确认 dispatch_failed lane:668-678、guardViolation→ESCALATED lane:1297-1301、HEAD 比对 verify:380-385、checkout 失败 allOk=false verify:526-532、prompt 非空+文件清单 lane:483-517、status 探针失败 violated verify:588-593），小残留：probe 仍只查 help 文本含 --agent（lane:278）不验 plan 真只读、repo 外写入 audit 看不见、code-review 首轮 prompt 无文件清单、restore rollback 失败被吞（verify:717-719）、正则漏 export =。结案权本轮守住了：STATE/VERIFICATION/SUMMARY/REQUIREMENTS Phase 3 全部 pending_external_review、checkbox 未勾，认账。

## 总评

**管线与边界主体已通，验收口径与三条残留通道未封，满 3 轮触发停损。** 阻断 14→12，只降 2。按规则 next=arbitration，请用户仲裁三件事：(1) test:unit hung——修 runner 跑完，还是改合同验收口径；(2) backlog 躺 critical 仍 CONVERGED 的口径认不认；(3) 剩余 B3/B5/W2-W10 是继续修一轮（需用户授权破例开第 4 轮）还是带已知问题结案。仲裁前维持 pending_external_review，不得标 Complete/passed。⚠️
