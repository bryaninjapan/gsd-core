# gsd-addon Dispatcher 改造設計稿

**狀態**：待用戶確認（2026-12-28）
**路線**：從 gsd-core 接口開始——先摸清 core 合同，dispatcher 只做翻譯、運輸、生命週期與狀態機，不發明新格式、不重寫語義層。
**背景診斷**：addon 邊界劃錯。`prompts/*.md` 重寫了 core 的 agent 語義層（check / revise / code-review / code-fixer），沒有狀態機/停損控制器，閘門全靠 prompt 自覺，bash 不能在 Windows 跑。用戶痛點：Claude plan / DeepSeek check / fix 循環不收斂、模型同源偏見。

---

## 1) Core 合同摘要（證據）

以下均讀自用戶 PC 上 Antigravity 安裝的 gsd-core v1.26.0（`.gemini\antigravity\gsd-core\`，agents 在 `.gemini\config\agents\`）。

### 1.1 Revision Loop 已經是 core 的標準模式，且帶停損

`references/revision-loop.md` 定義 Check-Revise-Escalate，**max 3 iterations**：

- 通過條件：checker PASSED 或只有 INFO 級 issue → 接受，退出。INFO 永遠可接受，不觸發 revision。
- 停損一（stall detection）：追蹤每輪 BLOCKER + WARNING 總數；**issue count 不下降（>= 上一輪）→ 立即 escalate 給用戶**，不等跑滿 3 輪。
- 停損二（iteration cap）：超過 3 輪 → gate prompt 問用戶「Proceed anyway / Adjust approach」，不自動繼續。
- 每輪 fresh agent spawn，不延續同一 context；checker feedback 必須 inline 傳給 revision agent。
- 進度顯示格式：`Revision iteration {N}/3 -- {blocker_count} blockers, {warning_count} warnings`。

**關鍵含義**：用戶要的停損規則 core 已經有（3 輪上限 + 不下降即 escalate + INFO 不擋路）。addon 的問題不是 core 沒有，而是 addon 的 prompts 繞開了這套合同、自己手動轉環，所以停損從未生效。改造不需要發明新停損規則，需要的是讓 dispatcher **執行** core 的停損規則。

### 1.2 Finding schema 是 core 定義的，addon 的字段名已漂移

`revision-loop.md` 明文：checker issue 的字段名以 plan-checker 的 `<issue_structure>` 為準——`plan`、`dimension`、`severity`、`required_property`、`description`、`task`、`fix_hint`。並且點名：**沒有 `suggested_fix` 字段，也沒有 `finding` / `affected_field` 字段——那些名字是 drift**，所有 producer 現在都 emit 上述 schema。

addon 的 `prompts/check.md` 用的正是 `finding` / `affected_field` / `suggested_fix`——即 core 文件裡點名的漂移格式。這是「先寫語義層、後對齊」的直接證據（Phase 11/12 Prompts Alignment 的代價）。

語義分工（revision-loop.md 的 BINDING / NON-BINDING 規則）：

- **BINDING**：`required_property`（必須成立的不變量）、`description`（它不成立的證據）、`severity`。
- **NON-BINDING**：`fix_hint`——只是達成 property 的一個示例路徑，永遠不是指令。用更小或不同的機制讓 property 成立，同樣算 addressed，也計入 issue-count / stall 檢查。

Revision 指令模板要求：滿足所有 BLOCKER 的 required_property；WARNING 盡量滿足或解釋為何可接受；不引入新 issue；保留未被 flag 的內容；明示「必須減少 count，否則 loop 終止」。

### 1.3 REVISION_CONFLICT 協議：衝突不耗預算，但有界

`revision-loop.md` 的 Conflict Return 一節（plan-phase / quick / ui-phase / verify-work 共用）：

- Revision agent 若發現 fix_hint 與 locked decision / 約束衝突，**不照做、不繞過**，返回 `REVISION_CONFLICT`，點名衝突與考慮過的替代方案，且已處理所有不衝突的 issue。
- Conflict **不計入 iteration、不更新 prev_issue_count、不立即 re-spawn checker**——它不是一次失敗的嘗試，耗預算是懲罰正確的拒絕。Iteration 在 producing agent 返回之後才 +1（step g），正是為了讓 conflict 能被扣住不計。
- 有界方式兩條：同一 `required_property` 連續衝突兩次 → resolution 沒生效，escalate 為 stall；總 conflict 達第三次 → escalate（換 property 名也逃不掉）。Conflict cap 與 revision cap 分開、疊加。
- 記錄通道：`review.md` 在 artifact title 後有 writer-owned slot（`<!-- gsd-plan-revision-conflicts:begin/end -->`），每條 conflict 一行 checkbox `- [ ] REVISION_CONFLICT {dimension}/{plan} — required_property: ... | conflicts with: ... | alternatives: ...`；open line 阻擋 convergence；寫入前必須 sanitize agent 文本（折疊換行、剝前導 `#`/`-`/`|`/fence），一條 conflict 恰好一行，防偽造記錄。
- 解決路徑：問用戶（adopt alternative / override constraint / amend constraint）；「帶著 blocker 接受」不在此處提供，那是 cap escalation 的選擇。無人可問時（`--auto`、background/nested agent）不 re-spawn，直接 escalate 並停 workflow，輸出 `PLANNING STOPPED: research questions need a user ruling`。

