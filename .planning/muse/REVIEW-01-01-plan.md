# REVIEW：01-01-PLAN.md（Phase 1 Contract Layer，2026-12-28）

對照基準：REQUIREMENTS CONT-01..03、01-CONTEXT D-01..D-06、REVIEW v1–v3（含 src 深讀）、DESIGN.md；src 抽查 `review-history.cts`（915 行）、`review-lane-runner.cts`（1721 行）實際形狀。

先說時序事實：這份 plan **已經執行完了**——`src/dispatch-contract.cts` 已存在（17,345 bytes），同目錄 `01-REVIEW.md`（12:49 JST）顯示 Round 2 re-review clean、6/6 tests pass。所以本報告的結論不是「能不能進 execute」，而是 plan 的設計錯誤哪些已經被實現繼承、Phase 2 建在上面之前要先修哪幾處。plan 本身骨架對：requirements 對齊 CONT-01..03、wave 1 無依賴合理、沒把 Phase 2 狀態機/N3-B1 寫入安全塞進來、引用函數（computeOpenFindings/computeIdSeed/checkReviewIds/extractCitations/stampUngroundedReview/LaneRunResult/RunnerDeps/tests/helpers.cjs）抽查全部真實存在。問題在合同形狀沒定義就開工。

---

## BLOCKER

### B1. Finding 記錄型別從未定義，且與 review-history 的實際形狀對不上
- 證據：plan 通篇用 `findings`、`rawFindings`、`ledgerFindings`、`previousFindings/currentFindings`，但沒有一處定義 finding 記錄的字段。Task 2 alias key 要用 `(evidenceFile + dimension)` / `(plan + dimension + required_property)`；而 src `OpenFinding` 只有 `{id, severity, title, text, source, reason?}`——沒有 dimension、evidenceFile、plan、required_property 任何一個。plan-check issue 有 plan/dimension/required_property 但沒有 id；ledger finding 有 id 但沒有 dimension。兩種輸入形狀完全不同，plan 卻用同一套函數簽名糊過去。
- 更深一層：`computeOpenFindings` 的語義是「open 且**不在當前 REVIEW.md 裡**」的 carried findings，預設 scope `critical_warning` 還排除 info 與 necessity 類。plan 的 `loadOpenFindingsWithHistory` 說「load open findings … enriches with canonical severity + recurrence」，沒寫 scope、沒寫要不要合併當前輪 findings。Phase 2 若拿它算 gate/stall 計數，當前輪的 finding 全被排除、info 永遠不計——計數系統性錯誤，且是靜默的。
- recurrence 也無落盤定義：`trackFindingRecurrence(previous, current)` 是無狀態函數，previous 的 recurrence 從哪讀、算完存哪（DISPATCH-STATE.json 是 Phase 2），plan 沒說。沒有持久化契約，recurrence 每輪從 1 重算，stall 判準需要的「開了幾輪」仍然不存在。
- 解決方案：plan 補一節型別定義：`CanonicalFinding {id?, source: 'plan'|'code', severity, preDowngradeSeverity?, dimension?, evidenceFile?, plan?, required_property?, title, disposition?, recurrence, downgraded?, driftFields?}`，並寫明兩種輸入各自的轉換規則（ledger 側 dimension/evidenceFile 從 text 抽取或明示缺失時 alias 不可用）；`loadOpenFindingsWithHistory` 明定 scope 與「carried + current 合併」語義；recurrence 持久化字段寫進 Phase 2 DISPATCH-STATE schema 的前置約定。已實現的代碼按此核對，缺的補上再進 Phase 2。

