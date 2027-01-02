# REVIEW v3：Documents\gsd-core\.planning（Antigravity 第二次修正版，2026-12-28 12:01 JST）

對照基準：REVIEW v2（N-B1、N-B2、N-W1..W7、N-I1..I3 + 順手改三處）、REVIEW v1 + src 深讀、DESIGN.md、gsd-core v1.26.0 core 合同。

文件變更：PROJECT.md / REQUIREMENTS.md / ROADMAP.md / STATE.md 於 2026-12-28 12:01 JST 更新；config.json 仍未改（11:17 版，無 `workflow.dispatch_loop` 預置）；codebase/ 未改。無新增文件。

先說結論：v2 的兩個 BLOCKER 主體都修了——stall 判準寫死且唯一化到 LOOP-03、gate 計數口徑定為 in-scope、Round 1 mandatory 範圍明示；寫入安全補了 post-round diff audit + revert + ESCALATED、isolation 語義與 core 對齊。但兩處都留了尾巴：一處是舊表述沒刪乾淨（PROJECT 的 identical-item、LANE-03 Verify 的 fail-closed），一處是執行機制有實質漏洞（`.planning/` 被 gitignore，git diff 審計根本看不見要保護的文件）。前者一行字可改，後者要在 Phase 2 plan 前把審計機制定義對。

---

## 一、逐條對照表（v2 條目 → 判定 → 證據）