### 1.4 Agent 完成合同：三種 Kind，機器強制

`references/agent-contracts.md`：每個 agent 的 completion marker 與消費方式登記成表，`Kind` 恰好三選一：

- `sentinel-match`：workflow 以 exact-case 字串匹配 marker（如 plan-checker 的 `## VERIFICATION PASSED` / `## ISSUES FOUND`；planner 的 `## PLANNING COMPLETE`、`## REVISION_CONFLICT` 等）。
- `artifact+query`：agent 寫文件，caller 讀 artifact（如 code-reviewer 寫 REVIEW.md、code-fixer 靠 fix commits + REVIEW.md resolution state + git log、verifier 靠 `*-VERIFICATION.md` + `gsd_run query verification.status`）。
- `structured-return`：agent 無 Write 工具，返回可解析的 inline 段落/JSON。

Marker 必須是行首 H2、全大寫為標準；`Consumed by` / `Kind` 欄位由 `check:contract-drift`（`scripts/check-contract-drift.cjs`）機器交叉核對，stale row 是 violation。Handoff 合同示例：Planner→Executor 經 PLAN.md frontmatter（phase, plan, type, wave, depends_on, files_modified, autonomous, requirements）+ `<objective>/<tasks>/<verification>/<success_criteria>`；Executor→Verifier 經 SUMMARY.md frontmatter + commits 表 + deviations + Self-Check。

**含義**：dispatcher 判斷「士兵做完了沒、結果是什麼」不該靠解析散文，該靠 marker 匹配或 artifact 查詢——與 core 同一套判據。

### 1.5 Checker / Reviewer 的 severity 定義（core 原生）

- `agents/gsd-plan-checker.md`：adversarial stance（假設 plan 有缺陷直到證據證明），每條 issue 必須帶 severity：**BLOCKER**（不修 phase goal 達不成）、**WARNING**（品質降級，execution 可進行）、**INFO**（advisory；所有 gate 只計 BLOCKER + WARNING，INFO 單獨永遠不強制 revision，#3724）。無 severity 分類的 issue 不是有效輸出。Modes：standard / gap_closure / reviews / quick-full / quick-batch-item，由 `<verification_context>` 的 `**Mode:**` 行選擇。
- `agents/gsd-code-reviewer.md`：同樣 adversarial；finding 分 **BLOCKER**（錯誤行為/安全漏洞/數據丟失，ship 前必修）與 **WARNING**（品質/可維護性/robustness 降級，應修）；無分類不是有效輸出。產出 REVIEW.md（artifact+query）。

注意：core 的 code-reviewer 只有 BLOCKER/WARNING 兩級；addon prompts 用的 CRITICAL/HIGH/MEDIUM/LOW 四級是自創的，又一處漂移。

### 1.6 Dispatch isolation gate：能力協商、fail-closed

