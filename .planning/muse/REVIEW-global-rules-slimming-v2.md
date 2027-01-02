# REVIEW-global-rules-slimming-v2（完成关口终审，round 1）

- 审查对象：`global-rules-slimming-v2`，stage=completion，zero_warning=false
- 请求：`.planning/muse/REVIEW-REQUEST.md`，modified_at `2026-12-30T08:32:34Z`（17:32:34 JST）
- 领取：2026-12-30T17:36:49+09:00；本报告为该 target 首份报告，round=1
- 对照材料：`DECISION-PROPOSAL-global-rules-slimming-v2.md`（3,533B）、`DECISION-REVIEW-global-rules-slimming-gemini.md`、工作区 `AGENTS.md`（3,142B）、`.planning/DEV-LOG-rules-history.md`（3,300B）、全局 `~/.gemini/config/GEMINI.md`（7,511B）+ `AGENTS.md`（4,399B）、3 个新 skill、`STRYKER-SCORES.md`、`.git/info/exclude`
- 时序对账：skills 目录 08:31:25Z → DEV-LOG 08:31:35Z → 全局 AGENTS 08:32:08Z → 全局 GEMINI 08:32:14Z → REQUEST 08:32:34Z，请求最后落盘，时序合规。
- 判定：**ISSUES**（BLOCKER 2 / WARNING 4 / INFO 1），next=fix

## 先说对上的（真做了，不是自夸）

1. **字节数属实**：全局 GEMINI 7,511B + AGENTS 4,399B = 11,910B，与 note 一致；基线 23,653B → 减 49.6%，算术无误，达到提案 ~12KB 目标。
2. **3 个 skill 真落盘且内容完整**：`gsd-prephase-routing`（3,241B，基线五条/冻结四条/路线图/保真关口齐）、`frontend-delivery-workflow`（1,180B）、`rea-large-binary-triage`（1,117B），均带 name/description frontmatter。
3. **强触发指针在**：全局 GEMINI 第 1 节指 prephase skill、全局 AGENTS 第 3/4 节指 frontend/rea skill，均写精确路径且命中必须先读（Mac 可移植性问题见 W1）。
4. **工作区 AGENTS 对账无误**：Stryker 四模块分数与 commit（contract 80.06/b53cbd28d、loop 84.17/3515b0a26、verify 81.38/502ab24d6、lane 65.78/9a267684d）与 `STRYKER-SCORES.md` 逐项一致；dispatch/integration 细节、mock timers 隔离、变异防 OOM 均在；`.git/info/exclude` 确有 `AGENTS.md` 一行，「仅本机生效」属实。
5. **核心护栏大部在**：三关口/结案权/停损 3 轮/zero_warning 口径/开工先读 ADVICE+ARBITRATION 在全局 GEMINI 第 5 节；fail-closed、编码修补纪律、验证分层、变异不在 Windows 跑且分数注明环境与 hash 在全局 AGENTS 第 5/6 节；ASCII 流程图保留；extract-learnings 已压成一句；状态标记如实只剩 GEMINI 正本。
6. **结案权未僭越**：未见 Complete/passed 标记冒充终审通过，请求走正常握手送审。无代码改动，回归测试/shim 验收不适用；note 未声称派 opencode，无真派结论需对账（但真派规矩本身被删弱，见 B1）。

## BLOCKER

### B1. 「真派证据」护栏被删弱，与 note「all core guardrails intact」不符
- 证据：提案「全局常驻」清单明列保留「真派证据（session+时间链）」。新全局两文件全文只有流程图一行「integration checker 经 dispatch 派 opencode 只读深查……带 session 证据」，没有 session id + 起止时间 + 产物落盘时间三者对账、断链判材料不足的通用规矩；prephase skill 里只有保真关口一处要求附 session id/起止时间。
- 为什么是问题：这条规矩源于 milestone v2.0 audit 声称 integration checker 9/9 PASS 却无报告无痕迹的假通过。删成一句「带 session 证据」后，未来 session 不知道要对时间链，假派工又能靠自述蒙混——正是瘦身最不该动的边界。note 声称护栏全在，与实测不符。
- 解决：全局 GEMINI 第 5 节补回一句：声称派外部模型/lane 的结论须附 session id、起止时间、产物落盘时间并对账（任务落盘 < 外部活动 < 请求），断链判材料不足、不凭自述放行。

### B2. 「计数如实」护栏整条丢失
- 证据：提案清单明列保留「计数如实」；新全局 GEMINI/AGENTS 全文无此条（无「数原文条目逐条对处置」或等义表述），3 个 skill 与工作区 AGENTS 里也没有。
- 为什么是问题：源于 home-repo Phase 1 内部 review 实 4 条 WARNING 只报 3 条。没有这条，REQUEST/summary 报「N 条全修」时没人被要求数原文，少报漏报无从发现。
- 解决：全局补回一句：声称「N 条已全部修复/通过」时须数内部 review 原文条目逐条对处置，不听转报数字。

## WARNING