### B2. Lane 失敗映射的輸入不足以判定子原因
- 證據：must_haves 要求「ok:false, stubbed:true, ETIMEDOUT, non-zero exit, or empty output maps deterministically … with a structured sub-reason」。但 src `LaneRunResult` 只有 `{slug, ok, reason?: LaneUnavailableReason, detail?, stubbed, model, reviewPath?, errPath?}`——沒有 exit status、沒有 errorCode、沒有 output。ETIMEDOUT/non-zero/empty 的原始信號在 `SpawnOutcome {status, stdout, stderr, errorCode}` 和 stub 文件的診斷行裡，`runLane` 返回時已經丟棄。plan 的簽名 `mapLaneOutcomeToDispatchStatus(result, execOutcome?)` 用一個未定義型別的可選參數把問題藏起來：execOutcome 誰提供？Phase 3 LANE-01/02 的 async spawn 還沒建，現在沒有任何呼叫方能提供它。
- 後果：只拿 LaneRunResult 時，stubbed:true 無法區分 timeout / non-zero / clean-exit-empty 三種子原因，實現只能猜 detail 字符串或全歸一類——must_haves 的「deterministically … exact sub-reasons」在現有輸入下不可達成。01-REVIEW 顯示實現最後是靠 execOutcome 帶 idleTimedOut/status 判定，證明缺口真實存在，只是被推給了未來的呼叫方。
- 另：`idle_timeout` 子原因在 Phase 1 是死代碼——idle watchdog 是 Phase 3 LANE-02，runner 現在同步 spawnSync 根本沒有 idle 信號。提前定義枚舉可以，但 plan 應明示這是前瞻定義、Phase 1 無生產者，否則測試在驗一個不存在的信號。
- 解決方案：二選一寫死：(a) Phase 1 只映射 LaneRunResult 能判定的（ok:false→unavailable 保留 LaneUnavailableReason 原值、stubbed→empty_output 類），子原因細分推遲到 LANE-02 改 runner 返回形狀時；(b) 現在就定義 `ExecOutcome` 型別並在 plan 裡寫明 Phase 3 必須由 lane 層提供、Phase 1 測試用 fixture 注入。推薦 (b) 但必須把型別和生產者義務寫進 plan/REQUIREMENTS，不能留可選參數。

### B3. 證據驗證用錯工具，且路徑安全未定義
- 證據：Task 2「uses `extractCitations` and `stampUngroundedReview` … to detect ungrounded reviews and check cited file/line bounds」。但 `stampUngroundedReview(review: string)` 是整篇 review 粒度：有任何一處 file:line 就不 stamp。用它判單條 finding，等于 finding 文本裡隨便帶一個引用就過關；它也不驗引用是否 resolve。真正做 resolve 的是 `noteUnresolvedCitations`（CONTEXT D-05 提了，plan Task 2 卻沒用），且它有重要語義：超限/不可讀文件是 `unchecked`、不算 unresolved。plan 的「bounded file read」沒定義 bound、沒定義 unchecked 怎麼處置、沒定義 cited path 的穿越防護（src 用 `tryWithinRoot` + symlink 解析，模型給的路徑是不可信輸入）。
- 後果：按 plan 字面實現，要麼自寫一套路徑讀取（重造 noteUnresolvedCitations 且大概率漏掉穿越/上限/unchecked 三件事），要麼把 unchecked 誤判為 invalid 造成假降級。01-REVIEW 顯示實現確實自寫了 verifyPlanFindingEvidence 並在 Round 2 修 exact stem/boundary——自寫解析的風險已兌現過一次。
- plan 側同理偏弱：「checks that cited plan and task IDs exist in *-PLAN.md」——PLAN.md 的 task 沒有 ID 字段，只有 `<name>Task N: …</name>`，所謂 task ID 只能字符串匹配；required_property 本身是否真實存在於 plan 內容完全不驗，編造的 property 配真實 task 名就能過。
- 解決方案：code 側直接複用 `noteUnresolvedCitations` 的判定結果（或抽其 resolve 邏輯），明定 unchecked = 不降級（證據未驗 ≠ 證據造假）；禁止自寫 cited-path 讀取。plan 側明定 task 匹配規則（Task 編號 + name 邊界）並承認 required_property 不驗證的殘留風險，或加 property 關鍵詞在 plan 文本中的存在性檢查。

---

## WARNING

**W1. Drift finding 會從計數裡消失。** `normalizeSeverity` 對 HIGH 返回 null，`aggregateSeverityCounts` 沒定義 null 怎麼計。若排除，帶 HIGH 的 finding 不進 total、不進任何 gate——漂移不但沒被擋，反而成了繞過計數的通道，比不檢測更糟。解法：drift/unknown 明定計入 critical（fail-closed）或單列 `driftCount` 且 Phase 2 gate 必須檢查；測試補一條 HIGH fixture 的計數斷言。

**W2. 計數口徑 pre/post downgrade 未定義。** LOOP-03 已定 zero_warning 時 gate/stall 計 pre-downgrade severity（v3 N3-W2 的修法），但 plan 的 `aggregateSeverityCounts(findings)` 只回一套數，沒說用哪個 severity。Phase 2 拿錯口徑，zero_warning 就被降級繞過——正是 D-06 想防的事，合同層卻沒把雙口徑做成 API。解法：aggregate 同時回 `counts` 與 `preDowngradeCounts`，或明定默認 pre-downgrade 並在函數名/文檔寫死。

