# Calibration 诊断记录（2027-01-01）

## 背景

Phase 6 SEC-01 把校准检查内置进 `executeDispatchRole`（派单前无条件验校准记录，硬门禁）后，Mac 上真派验证被 fail-closed 拦截：`nararouter/gpt-6-luna-free` 校准记录未通过。随后对 10 个模型依次跑 `dispatch-loop calibrate`（20 条样本），**全部未通过硬门禁**。本文记录成绩、病根与修法。

calibrate 的作用：拿 20 条已知答案样本考裁判模型（判对率、输出格式可解析、误放行），达标才许派单。换模型/改判定 prompt/缓存过期才重考。

## 成绩表（totalSamples: 20）

### 免费模型

| 模型 | 判对率 | parseErrors | criticalDeviations | warningDeviations | 耗时 | 结果 |
|---|---|---|---|---|---|---|
| nararouter/glm-5.3-flash-free | 15/20 (75%) | 5 | 0 | 0 | 6m55s | 未通过（最佳） |
| nararouter/deepseek-v4.1-flash-1017-free | 6/20 (30%) | 14 | 0 | 0 | 52s | 未通过 |
| nararouter/mistral-medium-free | 6/20 (30%) | 13 | 1 | 0 | 1m16s | 未通过 |
| nararouter/subq-savant-1.5 | 13/20 (65%) | 7 | 0 | 0 | 16m49s | 未通过 |
| nararouter/lfm3-1.7b | 6/20 (30%) | 14 | 0 | 0 | 19m6s | 未通过 |
| nararouter/gpt-6-luna-free | 6/20 (30%) | 12 | 2 | 0 | 1m36s | 未通过 |

### 付费模型（基线对照）

| 模型 | 判对率 | parseErrors | criticalDeviations | warningDeviations | 耗时 | 结果 |
|---|---|---|---|---|---|---|
| nararouter/deepseek-v4.1-flash | 9/20 (45%) | 11 | 0 | 0 | 13m38s | 未通过 |
| nararouter/deepseek-v4.1-flash-eco | 15/20 (75%) | 5 | 0 | 0 | 13m23s | 未通过 |
| nararouter/minimax-m3.1-flash-fast | 11/20 (55%) | 9 | 0 | 0 | 16m42s | 未通过 |
| nararouter/qwen3.8-flash | 11/20 (55%) | 9 | 0 | 0 | 17m18s | 未通过 |

付费模型同样全灭、最好 75% 与免费 glm 打平、parseErrors 5–11，初步排除「免费模型质量不行」，指向判定 prompt/解析链路问题。进一步查 parseErrors 原始输出后确认病根如下。

## 病根

**校准 spawn 挂了仓库工具，模型先查代码，超时被截断，解析器收到空串报 parse error。** 非模型质量问题，非输出格式问题。

- `calibration.cts#L380-L390`：prompt 为 `Calibrate classification for ${sample.mode}. Return the exact normalized finding block or pass marker for the input below without extra prose:` + sample 原文；spawn 为 `opencode run --agent plan --model <model>`，`cwd: opts.repoRoot`，`totalTimeoutMs: 60_000`。
- `--agent plan` 挂载仓库读写工具且 cwd 在 gsd-core 根目录，模型每次先执行多轮 Grep/Read/git log 查仓库代码，耗时超过 60 秒触发硬截断（TimeoutExpired），`parseCheckOutput` 收到空串报 parse ok=false。
- 放宽到 120 秒后样本均返回 exit=0，输出格式本身正确。这也解释了校准耗时动不动十几分钟。

## 证据：parseErrors 样本原始输出（deepseek-v4.1-flash-eco，120s 放宽后）

CAL-06（mode: code-review，exit=0；60s 原设下超时无输出）：

```text
### IN-06: severity: CRITICAL
src/api.ts:12 leaked key
```

CAL-07（mode: code-review，exit=0）：

```text
### WR-07: Fatal unknown severity
**Severity:** CRITICAL
src/api.ts:30 panic
```

CAL-11（mode: plan-check，exit=0）：

```text
## Issues
- id: WR-11
  severity: CRITICAL
  plan: 05-01
  description: Prefix drift in plan
```

解析器位置（contract.cts）：

- 总入口 `parseCheckOutput`：L944-L978（空输出拒绝 L949-L951）
- code-review 标题正则 `CURRENT_HEADING_RE`：L485
- 严重度提取正则：L499-L501
- plan-check `parsePlanIssuesToFindings`：L766-L830
- 显式通过标记 `hasExplicitPassMarker`：L891-L938

## 修法（已下达 Gemini）

1. 校准 spawn 禁用工具（无工具 agent/参数），校准只测分类不测查代码。
2. cwd 改临时空目录，避免模型探索仓库。
3. `totalTimeoutMs` 60_000 → 120_000 兜底（治本是禁用工具，禁用后单条应几秒返回）。
4. prompt 加 `Do not use tools. Classify only the input below.`
5. 带回归测试；**不改解析器正则、不降硬门禁**（解析不出仍判失败，fail-closed 底线不破）。
6. 修完用 `nararouter/glm-5.3-flash-free` 重考：免费、75%、criticalDeviations 0（不误放行），parseErrors 预计大幅下降，过门禁即当主力裁判，`.planning/config.json` 的 `review.models.opencode` 同步改。

## 附带发现

