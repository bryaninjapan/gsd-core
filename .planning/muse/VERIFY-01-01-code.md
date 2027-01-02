# VERIFY：01-01 實際代碼 vs REVIEW-01-01-plan.md（2026-12-28）

## 時序事實（重要）

代碼在報告交付後被改過：`src/dispatch-contract.cts` 修改時間 12:55 JST（報告約 12:50 交付），由 17,345 → 20,654 bytes，650 行；`tests/dispatch-contract.test.cjs` 12:54 更新，build 產物 `gsd-core/bin/lib/dispatch-contract.cjs` 12:55 同步。所以以下判定對象是**修補後**的代碼，多條問題已被部分修掉——這是好事，但要分清「修好了」和「形狀補了、生產者/語義還缺」。

引用關係：全倉庫只有 src 本體、build 產物、測試三處提到 dispatch-contract，**尚無任何生產呼叫方**（Phase 2/3 未建，符合預期，但意味著多個契約的生產者義務仍無人履行）。

---

## 逐條判定

### B1 Finding 型別 / computeOpenFindings 語義 / recurrence 持久化 —— 部分修
- 已修：`NormalizedFinding` 型別已定義（id/sourceKind/severity/preDowngradeSeverity/dimension/requiredProperty/plan/task/evidenceFile/evidenceLine/recurrence/disposition/driftDetected/driftFields），正是報告建議的形狀。`loadOpenFindingsWithHistory` 新增 `includeCurrentReview`（預設 true）：`parseCurrentReviewFindings` 解析當前 REVIEW.md 的 `### CR|BL|WR|IN-NN` 段，與 carried 經 dedup 合併——「當前輪被排除」的計數錯誤已修，測試以 scope:'all' 驗證 CR-01+WR-01 合併正確。ledger 側轉換 `openFindingToNormalized` 從 text 抽第一個 citation 填 evidenceFile/Line。
- 仍在：(1) `scope` 預設仍不傳 → computeOpenFindings 預設 `critical_warning` 排除 info，呼叫方不傳 scope 就靜默少計，API 沒把安全預設寫死；(2) recurrence 仍無持久化——`previousFindings` 是可選參數，不傳就全是 1，落盤契約仍等 Phase 2；(3) ledger 側 dimension 硬編碼 `'code-review'`，alias 退化為 `code:<file>:code-review`（見 W3）；(4) plan 側沒有 raw plan-check issue → NormalizedFinding 的轉換器，plan 形狀只有型別、沒有生產者。
- 判定：型別與合併語義修好；scope 預設、recurrence 持久化、plan 轉換器仍缺。

### B2 Lane 失敗子原因輸入不足 —— 部分修（型別補了，生產者仍無）
- 已修：`LaneExecOutcome {status, errorCode, emptyOutput, idleTimedOut, reviewText}` 型別已定義（報告方案 b 的一半）；映射邏輯完整，含 partial output + timeout/non-zero 也判 dispatch_failed、unavailable 保留 reason 字符串進 detail。測試覆蓋 stubbed 四子原因 + unavailable + clean + partial 兩種。
- 仍在：沒有任何呼叫方能提供 execOutcome——runner 的 LaneRunResult 形狀未改，SpawnOutcome 信號仍在 runLane 返回時丟棄。無 execOutcome 時 stubbed 一律猜 `empty_output`。`idle_timeout` 仍是死代碼（Phase 3 watchdog 未建）。生產者義務未寫進 REQUIREMENTS/plan 的證據在本代碼中不存在。
- 判定：契約形狀修好；「誰生產 execOutcome」仍是 Phase 3 的未定事項，Phase 2 若先用映射函數，子原因仍是猜的。

### B3 證據驗證用錯工具 / 路徑安全 —— 大部分修，殘留兩處
- 已修（我原判斷需修正的部分）：實現雖自寫，但把我擔心的三件事都做了——`tryWithinRoot` + RelativeOnly 做路徑穿越防護、1MB bound（MAX_VERIFY_FILE_BYTES）、content 讀不到（超限/不可讀）時跳過行號檢查不降級，即 unchecked ≠ invalid，語義正確。stampUngroundedReview 只作「有無 citation」的粗篩，後面有存在性+行號範圍實查，不再是隨便帶引用就過。plan 側 exact plan 文件名 + task 邊界 regex，測試覆蓋 prefix collision（01-1 vs 01-10、Task 1 vs Task 10）。
- 仍在：(1) 無 ctx（repoRoot/fileExists/readFileBounded 全缺）時直接 return null 放行——證據未驗與證據有效不可區分，呼叫方忘傳 ctx 就靜默全過；(2) requiredProperty 內容仍不驗，編造 property + 真實 task 名可過；無 task 字段也直接放行；(3) 未複用 noteUnresolvedCitations，兩套 citation 判定長期並存有漂移風險（目前語義對齊）。
- 判定：從 BLOCKER 降為 WARNING 級殘留；ctx 缺失放行是最該補的一處（應 fail-closed 或明示 unchecked 標記）。