| 條目 | 判定 | 證據與說明 |
|---|---|---|
| N-B1 gate/stall/closed-scope 語義打架 | **部分修（主體已修，殘留 2 處）** | LOOP-03 三句全落地：(1) stall = `in-scope (BLOCKER + WARNING) >= prev_count` → 立即 ESCALATED，與 core revision-loop 一致；(2) gate 只計 in-scope open findings，out-of-scope 進 backlog 記錄不擋路；(3) Round 1 mandatory 明示（zero_warning 開：BLOCKER+WARNING 且禁 explain；關：BLOCKER + address-or-explain WARNING），PROJECT Active 同步。殘留一：PROJECT Active「Bounded Fixer Autonomy」仍寫「user interrupted ONLY on … or 2-round identical-item stalls」——被 LOOP-03 取代的舊停損還活在 PROJECT，與 LOOP-06「LOOP-03 stall/cap/violation」互相矛盾，planner 讀 PROJECT 會以為有兩套。殘留二：CONVERGED 的 guard 條件始終未明文——LOOP-01 只列轉移箭頭，EVALUATING 何時走 CONVERGED（in-scope BLOCKER=0，且 zero_warning 時 WARNING=0）靠讀者推斷；stall 判準的 prev_count 初始值（Round 1 無 prev）與計數時點（downgrade 前還是後，見 N3-W2）也未寫。 |
| N-B2 寫入安全只有聲明無執行路徑 | **部分修（機制補了，但有實質漏洞，見 N3-B1）** | PROJECT Constraints 新增完整處置：unknown/resolver failure → fail-closed abort；`isolation=none` → sequential execution；post-round diff audit 違規 → revert to `git_before` + ESCALATED。LANE-03、LOOP-06 同步。與 core isolation 語義對齊。殘留一：LANE-03 的 Verify 行仍寫「isolation `none` fail-closed」——與正文正好相反，測試會按 Verify 寫，把順序 write-role 全擋掉。殘留二：審計機制本身有洞，見 N3-B1。 |
| N-W1 狀態機轉移表不完整 | **部分修** | LOOP-01 補了顯式轉移：EVALUATING 三分支、REVISING→CONFLICT\|CHECKING、CONFLICT→REVISING\|ESCALATED、FAILED bounded retry、iteration > max_rounds → ESCALATED、ESCALATED→CONVERGED (Proceed) \| IDLE (Adjust)。殘留：IDLE→CHECKING、CHECKING→EVALUATING / dispatch_failed→FAILED 兩條主幹轉移未列；FAILED retry 回到哪個狀態未寫；PROJECT 與 ROADMAP Phase 2 criterion 1 仍是線性箭頭把 CONFLICT 寫成順序階段。另 ESCALATED→CONVERGED (Proceed) 的語義風險見 N3-W3。 |
| N-W2 證據降級過頭 | **已修（小殘留）** | CONT-03 改一級降級：BLOCKER→WARNING（缺 evidence）、WARNING→INFO（ungrounded nitpick），tagged `downgraded`。殘留：plan finding（evidence 是 plan 文件行）與 code finding（file:line citation）的驗證方式仍未區分；降級與 gate/stall 計數的互動未定義（見 N3-W2）。 |
| N-W3 配置鍵時序不一致 | **未修** | config.json 仍無 `workflow.dispatch_loop` 預置；STATE Pending 仍把註冊排 Phase 3 WIRE-01，LOOP-03（Phase 2）依賴 `zero_warning`、LOOP-01 依賴 `max_rounds`、LOOP-06 依賴 file cap、LOOP-05 依賴 verify 命令配置——四個配置鍵 Phase 2 就要用，schema 登記與預設值清單全推到 Phase 3。Phase 2 測試注入假配置可繞，但文檔未明示，且 verify 命令的配置形狀（鍵名、格式）至今無定義（見 N3-W4）。 |
| N-W4 LANE 假設未驗證 | **部分修** | LANE-01 加「verified via spike for read-only agent variant such as `--agent plan`」。殘留：spike 失敗時的 fallback（無唯讀變體怎麼辦——prompt 約束 + diff 審計兜底？）未寫；async seam 對 runLane 的影響、retry max 2 與舊 addon MAX_RETRIES=3 差異理由仍未說明；FAILED 狀態 retry 與 LANE-02 retry 雙層重試的總上限未定義（見 N3-W5）。 |
| N-W5 Finding 身份鍵脆弱 | **已修（小殘留）** | CONT-03 加 alias matching（dimension + evidence file / must_have fallback on title rewording）。殘留：plan finding 的身份鍵在 core schema 是 required_property 不是 must_have，alias 鍵對 plan 側到底用哪個字段未寫清；alias 誤匹配（兩個不同 finding 被併成一個）無防護說明。Phase 1 plan 可定。 |
| N-W6 verify-runner 命令執行安全 | **已修（小殘留）** | LOOP-05 補 trust boundary：命令只來自用戶自己的 `.planning/config.json`、cwd=repoRoot、bounded timeout、truncated stderr。殘留：命令配置的 schema 未定義（見 N3-W4）；命令以字串執行必然經 shell，與 PROJECT「zero POSIX shell dependencies」約束的關係未說明（Windows 上 `npm run build` 經 cmd/PowerShell 的引號處理）；stdout 未截斷；verify finding 是否計入 stall/gate 計數、recurrence 如何算未定義（見 N3-W1）。 |
| N-W7 文件間小不一致 | **部分修** | branching 已解釋一致：PROJECT「manual feature branch `my-feature`; config.json uses branching_strategy none so GSD does not auto-create nested phase branches」，STATE Decisions 同步，3-Phase 與 closed-scope 已進 STATE。殘留：PROJECT Validated 的 reviewer instance routing 與 dispatch-loop 的關係仍未提；STATE frontmatter `last_updated: 2026-12-28T02:52:00Z`（11:52 JST）早於本輪文件修改時間 12:01，時間戳未同步（小事，但 STATE 是給下一個 session 讀的，過期時間戳誤導新鮮度判斷）。 |
| N-I1 Traceability | **維持** | 14/14 映射正確，無懸空引用。 |
| N-I2 DISPATCH-STATE.json schema | **未修（可接受）** | LOOP-02 指定 code-review conflict slot 可寫 DISPATCH-STATE.json，但 schema（version、iteration、prev_count、conflict 計數、open ids、backlog 位置）仍未定義。Phase 2 plan 補；但 backlog 記錄落哪（LOOP-03 只說 logged）應一併定。 |
| N-I3 ESCALATED payload 結構 | **未修（可接受）** | Pending 表仍是「structured payload for host UI」，schema 未定義。Phase 2 定義即可。 |

### 順手改三處

| 項目 | 判定 | 證據 |
|---|---|---|
| Key Decisions Locked 註明拍板出處 | **已修** | 六條 Locked 的 Rationale 全加「(2026-12-28 user-approved)」。註：審核只能確認文檔已註明出處，是否確為用戶拍板以用戶為準。 |
| 刪 WIRE-02「or --local test project」後門 | **已修** | WIRE-02 改「`--local` install is smoke-only, not final acceptance」，ROADMAP Phase 3 criterion 4 同步，且要求 traceable arbitration records。殘留：E2E run log 格式/判定標準仍未定義（v2 W2 殘留）。 |
| config branching_strategy 與 PROJECT 對齊 | **已修** | 見 N-W7——以解釋方式對齊，config 本身未改但語義一致。 |

