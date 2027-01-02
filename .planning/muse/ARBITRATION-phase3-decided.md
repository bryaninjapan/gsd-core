# ARBITRATION — Phase 3 完成关口（2026-12-28 23:23 JST 用户拍板）

第 3 轮终审触发停损（VERIFY-v2-phase3-fix.md，BLOCKER 4、WARNING 8）后，用户仲裁结论：

1. **zero_warning 放开**：自本轮起 zero_warning=false，只比 BLOCKER；WARNING 8 条登记进下一阶段 must-haves，不挡结案。下一轮 REQUEST 的 zero_warning 写 false。
2. **test:unit 改合同口径**：不再要求全量 test:unit 跑完作为结案条件；改为 targeted 回归 + 注明全量 hung 的已知状态与数字出处，数字必须对得上（note 与 SUMMARY 不许两个数）。
3. **BLOCKER 必须修**：授权破例再修一轮，只修 BLOCKER（PASSED 解析假通过、controller 锁心跳/偷锁+回归测试、backlog 口径落实、test:unit 口径与数字对账）。backlog 躺 critical 仍 CONVERGED 的口径须在代码或合同中明文定死并有测试，不许靠 note 声称。
4. 修完放新一轮 REQUEST（stage=completion, target=phase3, zero_warning=false），终审 PASS 前维持 pending_external_review，不许标 Complete。
