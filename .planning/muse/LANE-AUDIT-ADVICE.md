# LANE-AUDIT-ADVICE（2026-12-29 晚，lane 现行报告审计）

## 现状

lane 40.39：killed 795 + timeout 41 = 836，survived 801，no cov 433，总变异体 2070（不含 errors 4）。80 需杀到 1656，还差约 820 个，即剩余 1234 个要杀掉三分之二。对比：contract 全程杀了约 350 个到过线，verify 约 295 个。lane 一家的量是另外两个加起来还多。

注：Mac 重跑 3 秒出分是 incremental 缓存——lane 源码与测试自上次跑后未变，缓存结果有效，数字与旧基线一致不是假跑。

## 剩余构成（survived+no cov = 1234）

按函数：
- 编排/进程类：runDispatchLoopController 279、executeDispatchRole 225、createAsyncWatchdogSpawn 102、probeOpenCodeReadOnly 61、acquireControllerLock 59、killProcessTree 30。合计约 756。
- 纯逻辑类：strictReadDispatchLoopConfig 159、assembleRolePrompt 99、resolveDispatchIsolationOrAbort 90、listGitDirtyRelPaths 36、parseRevisionConflictFromOutput 21、collectExtraProtectedPaths 18、extractOpenCodeSessionId 17、readNumStrict 11。合计约 451。
- 平台分支：win32 相关行（L215/L256/L284/L298）附近约 40 个，Mac 上不可达。
- 按变异类型：ConditionalExpression 337、StringLiteral 293、LogicalOperator 107、BlockStatement 102、EqualityOperator 92、ObjectLiteral 81、BooleanLiteral 77。

## 审计判断

1. 不是死代码问题：no cov 433 主要在 controller（116）、executeDispatchRole（93）、probe/watchdog（各 47）——是集成路径没被单元测试走到，不是没用的代码。
2. 纯逻辑部分可打：strictReadDispatchLoopConfig 的校验表（L66/L115/L119/L166/L169/L172/L173/L199 等）与 contract/verify 同打法，assembleRolePrompt 断言 prompt 逐段。这一块全杀约 +300~350，分数到约 55~57。
3. 编排部分靠单元变异打到 80 不现实：controller 状态机、watchdog 计时、进程树 kill、锁竞争，变异体要靠假 spawn/假时钟/临时 git 仓的集成式测试逐条杀，成本是 contract+verify 全部轮次的数倍，且 timeout 已有 41 个（计时类变异天然多）。
4. StringLiteral 293 里 prompt 文案与错误信息占大头，逐字断言能杀但维护成本高、价值低。

## 三条路（待用户仲裁）

A. 分阶段硬打：先纯逻辑一轮（目标 +300，分数 ~55），再编排集成测试逐轮推进。预计还要 6~10 轮 Mac 重跑（lane 每轮约 10 分钟无缓存时），且不保证到 80。
B. 口径仲裁：lane 单独定 break（如 55~60）或排除 prompt StringLiteral 与 win32 平台分支后按 80 算。理由：lane 是编排层，行为由集成测试+真派证据链守，变异门禁对纯逻辑三模块已兑现。风险：开先例，须写明理由与边界，不许扩到其他模块。
C. 拆文件：把 strictReadDispatchLoopConfig、assembleRolePrompt、parse/extract 等纯逻辑抽成独立模块进变异门禁 80，controller/execute/watchdog 留集成测试。工作量中等，门禁口径最干净，但要动 lane 结构，Phase 5 范围膨胀。

阿珍推荐：先 A 的第一步（纯逻辑一轮，数据出来再仲裁 B/C）——不先打一轮，仲裁就是拍脑袋；打完纯逻辑若到 55+，B 的 break 定多少有数据撑，C 拆不拆也看得清。

## 用户仲裁（2026-12-29 21:52 JST）

先走 A，最多 3 轮；3 轮没变化就改走第二条路（B 口径仲裁 / C 拆文件再议）。判定口径：3 轮累计 killed 增量 <150 或分数仍 <48，视为没变化，停 A 转仲裁；累计 ≥300 继续 A。lane break 不降，Phase 5 GATE-01 在 lane 过线前只许写部分完成。

### lane 第一轮清单（纯逻辑，目标 +200~300）