`references/dispatch-isolation-gate.md`（ADR-1239 / #2584）：dispatch site 決定能否隔離運行 agent 的唯一真相源。

- 決策變量是 `ISOLATION`（`harness-worktree` / `orchestrator-worktree` / `none`），**永遠不按 runtime id 分支**——隔離是 per-host 宣告的協商能力，按 runtime 名判斷必然在新 host 宣告支持時靜默分歧（#2652 的教訓）。
- 解析經 `gsd_run query dispatch-isolation --json`，副作用是持久化到 run-scoped sentinel（`.gsd/dispatch-isolation-sentinel.json`），PreToolUse isolation guard hooks 在 dispatch 瞬間讀它。任何 degrade 後**必須 re-record**（`--force-isolation`），否則 sentinel 與實際 dispatch 不一致，guard 以 exit 2 拒絕 dispatch。
- **Fail-closed 是不變量**：未宣告/未知/無法解析 → 降為 `none`，永不走不安全的平行路徑；resolver 失敗與真正的 `none` 必須可區分（前者不能謊稱 host 無隔離原語）。
- Held degrade：10 分鐘內記錄的 `none` 會被後續 plain query 持有並回報（`held: true` + `decidedAt`），re-record 用 `--renew-held` 刷新 guard 記錄但不重啟 10 分鐘窗口。

**含義**：新 dispatcher 若要平行派工，必須走這套 capability 協商與 sentinel 記錄，不能自己按「OpenCode 就怎樣、Claude 就怎樣」分支。

### 1.7 Plan-review convergence：跨 AI 循環 core 已自動化

`workflows/plan-review-convergence.md`：跨 AI plan 收斂環，自動化手動鏈 `plan-phase → review --codex → plan-phase --reviews → review ...`。

- Orchestrator 只做：init、loop control、解析 CYCLE_SUMMARY 的 HIGH 與 actionable non-HIGH 計數、stall detection、escalation。語義全在被調用的 workflow 裡。
- `--max-cycles N` 默認 3；`--on-escalation ask|exit`（默認 ask；exit 供無人可答的 caller，如 board worker / CI，輸出 CONVERGENCE_STATUS 行；重複 flag 直接拒絕）。
- 功能默認關閉，config gate `workflow.plan_review_convergence`；reviewer flags 由 declared lane roster 派生（`gsd_run review-lane flags`），永不手寫清單（手寫清單曾三處漂移）。
- required_reading 直接 @-import revision-loop / gates / agent-contracts 三份合同。

**含義**：用戶痛點裡的「跨模型 check 循環」core 已有官方自動化形態；dispatcher 的定位應是補 core 缺的那一段——把外部便宜模型（OpenCode + DeepSeek 等）作為 reviewer/executor lane 接入，並用代碼執行停損——而不是另起一套循環。

---

## 2) Dispatcher 邊界（做什麼 / 不做什麼）

### 做（薄運輸 + 生命週期 + 狀態機）

1. **運輸**：把 core 的 workflow / agent 定義原文（或 core 期望的 prompt 結構，如 `<checker_issues>` + `<revision_instructions>` 模板）作為 payload 送給外部模型（OpenCode / Hermes / 其他 lane），在 TARGET_DIR 內執行，回收 marker / artifact。
2. **生命週期**：進程 spawn、hard timeout、idle watcher、retry（指數退避）、日志、exit code 語義、finalize（產出文件驗證、git diff --stat、SUMMARY 路徑回報）、permission audit（目標項目 opencode.json 白名單預檢/修復）。
3. **狀態機與停損控制器**：讀 checker/reviewer 產出的 frontmatter 與 `## Issues` YAML，計數 BLOCKER/WARNING，執行 core 的停損規則（見 §3），決定放行 / 退回 / escalate，輪次與 conflict 計數持久化。
4. **合同翻譯（僅格式層）**：把外部模型的返回正規化為 core 合同（marker 偵測、artifact 路徑、frontmatter schema 校验）；schema 不合規視為派工失敗，不視為「沒有 issue」。
5. **隔離協商**：平行派工前走 dispatch-isolation gate（capability 解析、sentinel 記錄、degrade re-record），fail-closed。