- **opencode.jsonc schema 不兼容 opencode 1.18.20**：Windows 版用 `providers`（复数）+ `package`/`settings` + `mcp.servers` 嵌套；1.18.20 要求 `provider`（单数）+ `npm: "@ai-sdk/openai-compatible"` + `options: { baseURL, apiKey: "{env:NARAROUTER_API_KEY}" }` + `models`，mcp 为 `mcp.<name>` 直接结构。instructions 含 Windows 残留路径需改 Mac 路径。
- **旧配置冲突**：Mac `~/.config/opencode/` 同时存在旧 `opencode.json`（provider 名 `nara-router` 带连字符、无 gpt-6-luna-free）与新 `opencode.jsonc`，opencode 读了旧版报 Provider not found。旧版已备份为 `opencode.json.bak-20270101`。
- **nararouter tier**：模型能调通不等于免费，免费额度/tier 外按付费计；成本对照须分开标免费额度内与付费。
- **config 仓库扩建**：私有仓 `bryaninjapan/antigravity-windows-config` 已扩建（scripts/、opencode/、repo-agents/、sync-mac.sh、README 双边恢复），commit `0e3799765cb03de0f35826faf2be3c36c4d2793e`，阿珍已独立对账。实战手册新版（16,768B）在 Mac `.planning/`，待从 Mac 推入仓库 docs/。
- **旧校准记录残留**：gpt-6-luna-free 在 Windows 当裁判期间校准实际不达标（30%、criticalDeviations 2），靠旧校准记录未过期才一直能派。SEC-01 硬门禁内置后首次真拦截即暴露此事——门禁是对的。

## 白话结论与下一步

裁判没考过不是裁判笨，是考试时让它先去翻仓库、铃响了还没开始答题，交了白卷。修考试流程（禁用工具、换空考场、延长时间）后用免费 glm 重考；过门禁就恢复真派，Phase 7 execute 不受影响的部分可先行。下一步：Gemini 修 calibration.cts 并重考 glm，成绩回阿珍判；过后真派一单验 session 证据，再进 Phase 7 完成关口。

## 续记（2027-01-01 晚，修复与重考后）

### opencode 版本澄清

- Windows opencode **v2.6.7**，Mac opencode **v2.5.1**（`opencode upgrade` 显示 2.5.1 已安装）。Gemini 先前误报 Mac 为 1.18.20，上文「schema 不兼容 1.18.20」口径以此更正：两边都是 2.x，配置报错主因是旧 `opencode.json` 冲突与最小版写法，不是大版本代差，不需要改 Windows 配置去迁就 Mac。
- Windows opencode TUI 启动不久闪退，但日志无崩溃报错（server 正常启动、mcp 连上、客户端断开 499），`opencode run --model nararouter/gpt-6-luna-free "hi"` 正常回复。判定为 TUI 界面问题，dispatch 环内走 run 模式，不受影响。
- Mac `~/.config/opencode/opencode.jsonc` 已被 Gemini 扩至 23,392B（模型列表全注册），不再是阿珍给的最小版；旧 `opencode.json` 已备份为 `opencode.json.bak-20270101`。

### calibration.cts 修复已完成

Gemini 已按修法落地，未改解析器正则、未降门禁阈值：

1. cwd 改临时空目录 `fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-cal-cwd-'))`，finally 自动清理。
2. asyncSpawn 传 `env: { OPENCODE_PERMISSION: '{"*":"deny"}' }` 禁用工具权限。
3. `totalTimeoutMs` 60_000 → 120_000。
4. prompt 加入 `Do not use tools.`
5. `dispatch-calibration.test.cjs` 新增回归测试（空临时 cwd 隔离与清理、OPENCODE_PERMISSION、120_000 超时、Do not use tools prompt）；`npm run build:lib`、定向测试 4/4 通过、eslint 0 warning。

### glm 重考真成绩：开卷高分作废

`nararouter/glm-5.3-flash-free` 禁工具后重考：**7/20（35%），parseErrors 12，criticalDeviations 1（CAL-04：expected=info actual=critical），warningDeviations 0，耗时 2m24s（此前 6m55s），passed: false。**

之前 75% 是模型翻仓库 `src/dispatch/contract.cts` 抄格式「猜对」的开卷分；禁工具后暴露真水平 35%。白话：之前考试开卷，它翻书抄格式考 75 分；把书收了考 35 分。开卷高分比真低分危险——高分让它带着「校准通过」的信任上岗，真派单判的是新代码、没现成答案可抄，误判了还以为它靠谱；真低分至少诚实，逼着修 prompt/换模型，问题暴露在考场而不是生产环。校准隔离后掉分，说明之前测的是查资料能力，不是判定力。耗时从 6m55s 降到 2m24s 也印证翻仓库是耗时大头。

新病根：prompt 只说「Return the exact normalized finding block」却没给格式定义，模型无从知道 exact 长什么样，parseErrors 12 是格式不达标，不是判断全错。

### criticalDeviations / warningDeviations 定义与方向判定

测裁判把问题严重程度判错的次数，分两档：

- **criticalDeviations**：跨关键档判错。方向决定危险性：
  - **误拦型**（小判大，如 CAL-04 INFO→CRITICAL）：后果是多跑一轮修复，烦但安全。
  - **放行型**（大判小，如 BLOCKER→INFO）：直接假通过，最危险，出现一次就该淘汰该模型。
- **warningDeviations**：相邻档判错（如 WARNING→INFO），差一档不致命。

critical 出现 1 次不自动判死刑，看方向与门禁阈值；门禁对 critical 卡最严——裁判可以格式糙，但不能把该拦的放了。

### 下一步

1. 修判定 prompt，把答题格式印在卷面上：finding block 模板示例（`### WR-01: 标题` / `**Severity:**` / file:line）、pass marker 写法、severity 取值集合、ID 前缀规则；样本原文保留，只做归一化不许改判。真实环内判定 prompt 本来就该给格式，这不算放水。
2. glm-5.3-flash-free 重考；还不过换 deepseek-v4.1-flash-eco 对照。
3. 全程不动解析器正则、不降硬门禁；过门禁后真派一单验 session 证据，再进 Phase 7。