1. strictReadDispatchLoopConfig 校验表（173 个）：dlSource/timeouts/models/review 各字段 undefined/null/非 object/数组四例（L100/L101/L119/L166/L169），readNumStrict 边界 min-1/min/max/max+1/非整数/非 number（L66），workflow/timeouts/models 缺失回退 {}（L115/L172/L173），timeouts.opencode 与 models.opencode 类型与空串（L175/L182/L199，含 trim 后挂 model 键与不挂键两路）。
2. assembleRolePrompt（99 个）：allowedPaths 过滤非 string/空白（L443），zeroWarning × role revise/code-fixer/check 三组合（L482），finding 行格式含/不含 evidenceFile 与 evidenceLine 缺省 1（L434），role check/code-review/other 的 outputContract 与 roundFiles 来源（L436/L438/L445/L466/L468），agentPrompt 空白拒跑（L427）。断言 prompt 逐段包含/不包含，不许只断言非空。
3. extractOpenCodeSessionId + collectExtraProtectedPaths（38 个）：session_id/sessionID 有/空白/非 string（L586/L588），stateRel 与 rel 以 .. 开头与不开头（L563/L570），role revise 与其他 targets 区别（L567）。

### lane 第二轮清单（第 1 轮 +205 后，50.29，目标 +150~200）

剩余大头：controller 279、executeDispatchRole 225、watchdog 102（编排类，第三轮再碰）；本轮打次纯逻辑：
1. resolveDispatchIsolationOrAbort（90）：mode harness-worktree/orchestrator-worktree/其他三路（L529），inspect 子进程 error/非0/坏 JSON（L515/L516），isWorktree 真假与 linked 判定（L531），abort 时错误信息逐字。
2. listGitDirtyRelPaths（36）：git status 失败文案三回退 error.message/stderr trim/exit unknown（L954），R/C 重命名跳旧路径（L965），entry 长度边界。
3. parseRevisionConflictFromOutput（21）：REVISION_CONFLICT 行有/无 required_property、alternatives 有/无、requiredProperty 或 conflictsWith 缺失拒收，断言解析字段逐字。
4. acquireControllerLock + isControllerPidAlive（67）：锁新鲜/过期 × owner 活/死四组合（L1002/L1044），staleMs 边界恰等，抢锁成功/失败返回值与锁文件内容。
5. killProcessTree 守卫（非 win32 部分）：pid 非 number/0/负数拒杀（L252），win32 taskkill 分支 Mac 不可达标注不追。
6. config/prompt 残余（84）：第一轮没杀掉的逐条看，断言不区分的换断言方式，不许重复同打法。

### lane 第二轮 Mac 被杀（2026-12-29 23:52 JST）

b0bd1fae0 在 Mac 三次 exit=137（SIGKILL）：并发 6、并发 3、腾内存到 free 3.2GB 后并发 3。第一次与第三次都死在 379/1732（21%，survived 57），同一位置——不是内存余量，是特定变异体触发进程/内存炸弹。磁盘正常，无孤儿进程。嫌疑：本轮新增 spawnSync/锁/killProcessTree 测试在变异体改坏 kill/watchdog/超时逻辑后子进程失控（增殖或狂输出撑爆 buffer）。修法：相关测试加硬超时、finally 必杀子进程、输出上限、禁止递归 spawn；修完 push 新 hash 再 Mac 重跑。并发降到 1 只能拖慢不能绕过。
- 80b8413b0 修复后 Mac 并发 3 仍 exit=137，死在 377/1731（survived 57），与修复前 379/1732 同一位置。listGitDirtyRelPaths i-=1 不是唯一炸弹或修错地方。禁止再盲修：须在 Mac 本地复现（并发 1 + trace 日志）或按行号区间二分 mutate 定位到具体变异体，拿证据再修。
- Mac Gemini 本地定位修复后 dc3161f3e 全量跑完：lane 56.26，killed 1134（第2轮 +134，目标150~200略低），timeout 39，survived 567，no cov 345，29m48s 并发3。A 路线两轮累计 +339（795→1134）超 300 继续线。第 3 轮碰 controller/executeDispatchRole/watchdog 关键路径，待新 json 解析列清单。

