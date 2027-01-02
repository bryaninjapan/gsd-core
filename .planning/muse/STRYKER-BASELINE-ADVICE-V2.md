# STRYKER-BASELINE-ADVICE-V2（2026-12-29，491b9acf7 Mac 重跑后）

## 分数变化（基线 503544550 → 491b9acf7）

| 模块 | 基线 | 现在 | killed 变化 | survived | no cov | 距 80 还差杀 |
|---|---|---|---|---|---|---|
| contract | 52.10 | 57.42 | 645→711 | 443 | 85 | ~281 |
| loop | 55.70 | 61.85 | 677→737 | 369 | 96 | ~222 |
| verify | 未跑 | 51.75 | 509 | 269 | 213 | ~283 |
| lane | 39.47 | 40.39 | 776→795 | 801（749↑） | 433 | ~823 |

verify LOOP-06 Mac 红条已修（realpath），这条过。补强效果不及格：lane 声称补齐四个行段，killed 只 +19，survived 不降反升——新测试覆盖到了代码但断言没杀死变异体。打法必须改，不是加量。

## survived 构成（491b9acf7 报告解析）

- ConditionalExpression 是四模块共同大头：contract 142 / loop 139 / verify 83 / lane 294。分支改 true/false 抓不到，要补的是每个守卫条件的正反两例 + 断言返回值/副作用，不是多跑一遍主路。
- contract Regex 98：正则变异几乎全活，补正反例字符串表。
- StringLiteral：contract 63 / loop 64 / verify 55 / lane 153，另 no cov 里 lane 140。行为相关（键名、状态串、路径）补断言；纯文案逐条标注理由，不许整类排除。
- lane no cov 433 仍集中 206-296（81）、795-972（71）、1224-1385（62）——上轮说补齐的行段 795-972、1224-1385 几乎没动，先解释为什么，再补。

## 打法改法（下一轮按这个来）

1. 从 reports/mutation/dispatch-<mod>.json 导出 survived+no cov 清单，按函数分组，逐组写表驱动测试：每个守卫条件至少一正一反，断言具体字段值，不许只断言 ok/不抛错。
2. 每轮只攻一个模块，补完 push 报 hash，用户 Mac 重跑报 killed 增量；增量 <50 的轮次停下来说明原因，不许声称「补齐」。
   - **Stryker 不在 Windows 跑**（2026-12-29 用户拍板）：Windows 单模块 contract 跑 11 分 57 秒且主进程不退出、taskkill 残留；Mac 同模块 22 秒干净退出。Windows 只跑普通测试（node --test）确认绿，变异分数一律 Mac 验证。
3. lane 先做等价变异/死代码审计：433 no cov 里哪些是真死代码、哪些是平台分支（win32/darwin）、哪些是等价变异，清单落盘。死代码删、平台分支标注、真缺口补测试。
4. break 80 不变。若审计后证明 80 在现口径（含 StringLiteral/Regex 全变异）不可达，带数据走仲裁，不许自行降门槛或排除变异类。

## 顺序

contract（差 281，Regex+Conditional 集中）→ loop（差 222）→ verify（差 283，no cov 213 先清）→ lane（审计先行）。每模块 push 报 hash，用户 Mac 重跑验证。05-02 可并行，但不许改 dispatch 四模块与测试文件，避免与验证中的 hash 冲突；要改先报。
