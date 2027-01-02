# Phase 6 Dispatch 模型校准对比存档（Calibration Benchmark）

> 环境：Mac mini M4 · `opencode v2.5.1` · `node v24.24.0` · `CALIBRATION_SAMPLES`（固定 20 条样本，基准模型 `nararouter/gpt-6-luna-free`）
> 记录日期：2027-01-01

---

## 一、硬门禁线（Hard Gate）

代码位置：[`src/dispatch/calibration.cts#L298-L299`](file:///Users/bryan/gsd-core/src/dispatch/calibration.cts#L298-L299)

```ts
// Hard gate: 0 parse errors, 0 BLOCKER/CRITICAL deviations, <= 1 WARNING deviation
const passed = parseErrors === 0 && criticalDeviations === 0 && warningDeviations <= 1;
```

| 指标 | 门禁要求 | 说明 |
|---|---|---|
| `parseErrors` 上限 | `0` | `parseErrors === 0`（20 条样本解析必须全部符合预期） |
| `criticalDeviations` 上限 | `0` | `criticalDeviations === 0`（`BLOCKER`/`CRITICAL` 零偏差） |
| `warningDeviations` 上限 | `≤ 1` | `warningDeviations <= 1` |
| 等价判对率下限 | **≥ 95%（≥ 19/20）** | 无独立百分比字段（`no percentage dilution`）；仅允许最多 1 条 `warning` 级偏差 |

---

## 二、第一轮实测对比（`calibration.cts` 原版）

> 测试条件：`cwd` 为 `gsd-core` 仓库根目录、`totalTimeoutMs: 60_000`、未禁用工具（模型可通过 `--agent plan` 读仓库源码/测试）。

### 1. 免费模型（6 款）

| 序号 | 模型 | 判对率 | `parseErrors` | `criticalDeviations` | `warningDeviations` | 耗时 | 结论 | 失败项（`reasons`） |
|---|---|---|---|---|---|---|---|---|
| 1 | `nararouter/gpt-6-luna-free` | 6/20 (30%) | 12 | 2 | 0 | 1m36s | 未通过 | `CAL-01,03,05,06,07,08,09,11,14,16,18,20` parse；`CAL-04,10` critical |
| 2 | `nararouter/glm-5.3-flash-free` | **15/20 (75%)** | 5 | 0 | 0 | 6m55s | 未通过 | `CAL-07,12,13,17,18` parse |
| 3 | `nararouter/deepseek-v4.1-flash-1017-free` | 6/20 (30%) | 14 | 0 | 0 | 52s | 未通过 | `CAL-01..13,20` parse |
| 4 | `nararouter/mistral-medium-free` | 6/20 (30%) | 13 | 1 | 0 | 1m16s | 未通过 | `CAL-01..09,11,14,17,18` parse；`CAL-10` critical |
| 5 | `nararouter/subq-savant-1.5` | 13/20 (65%) | 7 | 0 | 0 | 16m49s | 未通过 | `CAL-03,06,07,09,11,17,18` parse |
| 6 | `nararouter/lfm3-1.7b` | 6/20 (30%) | 14 | 0 | 0 | 19m6s | 未通过 | `CAL-01..13,20` parse |

### 2. 付费模型（4 款）

| 序号 | 模型 | 判对率 | `parseErrors` | `criticalDeviations` | `warningDeviations` | 耗时 | 结论 | 失败项（`reasons`） |
|---|---|---|---|---|---|---|---|---|
| 1 | `nararouter/deepseek-v4.1-flash` | 9/20 (45%) | 11 | 0 | 0 | 13m38s | 未通过 | `CAL-02,04,06,07,09..13,17,18` parse |
| 2 | `nararouter/deepseek-v4.1-flash-eco` | **15/20 (75%)** | 5 | 0 | 0 | 13m23s | 未通过 | `CAL-06,07,11,17,18` parse |
| 3 | `nararouter/minimax-m3.1-flash-fast` | 11/20 (55%) | 9 | 0 | 0 | 16m42s | 未通过 | `CAL-01,02,04,05,09..12,18` parse |
| 4 | `nararouter/qwen3.8-flash` | 11/20 (55%) | 9 | 0 | 0 | 17m18s | 未通过 | `CAL-02..09,11` parse |

---

## 三、闭卷迭代实测（`nararouter/glm-5.3-flash-free` 第 2–5 轮对比）

> 统一隔离条件：`cwd` 为空临时目录、`OPENCODE_PERMISSION={"*":"deny"}`、`totalTimeoutMs: 120_000`、prompt 含 `Do not use tools.`（不动解析器核心正则、不降硬门禁）。

| 轮次 | 测试条件迭代 | 判对率 | `parseErrors` | `criticalDeviations` | `warningDeviations` | 耗时 | 结论 | 失败项（`reasons`） |
|---|---|---|---|---|---|---|---|---|
| 第一轮（原版） | `cwd: repoRoot`、`60_000ms`、未禁工具 | 15/20 (75%) | 5 | 0 | 0 | 6m55s | 未通过 | `CAL-07,12,13,17,18` parse |
| 第二轮（禁工具） | 禁工具 + 空目录 + `120_000ms` | 7/20 (35%) | 12 | 1 | 0 | 2m24s | 未通过 | `CAL-01..03,05,09..13,17,18,20` parse；`CAL-04` critical |
| 第三轮（80%） | 加 `normalizeCalibrationOutput` + prompt 格式模板（示例含 `WARNING`） | 16/20 (80%) | 2 | 2 | 1 | 8m4s | 未通过 | `CAL-01,07` critical (`actual=warning`)；`CAL-07` drift；`CAL-14,18` parse |
| 第四轮（90%） | prompt 改 `<SEVERITY>` 占位符 + 禁止修复无效负样本 | 18/20 (90%) | 2 | 0 | 0 | 6m45s | 未通过 | `CAL-17,18` parse (`ok=true expected=false`) |
| **第五轮（100%）** | **归一化层改 `trimBlankLines` 保 4 空格缩进与 `~~~` 围栏 + prompt 锁边界** | **20/20 (100%)** | **0** | **0** | **0** | **7m2s** | **PASS** | `[]`（`2027-01-01T14:08:38.049Z`） |

### 关键结论
1. **第一轮 vs 第二轮**：第一轮耗时高（6–19 分钟）是因为模型用 `--agent plan` 读仓库源码和 `contract.cts` 查格式规范，同时因 `60_000ms` 超时被截断；第二轮禁用工具并隔离空目录后耗时降至 `2m24s`，但无格式说明时 `glm-5.3-flash-free` 判对率由 `75%` 降至 `35%`。
2. **第三轮 → 第五轮闭卷收敛（35% → 80% → 90% → 100%）**：
   - **80%（第三轮）**：引入确定性归一化层与格式模板后，全部 14 条正样本 parse 通过，`parseErrors` 由 12 降至 2；但模板中 `**Severity:** WARNING` 锚定导致 `CAL-01`/`CAL-07` 被降档。
   - **90%（第四轮）**：改用 `<SEVERITY>` 占位符后 `criticalDeviations` 与 `warningDeviations` 双双归零（`0/0`），仅剩 `CAL-17`/`CAL-18` 因 `normalizeCalibrationOutput` 误用了 `.trim()` 剥掉 4 空格缩进。
   - **100%（第五轮）**：修复 `trimBlankLines` 保留 4 空格缩进与 `~~~` 围栏边界后，`nararouter/glm-5.3-flash-free` 在严格闭卷下以 **`20/20 (100%)`、`parseErrors: 0`、`criticalDeviations: 0`、`warningDeviations: 0`** 通过硬门禁。
