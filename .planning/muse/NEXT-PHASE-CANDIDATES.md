# 下一阶段候选清单（2026-12-28 23:51 JST 用户拍板）

Phase 3 第 5 轮终审 PASS（VERIFY-v4-phase3-fix.md）后，用户确认以下条目进下一阶段 discuss 输入。规划关口方向审查将逐条对账是否带进 must-haves。

## 用户今晚新增拍板项

1. **AUTO_MODE 变量别名接线**：workflow 里 AUTO_MODE 变量名与 --auto 参数对齐，PHASE_NUMBER 别名一并处理。一行事，顺手清。
2. **变异测试门禁（Mutation Testing）**：结案前对 dispatch 核心模块跑变异测试（Node 用 Stryker），注入错误测试仍全绿 = 测试造假，挡结案。只抽查关键模块，不每轮全跑。
3. **模型口径校准程式**：固定 finding 样本集（已知 severity），换模型前跑一次判定偏差率，超阈值不换或调 prompt。用户原则：不随便换模型，换一次测一次。
4. **logbook 权限分离**：logbook 只许 controller 写；工人 allowedPaths 排除 logbook 路径；audit 发现工人动 logbook 直接 ESCALATED；force 操作强制写 logbook 留痕。
5. **milestone integration check 走 dispatch 只读 lane**（2026-12-29 用户拍板）：用现成角色 `gsd-integration-checker.md` 作 payload 派外部模型只读审查，touchpoint 清单先落盘成合同（id/from/to/contract/evidence，来源：REQUIREMENTS 逐条、注册义务、workflow 接线点），checker 逐条给证据落盘，终审抽查。根源教训：v1.0 audit 声称 27/27 无证据，因 Gemini 没真派 checker、自己写结论。

## Phase 3 终审登记的 WARNING 16 条（zero_warning=false 不挡结案，下一阶段 must-haves 逐条带）

真运行时风险优先：force 无留痕（与上条 logbook 合并）、续跑配置不比对、expectedDirtyFiles 只增不减（每轮重置白名单基线：loop 开始快照 git status 存 DISPATCH-STATE，审计只比本轮新增）、CAS 等 seq 可覆盖。
接线：AUTO_MODE/PHASE_NUMBER（与上条合并）。
文档/测试：测试标题冒充、ROADMAP 状态同步、coverage 数字对账、.steal 锁 stale 接管非原子、ledger 路径回归测试未补、任意行 PASSED 收紧到标题后紧邻行、SUMMARY/VERIFICATION 数字同步第 5 轮实际值。
其余以 VERIFY-v4-phase3-fix.md 的 WARNING 清单为准，discuss 时逐条映射，不许整批吞进 backlog 不留痕。

## 结案前尾巴（Phase 3 标 Complete 前）

Gemini 重跑 targeted suites，把 SUMMARY/VERIFICATION/STATE 同步成第 5 轮实际数字；数字对不上不得沿用旧数结案。今后 REQUEST 在代码测试全部落盘后再放。
