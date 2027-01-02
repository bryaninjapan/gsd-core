# STRYKER-BASELINE-ADVICE（2026-12-29，Mac mini M4 实测）

环境：commit 503544550，macOS arm64，Node v24.24.0，concurrency 6（darwin 默认），per-module 配置 DISPATCH_MODULE 选模块。Windows 不再跑 Stryker 全量；补完 push my-feature 报 hash，用户在 Mac pull 重跑验证。

## 基线分数（break 80 不变，不许降、不许设 null）

| 模块 | 分数 | killed | timeout | survived | no cov | 耗时 |
|---|---|---|---|---|---|---|
| contract | 52.10 | 645 | 1 | 481 | 113 | 21s |
| loop | 55.70 | 677 | 2 | 370 | 170 | 22s |
| lane | 39.47 | 776 | 41 | 749 | 504 | 9m04s |
| verify | 未跑 | - | - | - | - | 测试红 1 条 |

contract 分数与 Windows spike 完全一致（52.10 / 645 / 481 / 113），基线可信。报告：Mac ~/gsd-core/reports/mutation/dispatch-{contract,loop,lane}.{json,html}。

## 先修：verify 测试 Mac 红 1 条

LOOP-06: restores tampered protected .planning/ files and reverts diff-cap violations，tests/dispatch-verify.test.cjs:119 expected false actual true。Mac 上还原没生效。修到 Mac/Windows 双绿，带回归测试。verify 模块变异等测试绿了再跑。

## survived 构成（阿珍解析 HTML 报告）

三模块共同大头：ConditionalExpression（contract 159 / loop 147 / lane 276）——分支条件改 true/false 测试抓不到，补边界用例。StringLiteral 次之（66 / 60 / 137）——多为文案/键名，行为相关的补断言，纯文案的在报告里逐条标注理由，不许整类排除凑分。contract 另有 Regex 101——正则改坏抓不到，补正反例。

## survived 集中行段（编译后 .cjs 行号）

- contract：602-817（223）、313-576（138）、178-291（62）、95-155（44）
- loop：29-234（214）、327-489（97）；no cov 集中 173-258（104）
- lane：252-502（187）、554-893（166）、1201-1560（150）、47-206（141）；no cov 206-296（101）、474-557（83）、795-972（71）、1224-1385（62）

## lane 504 no cov 先查清再补

先回答：是 lane 测试覆盖不够，还是 lane 代码被其他 dispatch 测试文件（loop/cli）测着、per-module 单配对漏计？结论写进 Phase 5 记录。若是漏计，改配对（如 lane 加 dispatch-cli.test.cjs）并说明对分数口径的影响；若是真没覆盖，补测试。到 80 需再杀约 840 个，不许靠降门槛。

## 交付方式

按模块补断言 → push my-feature → 报 hash + 每模块自测分数（Windows 可跑单模块 contract/loop 验证，lane/verify 等 Mac）。用户 Mac pull 后重跑四模块，分数 ≥80 且 verify 测试双绿，才算 GATE-01 过。完成关口终审对账：报告 json 真生成、行为类 survived 真杀掉、break 未动。