### v1 殘留追蹤

- B3 prefix 層映射：**已修**。CONT-01 明文 `BLOCKER ↔ CR/BL → critical`、`WARNING ↔ WR`、`INFO ↔ IN`。殘留：cross-format deduplication 只說「define」未給規則（同一 finding 以 plan 形式與 ledger 形式並存時以哪份為準、計數如何去重），Phase 1 plan 必須寫死，否則 CONT-01 的 Verify fixture 無判定標準。
- B4 conflict slot 與轉移：**已修**。LOOP-02 指定 REVIEWS.md（plan）/ DISPATCH-STATE.json 或 REVIEW.md slot（code review），open conflict 阻擋 CONVERGED、resolution 回 REVISING 全寫了。
- B5 max_rounds 引用：**已修**。LOOP-01 明文 `iteration > max_rounds → ESCALATED`。
- W2 Verify 覆蓋：**部分修**。WIRE-01 註冊清單補齊（MAYBE_ASYNC_HOST_COMMANDS、WORKSTREAM_DEPENDENT/INDEPENDENT、CLI-SURFACE-MANIFEST regen、SKIP_ROOT_RESOLUTION），但 Verify 仍只有 build + lint:ci:checks，註冊 parity 是否被該 lint 覆蓋仍未證實。
- W3 regression 定義：**已修**。LOOP-04 分 plan/code 兩側定義，must_have 落到 ROADMAP requirement ID，plan diff 與 git diff 分開表述。
- W6 註冊成本：**已修**（清單完整，Verify 覆蓋殘留見上）。

---

## 二、新問題

### BLOCKER

**N3-B1. Diff 審計看不見要保護的文件，且 revert 會誤傷用戶工作區。**
- 證據：PROJECT Context 明文「`.planning/` is gitignored in `gsd-core`」；同時 Constraints 的保護對象正是 `.planning/PROJECT.md`、`ROADMAP.md`、`STATE.md`，執行手段是 post-round git diff audit + revert to `git_before`。gitignored 文件不進 git diff——worker 改了 STATE.md，審計看不見，revert 也還原不了。保護機制對它要保護的對象無效。
- 另一個洞：`git_before` revert 的前提未定義。派工前工作區若有用戶未 commit 的改動，revert to git_before 會把用戶改動一起抹掉；worker 新建的 untracked 文件 git checkout 不會清。文檔未要求 clean-tree 前置、stash、或 untracked 清理。
- 為什麼是 BLOCKER：這是 N-B2 修復的核心機制，機制本身不成立，Phase 2 LOOP-06 / Phase 3 LANE-03 按此實現等於沒有保護，還可能毀用戶未提交工作。
- 解決方案：保護文件改用文件級快照審計——派工前控制器記錄 PROJECT/ROADMAP/STATE 的 hash（或副本），輪後比對，變了就從副本還原 + ESCALATED，不依賴 git。代碼 diff-cap 審計繼續用 git，但加前置條件：派工前工作區必須 clean（或控制器先 stash 並在結束後 pop，含 untracked 處理寫明），否則拒絕 write-role 派工並提示用戶。兩條都寫進 LOOP-06/LANE-03 與 PROJECT Constraints。

### WARNING

**N3-W1. verify-runner finding 與計數體系未接合。** LOOP-05 的 BLOCKER finding 是否 in-scope、計入 stall 的 prev_count、recurrence 如何累計，全未定義。若計入，build 持續失敗會讓 count 不下降正確 escalate；若不計入，zero_warning gate 可能在測試紅著時 CONVERGED。另 verify 只在 Round 2+ 前跑，Round 1 無 baseline，regression 判定缺參照。解法：明定 verify finding 為 in-scope、計入 gate 與 stall、身份鍵用命令名+失敗簽名；Round 1 也跑一次作 baseline（或明示接受無 baseline）。

