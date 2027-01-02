# REVIEW v2：Documents\gsd-core\.planning（用戶修正版，2026-12-28 11:50 JST）

對照基準：REVIEW v1（B1–B5、W1–W7、I1–I3 + src 深讀補充）、DESIGN.md、gsd-core v1.26.0 core 合同。

文件變更：PROJECT.md / REQUIREMENTS.md / ROADMAP.md / STATE.md 於 2026-12-28 11:50 JST 更新；config.json 未改（仍 11:17 版）；codebase/ 未改。無新增文件。

先說結論：這一版吸收了絕大部分審核意見——合同層獨立成 Phase 1、zero_warning 改 opt-in、CRITICAL/HIGH 刪除、CONFLICT 協議補齊、成功標準改 ≤3 輪或正確 ESCALATED、每條 requirement 加 Verify、src 深讀發現（stubbed 映射、ledger id + recurrence、三套詞彙、唯讀變體、註冊清單）基本全進了文檔。骨架已成立。剩下的問題集中在 gate/stall 語義沒有寫死、以及少數文件間不一致。

---

## 一、逐條對照表（v1 條目 → 判定 → 證據）

| 條目 | 判定 | 證據與說明 |
|---|---|---|
| B1 待拍板決策擅自鎖定 | **部分修** | PROJECT 新增「Pending / Configurable Decisions」：max_rounds（3 vs 2，默認 3）、仲裁呈現通道（CLI vs GUI，默認 CLI + 結構化 ESCALATED payload）。但 Key Decisions 仍有六條 🔒 Locked，含與設計稿推薦相反的「Build inside gsd-core instead of gsd-addon」與「Opt-in zero_warning gate」。若這是用戶本人修正時拍的板，應在表中註明拍板日期/出處，把「Locked」從 Antigravity 自封改為用戶決策記錄；文檔本身看不出批准來源。設計稿決策 2（finding ID）已按 src 深讀修正為複用 ledger id，決策 3（OpenCode 先行）、5（gsd-test 不做）與推薦一致，決策 1、6 進了 Pending。 |
| B2 零容忍 WARNING=0 衝突 core | **已修（有殘留，見 N-B1）** | LOOP-03：「opt-in `workflow.dispatch_loop.zero_warning`…default `gsd-core` `BLOCKER == 0` semantics preserved when disabled」；PROJECT Constraints「leaving default WARNING semantics unchanged」。正是 v1 建議的解法。殘留：PROJECT Active 仍寫「Round 1 mandatory fixes」，與默認模式下 WARNING 可 explain 的語義含糊（mandatory 修的是 BLOCKER 還是全部？）；zero_warning 與 closed-scope 的計數口徑未定義（見 N-B1）。 |
| B3 CRITICAL/HIGH 漂移分級 | **已修（有殘留）** | 全文刪除 CRITICAL/HIGH，CONT-01 明文「dropping custom CRITICAL/HIGH terms」，映射 `BLOCKER/WARNING/INFO ↔ critical/warning/info` + 計數聚合。殘留：src ledger 的 CR 與 BL 兩個 prefix 都映射 critical，CONT-01 未提 prefix 層，canonical model 無法區分 code-review 的 blocker 與 critical——映射表需在 Phase 1 plan 裡寫到 prefix 級；同一 finding 同時以 plan 形式與 ledger 形式存在時計數去重未定義。 |
| B4 REVISION_CONFLICT 缺失 | **已修（小殘留）** | 狀態機補 CONFLICT；LOOP-02 完整寫入：不 increment iteration、不更新 prev_issue_count、2-repeat/3-total cap、sanitized writer-owned slot、--auto 直接 ESCALATED。殘留：slot 寫哪個文件未指明（plan 側 REVIEWS.md？code-review 側？）；仲裁完成後帶 resolution 回 REVISING、open conflict line 阻擋 CONVERGED 兩條轉移未寫。Phase 2 plan 可補，不擋 Phase 1。 |
| B5 「1–2 輪收斂」不可驗證 | **已修** | Core Value / ROADMAP / STATE 統一改「≤3 rounds (CONVERGED) or escalate deterministically (ESCALATED on stall, cap, or conflict)」。max_rounds 默認 3 且可配置（Pending 表）。殘留：LOOP 需求正文未引用 max_rounds 配置鍵，cap 轉移只在 Core Value 層面，LOOP-01/03 未寫「iteration > max_rounds → ESCALATED」。 |
| W1 合同層被吞 | **已修** | 2 phase 改 3 phase，Phase 1 = Contract Layer & History Reuse（CONT-01..03），verify-runner 移到 Phase 2 LOOP-05。順序與設計稿 Phase A→B→C 對齊。 |
| W2 REQUIREMENTS 不可測試 | **已修（小殘留）** | 14 條 requirement 全帶 `Verify:` 行（node --test 對應測試文件 + fixture 描述）。殘留：WIRE-01 的 Verify 只有 `npm run build && npm run lint:ci:checks`，註冊 parity（manifest、DECLARED_VERBS）是否被 lint:ci:checks 覆蓋未證實；WIRE-02「recorded E2E run log」無格式/判定標準。 |
| W3 regression 例外無定義 | **部分修** | LOOP-04 定義 regression =「evidence file is in the fixer diff or shares a Round 1 must_have」。但 `must_have` 字段不在 core finding schema 裡，CONT 層也未定義 must_have 從哪來、怎麼抽取；plan-check 側 revise 的 diff 是 plan 文件 diff 而非 git diff，「fixer diff」表述只覆蓋 code-review 側。判定輸入未閉合。 |
| W4 code-fixer 授權過寬 | **已修（執行機制殘留）** | LOOP-06 收窄為 evidence files + direct internal call-sites、≤5 files cap、no unrequested public API signature changes，超限 ESCALATED。殘留：超限是事後 diff 檢查還是事前攔截未寫——事後發現時改動已落盤，需定義回滾/worktree 隔離或「超限 diff 不接受」的處置。 |
| W5 STATE 自相矛盾 | **部分修** | Blockers/Concerns 已如實寫 npm ECONNRESET + node_modules 不完整 + bin/lib 未建，Pending Todos 與之對齊。但 config.json 未改：`branching_strategy: "none"` 與 PROJECT「currently on branch `my-feature`」仍矛盾；config 仍無 `workflow.dispatch_loop` 預置（I2 未修，STATE 把註冊推到 Phase 3，但 LOOP-03 Phase 2 就要用該配置鍵，時序不一致，見 N-W3）。 |
| W6 註冊成本低估 | **部分修** | WIRE-01 列出 routeDispatchLoop + HOST_COMMAND_ROUTERS、DECLARED_VERBS + manifest、TOP_LEVEL_USAGE、config-schema.manifest.json + planning-config.md 同步。缺 src 深讀清單裡的：MAYBE_ASYNC_HOST_COMMANDS（async handler 必須登記）、WORKSTREAM_DEPENDENT/INDEPENDENT 清單、CLI-SURFACE-MANIFEST.json 重生、SKIP_ROOT_RESOLUTION 視需要。 |
| W7 缺真實 phase 驗收 | **部分修** | WIRE-02 / ROADMAP Phase 3 criterion 4 加了 real stalled phase E2E，但保留「(or `--local` test project)」後門——玩具項目仍可冒充驗收，正是 v1 指出的問題。且未要求仲裁記錄可追溯。刪掉 or 後門、或明定 --local 只算 smoke 不算驗收，才算修好。 |
| I1 finding ID 決策標記 | **已修** | 改為複用 review-history ledger id + recurrence（Key Decisions Locked + CONT-03），與 src 深讀修正一致。alias/title 改寫導致 id 漂移的處理仍未寫（見 N-W5）。 |
| I2 config 缺 dispatch_loop 預置 | **未修** | config.json 未改。STATE Pending 把註冊排 Phase 3。影響見 N-W3。 |
| I3 codebase 文檔作合同層輸入 | **未明示** | Phase 1 未引用 codebase/ARCHITECTURE、CONVENTIONS。低優先，plan 階段引用即可。 |