### 不做（語義交還 core）

1. 不寫自己的 checker / reviewer / fixer 角色定義，不維護檢查維度清單——用 core 的 `gsd-plan-checker`、`gsd-code-reviewer`、`gsd-code-fixer` agent 定義與 workflow。
2. 不發明 severity 分級、finding 字段、frontmatter schema——用 core 的 BLOCKER/WARNING/INFO 與 `plan/dimension/severity/required_property/description/task/fix_hint`。
3. 不按 runtime 名分支決定隔離或行為——按 capability 宣告。
4. 不做測試編排（YAML DAG）——`gsd-test/` 為空、引擎不在倉庫，該半部不在本次改造範圍（見 §8 決策點）。
5. 不 fork gsd-core、不改 core 文件——新模塊住在 addon 倉庫，靠 core 的 `--reapply` 機制或 skill 形態掛載（見 §7）。

---

## 3) 狀態機設計（狀態、轉移、停損規則）

設計原則：**直接實現 core 的 revision-loop 合同**，不另立規則；用戶先前接受的「兩輪封頂」與 core 的「max 3 + stall 提前 escalate」取 core 版為準（理由：與上游合同一致，stall detection 實際上比兩輪封頂更早停；如用戶堅持兩輪，見 §8）。

### 狀態

| 狀態 | 含義 |
|---|---|
| `IDLE` | 無進行中循環 |
| `CHECKING` | checker/reviewer 派工中（外部模型） |
| `EVALUATING` | 控制器解析產出、計數、判停損 |
| `REVISING` | producing agent（planner/fixer）派工中，帶 checker feedback |
| `CONFLICT` | 收到 REVISION_CONFLICT，等待仲裁（不耗 revision 預算） |
| `ESCALATED` | 已升級用戶，等待拍板（Proceed anyway / Adjust approach / 仲裁選項） |
| `CONVERGED` | PASSED 或僅 INFO，循環結束，放行下一階段 |
| `FAILED` | 派工層失敗（timeout / idle-kill / schema 不合規 / 產出缺失），與「有 issue」嚴格區分 |

### 轉移與停損規則

```
IDLE --start(phase, mode)--> CHECKING
CHECKING --產出合規--> EVALUATING
CHECKING --timeout/idle/schema 違規--> FAILED（可 retry，計入派工 retry 預算，不計 revision 輪次）
EVALUATING:
  blockers+warnings == 0（或僅 INFO）        --> CONVERGED
  iteration+1 > 3                            --> ESCALATED（cap gate）
  issue_count >= prev_issue_count            --> ESCALATED（stall，不等跑滿）
  否則                                       --> REVISING（prev = count）
REVISING --REVISION_CONFLICT--> CONFLICT（不 increment iteration、不更新 prev）
REVISING --正常返回--> CHECKING（iteration += 1，在返回之後計）
CONFLICT:
  同一 required_property 連續第二次          --> ESCALATED（stall）
  conflict 總數達 3                          --> ESCALATED
  用戶仲裁完成                               --> REVISING（帶 resolution）
  無人可問（--auto/背景）                    --> ESCALATED 並停（PLANNING STOPPED 語義）
ESCALATED --Proceed anyway--> CONVERGED（帶 open issues 記錄）
ESCALATED --Adjust approach--> IDLE（帶新 context 重入 producing step）
```

補充規則（對齊 core + 用戶痛點）：