**N3-W2. 降級可被用來繞過 zero_warning gate。** CONT-03 一級降級 + LOOP-03 in-scope 計數：WARNING 缺 citation 降 INFO 後不計入 gate，checker 只要不給 citation，zero_warning 就形同虛設；stall 計數同理可被降級灌水下降。解法：計數口徑明定用降級前 severity，或 downgraded finding 在 zero_warning 模式下仍計入 gate（只影響展示等級不影響 gate）；至少在 LOOP-03 寫明二選一。

**N3-W3. ESCALATED → CONVERGED (Proceed) 語義污染。** LOOP-01 新增此轉移：用戶 Proceed anyway 後狀態記 CONVERGED，但 open findings 仍在 ledger 裡未關閉，後續統計與 recurrence 會把「帶病通過」當收斂。core 的 Proceed anyway 是放行進下一步，不是宣告 findings 已解決。解法：Proceed 出口改記 `ESCALATED (proceeded)` 或新增終態標記，ledger 中 findings 保持 open 並註記 arbitration 決策；不要復用 CONVERGED。

**N3-W4. 配置 schema 整體缺位。** `zero_warning`、`max_rounds`、file cap、verify 命令四組鍵散在 LOOP-01/03/05/06，鍵名只定了前兩個，型別、預設值、verify 命令形狀（字串？陣列？每命令 timeout？）全無；config.json 無預置，註冊推到 Phase 3。解法：Phase 2 plan 前在 REQUIREMENTS 補一張 config 表（鍵、型別、預設、Phase），config-schema 登記可仍在 Phase 3，但形狀先凍結，Phase 2 測試按凍結形狀注入。

**N3-W5. 雙層 retry 總上限未定義。** LANE-02 bounded retry max 2（lane 層）+ LOOP-01 FAILED bounded retry（狀態機層）疊加，單輪最壞派工次數 = 兩層乘積，文檔未給總 cap 與退避。便宜模型派工的成本/時間上限正是 stop-loss 的一部分。解法：明定總派工預算（如每輪 lane retry 與 loop retry 合計上限）或二選一保留一層。

**N3-W6. 舊表述殘留兩處（一行字級，但會誤導實現）。** PROJECT 的「2-round identical-item stalls」（見 N-B1 殘留）與 LANE-03 Verify 的「isolation `none` fail-closed」（見 N-B2 殘留）。兩處都與正文新語義相反，planner 與測試作者各讀一份就會打架。解法：直接刪改，Phase 1 plan 前順手做。

### INFO

**N3-I1.** ROADMAP Phase 2 criterion 1 與 PROJECT Active 的狀態機箭頭仍是線性寫法，與 LOOP-01 轉移表不一致，建議改為引用 LOOP-01。
**N3-I2.** STATE `last_updated` 未同步本輪修改時間。
**N3-I3.** backlog（closed-scope 過濾項）落盤位置未定義，建議進 DISPATCH-STATE.json 並在 schema 定義時一併寫（併入 N-I2）。

---

## 三、總評與開工條件

**Phase 1 可以進 plan-phase（也可直接 discuss）；Phase 2 開工前必須先修 N3-B1，並順手清 N3-W6 兩處殘留表述、凍結 N3-W4 配置形狀。**

理由：N-B1 的語義地基這次真寫死了（stall 唯一判準、in-scope 計數、Round 1 範圍），剩的是刪舊句與補 CONVERGED guard，屬 plan 階段可定細節。N-B2 的方向對了（事後審計 + revert + escalate、isolation 對齊 core），但審計機制對 gitignored 的保護文件無效、revert 前提未定義——這是 Phase 2 LOOP-06 的實現地基，拖到實現時才發現，plan-check 會在「審計到底怎麼做」上再轉一圈。改法已給（hash 快照 + clean-tree 前置），文檔層半小時可寫死。

另提醒一個非文檔前置：STATE Blockers 的 npm ECONNRESET / node_modules 不完整仍在——Phase 1 plan 不受影響，execute 跑 node:test 前必須先恢復 `npm install` + `npm run build:lib`。

計數：新 BLOCKER 1、WARNING 6、INFO 3；v2 條目已修 4（N-W2、N-W5、N-W6 + 順手改三處）、部分修 5（N-B1、N-B2、N-W1、N-W4、N-W7）、未修 3（N-W3、N-I2、N-I3，均不擋 Phase 1）。