### src 深讀發現吸收情況

| 發現 | 吸收 |
|---|---|
| 停損控制器是真缺口 | ✓ 立項為 Phase 2 狀態機 |
| lane 已有 11 條、LANE-01 以接線為主 | ✓ LANE-01 明文 reuse resolveLanePlan/applyPromptOverride/runLane（未提 11 lane roster，但工作量定位正確） |
| stubbed → dispatch_failed 映射 | ✓ CONT-02 + PROJECT Strict Failure Semantics |
| opencode 唯讀變體 | ✓ LANE-01 read-only vs write roles（`--agent plan` 仍是假設，見 N-W4） |
| 三套 severity 詞彙收斂 | ✓ CONT-01（prefix 層殘留見 B3） |
| LOOP-05 複用 ledger id + recurrence | ✓ CONT-03（需求編號已重排，舊 LOOP-05 消失） |
| 註冊清單 | △ WIRE-01 大半，缺 MAYBE_ASYNC 等（見 W6） |
| async watchdog 需動 RunnerDeps.spawn seam | ✓ LANE-02 明文 via seam；但現 seam 是同步 spawnSync 形狀，async 化對 runner 本體的影響未評估（見 N-W4） |
| external-job 湊數 | ✓ Validated 已移除 external-job |

---

## 二、新問題