- **只有 BLOCKER 擋路的落實方式**：WARNING 計入 stall 計數（core 合同如此），但 revision 指令對 WARNING 是「address or explain」，INFO 不觸發 revision。控制器不因 WARNING 單獨存在而無限循環——stall 規則保證 count 不下降即 escalate。
- **Re-check 只看 diff**：第二輪起，checker payload 附上一輪 findings（帶 ID，見 §4）與本次 revision 的 git diff / plan diff，指令其逐條判定 addressed / still-open / new；new issue 必須說明為何上一輪未出現（防換尺子）。此為對 core 合同的增強，不改變其計數與停損語義。
- **Finding 去重**：以 §4 的穩定 ID 跨輪比對；同一 ID 重現計為 still-open，不計為 new；count 以去重後 open 數為準。
- **狀態持久化**：每輪寫入 `.planning/phases/<phase-dir>/DISPATCH-STATE.json`（iteration、prev_issue_count、conflict 計數與 property、open finding IDs、escalation 記錄），控制器重啟可續跑；conflict 記錄同時按 core 格式寫入 REVIEWS.md 的 writer-owned slot（sanitize 後一行一條），與 convergence 環互通。
- **確定性裁判優先**：plan 的 verify 命令、測試、lint、typecheck 由控制器直接執行並記錄結果，模型只審機器審不了的判斷；verify 失敗直接生成 BLOCKER finding（證據=命令輸出），不經模型轉述。

---

## 4) Finding schema

以 core schema 為底，僅加控制器需要的穩定 ID 與證據字段（向後兼容：core 消費端忽略未知字段；若上游不接受，ID 可由控制器側維護映射表，不寫入 artifact）。

```yaml
## Issues
- id: F-07-a3f9            # 控制器生成：phase + dimension + required_property 的穩定 hash 前綴
  plan: 07-02              # core 字段
  dimension: requirement-coverage
  severity: BLOCKER        # BLOCKER | WARNING | INFO（code review 僅 BLOCKER | WARNING）
  required_property: "REQ-04 由 task 07-02-03 覆蓋且 verify 命令可執行"   # BINDING
  description: "task 07-02-03 的 verify 為空，REQ-04 無驗證路徑"          # BINDING，證據
  evidence:                # 新增：可重現證據，缺失則自動降級
    file: .planning/phases/07-.../07-02-PLAN.md
    line: 142
    repro: "grep -n 'verify:' 07-02-PLAN.md → 該 task 無 verify 行"
  must_have: REQ-04        # 新增：對應的 requirement / success criterion 編號
  task: 07-02-03           # core 字段（可選）
  fix_hint: "為該 task 補 verify 命令"   # NON-BINDING，示例路徑
  status: open             # open | addressed | still-open | waived（仲裁後）
  first_seen_iteration: 1
```

規則：

- **無證據降級**：BLOCKER 缺 `evidence`（file/line 或 repro）→ 控制器自動降為 WARNING 並標記 `downgraded: no-evidence`。治「模型覺得不夠好」。
- **無 must_have 引用**：與 phase requirement / success criterion 無關的發現進 backlog 文件，不計入 issue_count、不擋路。
- **ID 穩定性**：同一 required_property 在同一 plan 上跨輪同 ID；property 文本被改寫導致 ID 變化時，控制器以 dimension+plan+must_have 做模糊匹配並記錄 alias。
- Frontmatter 計數由控制器**重算**並與模型自報比對，不一致以重算為準並記錄 drift——不信任自報計數。

---

## 5) Node 模塊結構與舊 bash 可靠性層移植清單

### 模塊結構（addon 倉庫新目錄 `dispatcher/`，舊 bash 不動）

```
dispatcher/
  package.json            # 無第三方依賴優先（Node 內建），與 core bin/lib 風格一致
  bin/
    gsd-dispatch.cjs      # CLI 入口：start / status / resume / arbitrate
  lib/
    controller.cjs        # 狀態機 + 停損規則（§3）
    contract.cjs          # core 合同解析：frontmatter、## Issues YAML、marker 偵測、schema 校验
    findings.cjs          # finding ID、去重、降級、計數重算
    transport.cjs         # 外部模型派工：spawn、payload 組裝（core workflow/agent 原文）、回收
    lifecycle.cjs         # timeout / idle watcher / retry / 日志 / exit code 語義
    isolation.cjs         # dispatch-isolation gate：capability 解析、sentinel 記錄、fail-closed
    state-store.cjs       # DISPATCH-STATE.json 持久化、conflict slot 寫入（sanitize）
    verify-runner.cjs     # 確定性裁判：執行 verify 命令/測試/lint，生成證據 finding
  test/                   # node:test，覆蓋狀態機轉移與停損規則
```