**W3. Alias key 本身保證誤合併，與「conservative」宣稱相反。** `(evidenceFile + dimension)` 下，同一文件同一 dimension 的兩個不同問題（不同行、不同根因）必然併成一條，recurrence 虛高、另一條從計數消失。D-04 說「宁严勿漏」，但這個 key 是宁漏勿严。Task 3 測「non-collision of distinct issues」也救不了——key 相同時測試只能選不同文件的 fixture 自我安慰。解法：alias 加第二信號（line 鄰近、title token 重疊率門檻），或明定 alias 命中但 title 相似度低時不合併、標 ambiguous 交 Phase 2；至少在 plan 裡承認誤合併率並給上限測試。

**W4. Dedup 權威規則只定義了一半。** 「ledger status authoritative」只定 disposition；severity/title/text 哪邊勝、raw 是 plan 形式（無 id）時靠什麼與 ledger 對齊、CR-01 與 BL-01 算不算同一條，全未定義。v3 已點名 cross-format dedup 規則要在 Phase 1 plan 寫死，plan 只寫了結論沒寫規則。解法：補對齊鍵與字段級權威表，fixture 覆蓋「ledger fixed + raw 仍報」與「ledger open + raw severity 升級」兩種。

**W5. TDD 標籤與執行順序不符，Task 1/2 的 verify 驗不了行為。** 三個 task 全標 `tdd="true"`，但測試在 Task 3 才寫，Task 1/2 的 verify 只有 build+lint——編譯過 ≠ 映射對。must_haves 的 truths（「accurate counts」）也沒有對應的可執行斷言定義，靠 Task 3 自由發揮。解法：要麼把測試拆進 Task 1/2 各自先行，要麼去掉 tdd 標籤並在 Task 1/2 verify 加臨時 fixture 斷言；must_haves 每條 truth 對應一條命名測試。

**W6. 單 plan 塞 7 個函數 + 兩種證據驗證，粒度過粗。** 一個 wave、一個文件、CONT-01..03 全包，Task 1 與 Task 2 改同一文件串行無並行收益，失敗時定位靠整文件。不是錯誤，但與「合同層是地基、先驗證再建」的目的相悖：severity 映射（純函數、易驗）與 history/evidence（碰文件系統、語義複雜）應該分兩個 plan，後者依賴前者的型別定義（正好逼出 B1 的型別節）。解法：Phase 1 後續 plan 按此拆；本 plan 已執行，作為 Phase 2 plan 粒度的前車之鑑。

---

## INFO

- **I1.** 引用真實性抽查全過：函數、型別、helpers、build 路徑（src/*.cts → bin/lib/*.cjs）均與 src 現狀一致，無幻覺引用——這點比 .planning 初版進步明顯。
- **I2.** 範圍克制正確：N3-B1（hash 快照/clean-tree）屬 Phase 2 LOOP-06，本 plan 未觸及也未繞開，正確；stall/zero_warning 語義只在 D-06 留了 preDowngradeSeverity 接口（但見 W2，接口只做了一半）。
- **I3.** `info -> info` 降級仍標 downgraded 的語義未定義（降了個寂寞還進統計），小事，定義時順手寫明 info 不降級不標記。

---

## 總評

**plan 已執行完畢，不存在進不進 execute；但 B1–B3 是合同形狀級設計錯誤，Phase 2 開工前必須先修，否則狀態機會計數錯誤（B1）、失敗分類靠猜（B2）、證據判定可繞過（B3）。**

三條的共同模式與前三輪審核一致：結論寫對了，輸入形狀沒寫死——finding 型別、execOutcome 型別、citation 判定粒度全是「實現時再說」，而實現者（便宜模型）就會自行發明，01-REVIEW 的 Round 2 修復（exact stem、idleTimedOut 判定、checkReviewIds 錯誤傳播）正是這種發明的事後補丁。修法都不大：補型別節、定義 ExecOutcome 生產者義務、證據驗證改複用 noteUnresolvedCitations、計數雙口徑。建議把 B1–B3 + W1/W2 做成 Phase 1 的收尾 plan（01-02）再進 Phase 2 plan-phase。

計數：BLOCKER 3、WARNING 6、INFO 3。