### BLOCKER

**N-B1. Gate / stall / closed-scope 三套語義未寫死且互相打架。**
- 證據：LOOP-03 只定義 zero_warning 開關與 explain 禁用，Verify 行提到「decreasing, flat/stall, increasing」序列，但需求正文沒有 stall 判準（core 合同是 issue_count >= prev 立即 escalate）；LOOP-06 另有「2-round identical-item stalls」才打擾用戶，與 core 的 count 不下降即 escalate 是兩套停損，誰先觸發、identical-item 如何判定（recurrence？）未定義。LOOP-04 closed-scope 過濾 Round 2+ 新 finding，但 zero_warning 要求 WARNING=0——被過濾進 backlog 的新 WARNING 算不算 open、gate 計數口徑是全量還是 in-scope，未定義，實現時必然二選一猜。PROJECT「Round 1 mandatory fixes」與默認 WARNING explain 語義的關係也含糊。
- 為什麼是問題：這是控制器的核心判定邏輯，文檔層不寫死，plan-checker 無尺可量，實現者（便宜模型）會自行發明——正是舊 addon 閘門靠自覺的翻版。
- 解決方案：LOOP-03 補三句：(1) stall = 本輪 BLOCKER+WARNING 計數 >= 上一輪 → ESCALATED（core 語義），identical-item 規則刪除或降為 stall 的子情形說明；(2) gate 計數口徑 = in-scope open findings，被 closed-scope 過濾者進 backlog 不計入 gate 但記錄；(3) Round 1 mandatory fixes 明示範圍（zero_warning 開：BLOCKER+WARNING；關：BLOCKER，WARNING address-or-explain）。

**N-B2. 寫入角色的安全機制只有聲明、沒有執行路徑。**
- 證據：PROJECT「workers MUST NOT modify PROJECT/ROADMAP/STATE」+ LOOP-01「state writes owned exclusively by controller」是聲明；執行手段只有 LANE-03 的 git_before 記錄與 dispatch-isolation gate。git_before 只能事後發現改動，不能阻止；isolation `none` 在 core 語義裡是合法的順序派工降級（fail-closed 指未知→none，不是 none→禁止派工），LANE-03 Verify 寫「isolation `none` fail-closed」若實現為 none 即拒跑，會把順序 write-role 派工全擋掉，與 core 合同衝突；若實現為放行，STATE 保護就只剩事後 diff 檢查，而處置（回滾？escalate？接受？）未定義。W4 的 diff-cap 超限處置同理。
- 解決方案：明定 write-role 在 isolation=none 時的處置：允許順序派工，但每輪結束控制器做 diff 審計——觸及保護文件或超 cap → 該輪產出作廢（git checkout 回 git_before）+ ESCALATED；或強制 write-role 走 worktree。isolation 未知/resolver 失敗才 fail-closed 拒跑，與 core 語義對齊。

### WARNING