### W1 Drift finding 計數消失 —— 部分修
- `aggregateSeverityCounts` 新增 driftCount，測試斷言。NormalizedFinding.severity 必填，drift 的 HIGH 在 openFindingToNormalized 被映射為 warning + driftDetected——不再消失，但被靜默降為 warning 計入，gate 是否檢查 driftCount 無強制。判定：消失問題修好；「drift 應 fail-closed 計 critical 或 gate 必查」未落實。

### W2 計數口徑 pre/post downgrade —— 已修
- SeverityCounts 同時回 post 與 preDowngrade 雙口徑，測試精確斷言兩套數。判定：修好。

### W3 Alias key 誤合併 —— 仍在，且 ledger 側更嚴重
- key 仍是 code:`evidenceFile+dimension`。ledger/current 轉換的 dimension 恆為 'code-review'，同文件任意兩條不同問題 alias 必撞。trackFindingRecurrence 有 consumed 防重複消費（一對一匹配），但匹配對象任意——同文件兩條舊 finding 誰配誰靠順序。測試甚至把「不同 title、同文件同 dimension」斷言為 recurrence=2，即誤合併被寫成了預期行為。判定：仍在；至少 ledger 側應把 evidenceLine 或 title token 加入 key。

### W4 Dedup 權威只定一半 —— 部分修
- ledger 優先已實現（result 以 ledger 為底、raw 同 id/alias 跳過），字段級即 ledger 全勝。殘留：canonical ID 的 raw（CR-01）不做 alias dedup，CR-01 與 BL-01 同一問題會雙計；「ledger fixed + raw 仍報」無 fixture（ledger 只載 open，fixed 不進來，raw 會被當新 finding——語義上可能是對的，但未定義未測）。判定：主規則修好，cross-prefix 與 fixed 場景未定義。

### W5 TDD 標籤 / verify 驗不了行為 —— 部分修（事後）
- 測試已存在且質量不差：6 個 test 覆蓋映射、雙口徑計數、dedup、recurrence、history 合併、證據降級與邊界碰撞。未覆蓋：scope 預設排除 info、alias 誤合併 distinct issues、drift gate、unchecked/穿越、ctx 缺失放行、requiredProperty 編造、execOutcome 無生產者。判定：行為驗證補上了大半，缺口集中在上述殘留問題——測試沒測的正是還沒修的。

### W6 Plan 粒度過粗 —— 歷史問題，不再判定
- 已執行完畢，作為 Phase 2 plan 粒度前車之鑑保留。

### I3 info 降級標記 —— 已修
- verifyFindingEvidence 中 downgraded = 降級後 severity ≠ pre，info 保持 info 時 downgraded=false。

---

## 結論：還剩哪些真問題（優先級）

1. **W3 alias 誤合併**（ledger dimension 硬編碼使同文件必撞）——直接污染 recurrence 與 dedup，Phase 2 stall 判準建在上面會誤判。修法小：key 加 evidenceLine 鄰近或 title token。
2. **B1 殘留**：scope 安全預設（預設應 'all' 或必填）、recurrence 持久化契約、plan 側轉換器——Phase 2 plan 必須寫死。
3. **B2 生產者義務**：execOutcome 由誰在 Phase 3 提供、runner 返回形狀怎麼改，要寫進 REQUIREMENTS，否則子原因分類是裝飾。
4. **B3 殘留**：無 ctx 放行改 fail-closed/unchecked 標記；requiredProperty 存在性檢查或明示接受風險。
5. **W1/W4 殘留**：driftCount 的 gate 義務、CR/BL cross-prefix dedup 定義。

總評：報告後的一輪修補是真修不是糊弄——B3 大部分、W2、I3 修好，B1/B2 形狀補齊。原 BLOCKER 三條均降級為「部分修」，沒有一條是我判斷錯了（B3 的自寫實現比預期完整，已如實修正判定）。Phase 2 開工前真正要先定的是 alias key（W3）與 scope/recurrence 契約（B1 殘留），其餘可在 Phase 2/3 plan 內寫死生產者義務。