### 舊 bash 可靠性層移植清單（資產，逐項移植並保留語義）

| 舊資產（scripts/） | 移植到 | 保留的語義 |
|---|---|---|
| `gsd-dispatch-opencode.sh` 的 run_with_timeout + idle watcher | `lifecycle.cjs` | hard timeout exit 124、idle-kill exit 125 區分「卡住」與「跑滿」；watcher 不持有 pipe fd |
| 同上的 MODE 路由 / TARGET_DIR 偵測 / PHASE 校验 | `transport.cjs` + CLI | MODE 必須顯式指定、無默認；git 根目錄自動偵測；phase 格式嚴格校验 |
| `dispatch-with-retry.sh` | `lifecycle.cjs` | MAX_RETRIES=3、指數退避、RETRY 路由 |
| `gsd-dispatch-finalize.sh` | `controller.cjs` 收尾 | 產出文件驗證、git diff --stat、SUMMARY 路徑回報 |
| `gsd-permission-audit.sh` | `transport.cjs` 預檢 | opencode.json 白名單檢查與自動修復（Tier 3 審計） |
| `gsd-dispatch-debug.sh` | CLI `status`/診斷子命令 | 日誌查看、環境檢查、診斷輸出格式 |
| `gsd-dispatch-chain.sh` | `controller.cjs` | research→plan→check 串聯改由狀態機驅動，fail-fast + 產出驗證保留 |
| `gsd-dispatch-hermes.sh` | `transport.cjs` lane | Hermes 作為一條 transport lane，不再獨立腳本 |
| tests/ 10 個 shell 測試 | `dispatcher/test/` | 逐項改寫為 node:test，斷言語義不變；舊測試保留至新模塊驗收 |

不移植：`install.sh` 的 `~/.claude/gsd-addon/` + `~/.local/bin` 布局（Mac/Linux + Claude Code 假設）；新模塊以 Node 直接運行，Windows 路徑用 `path` 模塊處理，安裝形態見 §7。

---

## 6) Prompts 退役路徑

原則：**先有替代、後刪舊**；每份 prompt 的語義在 core 有對應物才退役，沒有對應物的先標記保留並說明。

| addon prompt | core 對應物 | 退役方式 |
|---|---|---|
| `prompts/check.md` | `agents/gsd-plan-checker.md` + revision-loop 合同 | payload 改送 core agent 定義原文 + `<verification_context>`；字段漂移（finding/affected_field/suggested_fix）隨之消失 |
| `prompts/revise.md` | revision-loop 的 `<revision_instructions>` 模板 + planner-revision | 控制器按 core 模板組裝，WARNING 改「address or explain」，不再「SHOULD 全修」 |
| `prompts/code-review.md` | `agents/gsd-code-reviewer.md` + `workflows/code-review.md` | severity 回到 BLOCKER/WARNING 兩級；產出 REVIEW.md 走 artifact+query |
| `prompts/code-fixer.md` | `agents/gsd-code-fixer.md` + `workflows/code-review-fix.md` | 以 REVIEW.md resolution state + git log 判完成，不自創 REVIEW-FIX 合同 |
| `prompts/plan.md` / `research.md` / `verify.md` / `pattern-map.md` / `execute.md` | 對應 core agent/workflow（planner / phase-researcher / verifier / pattern-mapper / executor） | 逐份比對後以 core 原文替代；execute 涉及 isolation gate，須先完成 §5 isolation.cjs |

步驟：(1) 新控制器以 core payload 跑通一個真實 phase 的 check→revise 環；(2) prompts/ 目錄加 DEPRECATED 標記與對應表，舊 bash 路徑仍可用；(3) 連續兩個 phase 驗收通過後刪除 prompts/ 與舊 dispatch 腳本，tests 同步退役；(4) README / PROJECT.md 更新邊界聲明（補充層、語義借 core）。

---

## 7) 分階段落地計劃與驗收標準