**N-W1. 狀態機轉移表不完整。** LOOP-01 的線性箭頭把 CONFLICT 寫成 REVISING 之後的順序階段，實際是分支；FAILED 的 retry 轉移、ESCALATED 的 Proceed anyway / Adjust approach 出口、EVALUATING 的判定分支（converged/stall/cap/revise）都沒寫。Phase 2 plan 前補轉移表（DESIGN.md §3 有現成版）。

**N-W2. CONT-03 證據降級過頭。** 「ungrounded nitpicks cannot hold BLOCKER/WARNING severity」意味無 citation 直接降到 INFO 以下，設計稿是 BLOCKER→WARNING。citation 寫錯行號的真 blocker 會被靜默放行。改為降一級 + 標記 downgraded，並區分 plan finding（evidence 是 plan 文件行）與 code finding（file:line citation）的驗證方式。

**N-W3. 配置鍵時序不一致。** LOOP-03（Phase 2）依賴 `workflow.dispatch_loop.zero_warning`，註冊（WIRE-01）在 Phase 3，config.json 也無預置。Phase 2 測試只能靠注入假配置，Phase 3 才接真配置——可接受但應明示，或把 config-schema 登記提前到 Phase 2。

**N-W4. LANE 假設未驗證。** `--agent plan` 是否真唯讀、RunnerDeps.spawn 同步 seam 改 async 對 runLane 的影響、retry max 2（LANE-02）與舊 addon MAX_RETRIES=3 的差異理由，均未說明。Phase 3 discuss 時先做 spike 驗證唯讀變體，否則 checker 硬唯讀是空話。

**N-W5. Finding 身份鍵脆弱性未處理。** recurrence 建在 ledger id 上，title 改寫重報會生成新 id、recurrence 歸零，stall 判準可被換標題繞過。CONT-03 補 alias 匹配規則（dimension+must_have/evidence file 模糊匹配）或明示接受此限制。

**N-W6. verify-runner 命令執行安全未定義。** LOOP-05 執行 configured build/typecheck/lint/test 命令，命令來源（誰的配置）、cwd、timeout、輸出上限、Windows shell 處理全未寫。外部項目配置裡的命令被控制器直接執行是信任邊界問題，至少寫明命令只來自用戶自己的 .planning 配置 + timeout + 輸出截斷。

**N-W7. 文件間小不一致。** config branching_strategy none vs PROJECT branch my-feature（W5 殘留）；PROJECT Validated 列「Reviewer instance routing — existing」但 Active/需求未提與 dispatch-loop 的關係；STATE Decisions 未同步 PROJECT 新增的 3-Phase 與 closed-scope 兩條 Locked。

### INFO

**N-I1.** REQUIREMENTS Traceability 14/14 映射正確，編號重排後無懸空引用。
**N-I2.** DISPATCH-STATE.json schema 未定義（version、iteration、prev count、conflict 計數、open ids），Phase 2 plan 補；併發多 loop 的鎖定未提，v1 單 loop 可接受但應明示。
**N-I3.** 仲裁 ESCALATED payload 結構未定義，Pending 表說「structured payload for host UI」，Phase 2 定義 schema 即可。

---

## 三、總評與開工條件

**可以進 Phase 1 的 plan-phase；Phase 2 開工前必須先修 N-B1、N-B2。**

理由：Phase 1 合同層的輸入輸出已定義清楚（CONT-01..03 + fixture Verify），殘留問題（prefix 映射、降級幅度）是 plan 階段能定的細節。N-B1/N-B2 屬 Phase 2 狀態機與 Phase 3 lane 的語義地基，不擋 Phase 1，但若拖到 Phase 2 實現時才定，plan-check 循環會在「stall 到底怎麼判」上重演不收斂——先在文檔層寫死。

開工前建議順手改的三處小事（不擋 plan）：Key Decisions Locked 註明用戶拍板出處（B1）、刪 WIRE-02 的「or --local test project」後門（W7）、config branching_strategy 與 PROJECT 對齊（W5/N-W7）。

計數：新 BLOCKER 2、WARNING 7、INFO 3；v1 條目已修 7、部分修 6、未修 2（I2、I3，均低優先）。