### lane 第 3 轮清单（A 路线第 3/3 轮观察期，目标 killed +100~150，基线 1134）
依据上一轮解析剩余构成（controller 279、executeDispatchRole 225、watchdog 102 为大头，第 2 轮纯逻辑基本未动这三块）：
1. controller 状态迁移关键路径：各状态进入/退出条件、非法迁移拒绝、终态不可逆，断言状态文件内容逐字，不只断言返回值。
2. executeDispatchRole：角色执行成功/失败/超时三路、退出码映射、输出截断边界、失败时状态回滚。
3. watchdog：超时触发 kill、未超时不误杀、kill 后状态标记；用假时钟/注入时间，禁止真实长等待。
4. 防 OOM 纪律（本轮新增）：凡循环/子进程相关测试，变异体下必须有界——硬超时、finally 杀子进程、输出上限；新写循环优先 for-of/有界结构，禁止索引算术控制循环终止。
5. 不追：win32 平台分支、prompt 文案逐字（标注即可）。
验收：Windows lint + node --test 全绿，push 报 hash，Mac 并发 3 全量出分。3 轮累计已 +339，本轮后议编排剩余打法与 GATE-01 部分完成标注。
- lane 第3轮 0bfc271dc Mac 并发3 36m28s：61.49，killed 1241（+107 达标），timeout 41，survived 542，no cov 261。A 路线 3 轮累计 +446（795→1241），40.39→61.49。距 80 还差约 389 个。待用户仲裁：继续 A / ratchet 停在 61 标 GATE-01 部分完成剩余进 v2.1。

### lane 第 4 轮定向清单（用户仲裁继续 A，目标 killed +80~120，基线 1241）
解析 0bfc271dc json 剩余 803（survived 542 + no cov 261）。大簇：planWithPrompt 74、acquireControllerLock 残余 53、fallback 53、verified 44、resolved no cov 37、totalTimer 33、executeDispatchRole 残余 29、openCodeLane 25、verifyCreatedDirty 25、fixerOnlyDirtyFiles 23、assembleRolePrompt 残余 22。类型：ConditionalExpression survived 187、StringLiteral 205（文案类只打行为相关）、LogicalOperator 46。
1. planWithPrompt（74）：prompt 组装分支逐路断言内容包含/不包含关键段，不只断言非空。
2. acquireControllerLock 残余（53）：L1013/L1055 staleMs 边界（等于/差 1ms）× owner 活死，.steal 竞态失败路。
3. fallback + verified/resolved（53+44+37）：回退链每一级触发条件与最终结果逐字断言，no cov 路先走到再杀。
4. verifySkipped 双字段 L1252/L1304（18）：verify_skipped/verifySkipped 四组合真值表。
5. 截断 slice L367/L377（10）：多字节 UTF-8 边界、remain=0/负数；isReadOnly L648 + filter L663 真值表。
6. verifyCreatedDirty/fixerOnlyDirtyFiles（48）：dirty 判定边界（空、仅 fixer 文件、混合）。
不追：win32/taskkill 平台行（215/256/257/261/291）、纯文案 StringLiteral。
防 OOM 纪律同第 3 轮。验收：Windows lint+test 全绿 push 报 hash，Mac 并发 3 全量。本轮后预计 66~68，届时议 ratchet + GATE-01 部分完成标注。
- lane 第4轮 150fbc2e1 Mac 并发3 36m：65.13，killed 1317（+76，目标80~120略低），timeout 41，survived 497，no cov 230。增量衰减 205→134→107→76，累计 +522（40.39→65.13）。距 80 差约 313。建议 ratchet 地板 65、GATE-01 标部分完成（contract/loop/verify 过 80，lane 65.13）、剩余进 v2.1，转 Phase 5 完成关口/CI/cfg.model。待用户仲裁。
- 用户仲裁（2026-12-30 04:02 JST）：停 lane 磨分，ratchet 地板 65，GATE-01 部分完成，剩余进 v2.1，转收 Phase 5。实施：Stryker 配置 lane 模块 break 设 65 并注释 GATE-01 partial（目标仍 80，v2.1 续打），contract/loop/verify break 80 不变；REQUIREMENTS/STATE 如实标 GATE-01 部分完成，不许写全过。