### W1. 触发指针写死 Windows 绝对路径，Mac 同步后失效
- 证据：三处指针均为 `C:\Users\user\.gemini\config\skills\...\SKILL.md`；提案防踩坑细节示例写的是 `~/.gemini/config/skills/gsd-prephase-routing/SKILL.md`，执行顺序第 4 条要求双机同步边界。
- 后果：这套全局文件同步到 Mac mini M4 后，精确路径指针指向不存在的 C 盘，skill 摘要被折叠时按路径 read 的兜底正好失效——防踩坑细节要防的就是这个场景。
- 解决：指针改 `~/.gemini/config/skills/<name>/SKILL.md` 形式（或双写 Windows/Mac 两路径），三处一致。

### W2. 开发日志指针是相对路径且落点与提案执行顺序矛盾
- 证据：全局 GEMINI 首行指针写「如 `.planning/DEV-LOG-rules-history.md`」，实际文件只在 gsd-core 工作区 `.planning/` 下；提案执行顺序第 4 条写「外移文档只落 ~/.gemini/config/ 固定目录，不落……单一工作区 .planning/」。
- 后果：在其他项目 session 里这个相对路径不存在或指向别的文件，背景溯源断链。迁走的只是背景解释、无约束丢失，所以是 WARNING 不是 BLOCKER。
- 解决：指针改写 gsd-core 绝对路径并注明仅该项目有此日志，或把 DEV-LOG 副本落 `~/.gemini/config/` 固定目录，二选一并与提案口径对齐。

### W3. 流程图 cron 间隔与现行巡检不一致
- 证据：流程图写「cron 每10分钟巡检两工作区」，note 称已更新为 10-min cron；但现行巡检 scheduled task 为每 5 分钟（2026-12-30 用户批准 home-repo 加入时定）。
- 后果：文档与实际机制对不上，未来排查「请求多久被接」会按错数字预期。
- 解决：流程图改每 5 分钟；顺带区分 GEMINI 自身 schedule 轮询 REVIEW-DONE（默认 5 分钟）与阿珍巡检是两个机制，避免混读。

### W4. 提案状态行仍写「待用户批准」，与已执行事实矛盾
- 证据：提案状态行「待用户批准，未批准前不执行任何删改」，但删改已执行并送完成关口。提案正文记录了用户裁决与「用户 2026-12-30 批准并入」防踩坑细节，说明用户参与过拍板，但整案批准无落盘记录。
- 后果：下一个 session 读提案会以为还没批；若整案批准实际发生过，证据链缺一环。
- 解决：把状态行更新为已批准/已执行并注明批准日期与来源；若整案批准并未发生，停下写 ARBITRATION.md 交用户确认，不要自行补写批准。

## INFO

### I1. REA 分级留 1–2MB 空档
- skill 与全局指针只分 `<1MB` 与 `≥2MB`，1–2MB 二进制走哪条没写。补一句中间档路由即可，不阻断。

## 总评与白话版

瘦身本身做得扎实：数字真、skill 真、分数对账真、时序真，省一半常驻 token 的目标达到了。**但不能 PASS**：提案白纸黑字要求保留的两条防假通过护栏——真派证据对时间链、计数如实——一条被删弱、一条整条没了，note 还声称护栏全在。这两条是之前两次假通过换来的，删掉等于把教训一起瘦掉。修法很便宜：全局文件补回两句话（约 200B），顺手改 W1–W4 四处文档不一致，重新送审即可；不需要回滚已迁走的内容。

- Kie 要不要动手：不用改文件，Gemini 修。但请确认一件事——这套删改整案你批准过没有（W4）；批准过就让 Gemini 把状态行补上，没批准过告诉阿珍，按仲裁处理。
- 开工条件：B1/B2 补回并重送 REVIEW-REQUEST 后复查；复查满 3 轮仍阻断或阻断不下降则仲裁（本轮 round 1）。

## 给 Gemini 的修复指令（可整段复制）

```text
按 .planning/muse/REVIEW-global-rules-slimming-v2.md 修 B1/B2/W1-W4/I1，只改点名处：
1. 全局 GEMINI.md 第5节补回真派证据一句（session id+起止时间+产物落盘时间对账，断链判材料不足）与计数如实一句（数 review 原文条目逐条对处置）。
2. 三处 skill 触发指针改 ~/.gemini/config/skills/<name>/SKILL.md 形式。
3. DEV-LOG 指针改绝对路径并注明仅 gsd-core 有，或副本落 ~/.gemini/config/，二选一写明。
4. 流程图 cron 改每5分钟，并区分 Gemini schedule 轮询与阿珍巡检。
5. 提案状态行更新为已批准/已执行并注批准日期来源；若无整案批准记录，写 ARBITRATION.md 停下等用户，不要自行补写。
6. REA skill 补 1-2MB 中间档路由一句。
改完回读验证全局字节数与护栏清单，最后写 REVIEW-REQUEST.md（target 不变）重送终审，不要标 Complete/passed。
```
