# Stryker 实测成绩总表（Mac mini M4, Node 24）

| 模块 | 分数 | killed | timeout | survived | no cov | errors | commit | 备注 |
|---|---|---|---|---|---|---|---|---|
| loop | 84.17% | 1012 | 14 | - | - | - | `3515b0a26` | 过 80，timeout 全算 survived 仍 83.02% |
| contract | 83.20% | 1059 | 1 | 196 | 18 | 4 | `3fef7c25c` | Phase 7 `MUT-01` 达标（83–85% 目标区间），`exit=0` |
| lane-pure | 83.53% | 639 | 0 | 107 | 19 | 4 | `3fef7c25c` | Phase 7 `MUT-02` 纯逻辑拆分达标（>= 80%），`exit=0` |
| verify | 80.93% | 806 | 9 | 162 | 30 | 4 | `3fef7c25c` | Phase 7 复验达标（>= 80%），`exit=0` |
| lane | 70.18% | 893 | 60 | 319 | 86 | 4 | `3fef7c25c` | Phase 7 `MUT-02` 触发停损（基线 69.00% → 70.18%，增量 +1.18pp < 5pp）；`break: 80` 保持不动，剩余登记 `v2.2` |

## 历史记录（Phase 6 / v2.0）
- `contract`: 80.06% (`b53cbd28d`)
- `verify`: 81.38% (`502ab24d6`)
- `lane`: 65.78% (`9a267684d`, 40.39→50.29→56.26→61.49→65.13→65.78)

## `lane` 停损明账（v2.2 遗留清单）
- **基线（拆分 `lane-pure` 后）**: 69.00%（878 killed, 59 timeout, 328 survived, 93 no cov, 4 errors）
- **停损第 1 轮结果**: **70.18%**（893 killed, 60 timeout, 319 survived, 86 no cov, 4 errors；增量 **+1.18 个百分点** < 5 个百分点停损线，按用户停损指令收口，不降 `break: 80`、不排除变异类、`win32` 排除严格限于已批 3 处）
- **剩余 405 个未击杀/未覆盖变异体分布**（`reports/mutation/dispatch-lane.json`）：
  - **按变异算子**：`StringLiteral` 112、`ConditionalExpression` 95、`ObjectLiteral` 37、`BooleanLiteral` 32、`BlockStatement` 30、`LogicalOperator` 28、`ArrayDeclaration` 27、`EqualityOperator` 15、`MethodExpression` 14、`ArrowFunction` 6、`OptionalChaining` 5、`ArithmeticOperator` 4。
  - **按 `gsd-core/bin/lib/dispatch/lane.cjs` 行段**：
    - `executeDispatchRole`（L500–599）：40 survived + 13 no cov（`deps.httpJson`、`deps.readPlanBounded`、`deps.warn`、提示词/状态日志字符串）
    - `acquireControllerLock` & `killProcessTree`（L600–799）：40 survived + 11 no cov（`.steal` 竞争、锁退避/错误提示）
    - `runDispatchLoopController`（L800–1299）：108 survived + 30 no cov（`verifyCommands` 脏文件集合合并、`recordCheckOutcome` FAILED/ESCALATED、`REVISING` 脏文件追踪、状态字段/错误字符串）
    - 其余初始化与辅助路径（L0–499）：131 survived + 32 no cov