### Phase A：合同層（先行，零派工）
- 實現 `contract.cjs` + `findings.cjs`：解析 core frontmatter、`## Issues` YAML、marker；schema 校验、計數重算、無證據降級、ID 生成與去重。
- 驗收：以歷史 PLAN-CHECK / REVIEW 文件為 fixture，解析與計數正確；漂移字段（finding/affected_field/suggested_fix）被識別並報 drift；node:test 全綠，Windows 上可跑。

### Phase B：狀態機控制器（停損落地）
- 實現 `controller.cjs` + `state-store.cjs`：§3 全部狀態與轉移、stall/cap/conflict 三重停損、DISPATCH-STATE.json 持久化、conflict slot sanitize 寫入。
- 驗收：模擬 checker 產出序列（下降、持平、上升、conflict 重複、conflict 三次）轉移全對；重啟續跑不丟輪次；無人可問模式輸出 escalate 而非掛起。

### Phase C：運輸與生命週期（Windows 可跑）
- 實現 `transport.cjs` + `lifecycle.cjs` + `isolation.cjs`：OpenCode lane 先行，payload 用 core agent 原文；timeout/idle/retry 語義與舊 bash 一致；isolation fail-closed。
- 驗收：在用戶 Windows + Antigravity 環境真派工一個 phase 的 check，產出合規、計數正確、日志與 exit code 語義正確；舊 bash 測試的等價斷言在 node:test 中全綠。

### Phase D：真實循環驗收（治痛點）
- 用一個真實卡過的 phase 跑完整 check→revise→check 環（外部模型 checker + core 合同），再跑 code-review→fix 環。
- 驗收：循環在 ≤3 輪內 CONVERGED 或正確 ESCALATED（stall/cap/conflict 任一），全程無人工轉環；finding 跨輪去重正確；WARNING 不擋 execute；仲裁記錄可追溯。

### Phase E：退役與掛載
- 按 §6 退役 prompts 與舊腳本；決定掛載形態：addon 倉庫獨立模塊 / core skill 形態（`gsd-dispatch` skill + workflow）/ 提 PR 上游（外部便宜模型 lane + 停損控制器是 core 真缺口）。
- 驗收：README 邊界聲明更新；舊路徑刪除後 tests 全綠；用戶在 Antigravity 內一條命令可啟動 dispatch。

---

## 8) 待用戶拍板的決策點

1. **停損輪次**：core 版 max 3 + stall 提前 escalate（推薦，與上游合同一致，實際停得更早）／ 用戶先前版兩輪封頂（更嚴，但與 core 合同不一致，convergence 環互通需適配）。
2. **Finding ID 寫入 artifact 還是控制器側映射**：寫入（推薦，跨工具可追溯，core 消費端忽略未知字段）／ 僅控制器側（artifact 與 core 原生格式完全一致，但外部工具看不到 ID）。
3. **首條 transport lane**：OpenCode + DeepSeek（推薦，沿用軍師士兵成本結構）／ Hermes 先行 ／ 兩條同時（工期翻倍，不推薦）。
4. **掛載形態**：先 addon 倉庫獨立模塊跑通再談上游（推薦）／ 直接按 core skill 形態做 ／ fork core（不推薦，上游迭代快，rebase 成本高）。
5. **gsd-test（YAML DAG）去留**：本次不做、PROJECT.md 標記為未實現並修正「Production Ready」聲稱（推薦，先誠實再擴張）／ 本次一併補引擎（範圍失控，不推薦）。
6. **仲裁通道**：escalate 時由阿珍在 GUI 呈現分歧清單供拍板（推薦，符合既有工作方式）／ 純 CLI gate prompt ／ 兩者都做。

---

*證據文件（用戶 PC，gsd-core v1.26.0）：`references/revision-loop.md`、`references/agent-contracts.md`、`references/dispatch-isolation-gate.md`、`workflows/plan-review-convergence.md`、`config/agents/gsd-plan-checker.md`、`config/agents/gsd-code-reviewer.md`。addon 對照：`C:\Users\user\Documents\gsd-addon\prompts\check.md` 等、`scripts\gsd-dispatch-opencode.sh`、`.planning\PROJECT.md` / `STATE.md`。*
