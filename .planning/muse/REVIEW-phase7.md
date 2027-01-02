# REVIEW-phase7 — Phase 7 规划关口终审（round 1，2027-01-01 手动触发）

- 审查对象：REVIEW-REQUEST.md（stage=planning，target=phase7，zero_warning=false）。实读 07-01-PLAN.md、07-02-PLAN.md、REQUIREMENTS.md MUT-01..03、STATE.md、VERIFY-phase6-fix.md、stryker.dispatch.config.mjs、src/dispatch/lane.cts L285–414 原文。
- 轮次：phase7 既有报告 0 份，本轮 round=1。zero_warning=false，只比 BLOCKER。
- 结论：**verdict=PASS，BLOCKER 0 / WARNING 2，next=proceed。** 可 execute。3 处 win32 逐行排除经实读确认属实，批准按清单应用。

## 方向五项判定

1. **locked decision 未偷改**：contract 83–85（07-01 must_haves + success_criteria >=83%）、lane 拆 lane-pure + lane 各 break:80、thresholds.break 全模块改 80、禁止整类 StringLiteral/纯文案排除、verify 复跑 >=80、Skill 在 lane 达标后打包——与 REQUIREMENTS MUT-01..03 及 v2.1 锁定边界逐项一致。external execute 未混入。
2. **win32 排除清单逐条核实（批准）**：实读 lane.cts 原文——
   - L301–309 probeOpenCodeReadOnly：`process.platform === 'win32' && binary !== process.execPath` 内 ComSpec/.cmd 解析，darwin 不可达属实；L310 spawnSync 在块外不排除，正确。
   - L342–350 killProcessTree：win32 taskkill 分支，darwin 走 process.kill(-pid) 路径，不可达属实。
   - L384–392 createAsyncWatchdogSpawn：win32 .cmd 包装，darwin 不可达属实；L398 `detached: process.platform !== 'win32'` darwin 可达、明确不排除，正确。
   三处均为逐行 disable/restore 且含 guard 行，无整类排除。**批准应用此清单，超出此清单的新增排除须再过关口。**
3. **残留带入**：Phase 6 WARNING 3（verify 分数过期）已进 07-01 must_haves 与 Task 3 复跑；WARNING 1（状态对齐、WIN-01 登记）STATE/REQUIREMENTS 实读已对齐、WIN-01 已进 Pending Todos。WR-01 见 WARNING 2。
4. **验收未缩水**：四模块 Mac Stryker exit=0 + 分数入 STRYKER-SCORES.md；Skill 验收 lint:skill-deps + lint:ci:checks + ubuntu CI 全绿，可机械检查，非自述。
5. **范围未膨胀**：files_modified 限于 lane 拆分、contract 测试、config、Skill；index.cts re-export 为兼容必需。07-02 depends_on 07-01，顺序正确。

## WARNING（zero_warning=false，不挡开工）

1. **contract 基数对不上**：07-01 Task 1 写「528 survived/no-cov out of 1244 mutants; baseline 80.06%」——80.06% 对应 survived+no-cov 约 248，不是 528。靶向簇方向无误，但数字须在 execute 时以 Mac json 实数为准更正，别拿错基数算增量。
2. **WR-01 处置说法略满**：STATE 写「3 warnings reconciled」，WR-01 实为散文层处置（Phase 6 报告已判定可接受），plan 未带入也无须带入；但记录口径应写散文层处置而非全修，后续 gate 片段若被脚本直执行须补归一化，登记备查。

## 总评（白话）

计划方向是对的：先拆纯逻辑再双模块各打 80、win32 只排除真跑不到的三小块且逐行列明、contract 补缓冲、verify 顺带复验、Skill 最后打包带 CI 验收。实际后果：可以开工，Mac 上四轮 Stryker 是硬验收，打不到就迭代不许降 break。用户要不要动手：07-01 Task 3 是 human checkpoint，届时在 Mac 跑四模块贴分数；其余不用。✅
