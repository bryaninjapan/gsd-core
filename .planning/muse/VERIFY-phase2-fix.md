# VERIFY：Phase 2 修補複查（2026-12-28 16:05 JST）

對照 REVIEW-phase2.md 的 BLOCKER 5 / WARNING 8 / INFO 3，讀修補後實際文件：`src/dispatch-loop.cts`、`src/dispatch-verify.cts`（均 16:03 JST 更新，built `gsd-core/bin/lib/*.cjs` 16:04 更新）、兩份測試（16:03 更新）、STATE/ROADMAP/REQUIREMENTS（16:03 更新）。Phase 2 目錄的 SUMMARY/REVIEW/VERIFICATION 未更新（仍 13:19 JST），STATE `last_updated` 仍寫 04:20Z——修補沒有回填 summary，證據靠代碼與測試本身。未在用戶 PC 執行測試，判定來自實讀。

先說結論：**修補是真修，B1 真修好；B2/B3/B4/B5 部分修。** Phase 3 可以進 plan-phase 接線，但 B4 的 revert 語義（見下）在 write-role E2E 前必須先定，否則第二輪違規會把第一輪合法修復一起抹掉。

---

## B1 假 CONVERGED —— ✅ 已修

- `filterClosedScopeFindings`（dispatch-loop.cts）第一個分支：`dimension === 'verify-runner'` 直接 in-scope，不看 evidenceFile/diff。
- drift 改用 filter 前的 `allCounts.driftCount` 判定，在 converged 判定之前 ESCALATED，out-of-scope drift 不再消失。
- 反例推演：Round 2 verify 失敗 finding（critical、無 evidenceFile）→ in-scope → criticalCount=1 → 不可能 CONVERGED；測試 dispatch-loop.test.cjs 有對應場景（VR-1234，斷言 ESCALATED 且 openFindingIds 含該 id）與 out-of-scope drift 場景。
- 殘留小口：in-scope 判定只認 dimension 字串，LLM finding 若自稱 `verify-runner` 會繞過 closed-scope——方向是 fail-closed（多擋路、不假通過），Phase 3 生產者應只由 runner 產生該 dimension，記 WARNING 級。
- 前提：verify findings 真被餵進 evaluateRound——已登記為 Phase 3 義務（見 B5），接線前 B1 修復只是 primitive 層成立。

## B2 審計守不住 config.json —— ⚠️ 部分修

- `PROTECTED_PLANNING_FILES` 已擴為 PROJECT/ROADMAP/STATE/**REQUIREMENTS/config.json** 五份，hash 快照還原；測試真篡改 config.json（verify_commands 改 evil）並斷言還原。
- 仍缺：(1) phase 目錄 PLAN/SUMMARY、DISPATCH-STATE.json、`.planning/muse/` 報告不在清單，`extraProtectedPaths` 是可選參數且 STATE 義務未要求生產者傳 phase 目錄；(2) 快照仍只在記憶體 Buffer，controller crash 即失去還原；(3) 順序義務未寫死——若 Phase 3 在 audit 之前讀 config 跑 verify，worker 本輪改的 verify_commands 會被執行後才還原。接線順序必須是 audit/restore → 讀 config → verify，STATE 未登記此順序。

## B3 只數文件不驗授權路徑 —— ⚠️ 部分修

- `prepareWriteRoleGuard` 新增 `allowedPaths`，audit 查 `roundNewOrChanged` 是否全在白名單，違規進 violations；`recordAuditViolation` 新增（state → ESCALATED），STATE 已登記接線義務。測試覆蓋 unauthorized.ts 被拒+還原。
- 仍缺：(1) `allowedPaths` 可選，不傳就回到只數個數——生產者義務已登記要傳，但 primitive 層無 fail-closed 預設；(2) 白名單是精確路徑集合，「evidence files + direct call-sites」由誰推導未定義；(3) public API 邊界檢查仍不存在，且未登記進 STATE 義務；(4) baseline dirty 文件被排除在授權檢查外（見 B4），worker 第二輪再改 baseline 文件不算違規；(5) `recordAuditViolation` 無狀態守衛，CONVERGED 也能被打回 ESCALATED（接線時序靠生產者自律）。

## B4 多輪 clean-tree 自相矛盾 —— ⚠️ 部分修，修出新問題

- 修了：`expectedDirtyFiles` + `baselineDirtyFiles`，第二輪 prepare 接受第一輪 touchedFiles，不再 false dirty 拒絕；測試覆蓋兩輪場景。
- 新問題一（revert 抹掉上一輪）：audit 違規仍 `git reset --hard gitBefore` + `git clean -fd`。第二輪 gitBefore 仍是原 HEAD（未 commit），revert 會把第一輪合法修復一起抹掉。測試第二輪違規後只斷言 unauthorized.ts 消失，**未斷言 README 第一輪內容還在**——實際已被 reset 回 init。這是「守不住已驗收成果」，E2E 前必須定：輪間 commit 到工作分支，或 baseline 內容快照還原。
- 新問題二（cap 誤計）：cap 查 `touchedFiles`（含 baseline），第一輪改 3 檔、第二輪改 3 檔新檔，touched=6 > maxFixerFiles 5 假違規。cap 應查 roundNewOrChanged 或累計口徑寫死，二選一。
- 授權檢查排除 baseline 的副作用見 B3(4)。

## B5 生產者義務未登記 —— ⚠️ 部分修

- STATE Pending 新增「Phase 3 Producer Obligations (from Phase 2 review B5)」七條：LaneExecOutcome 傳遞、config 讀取、verify→evaluateRound、openConflicts→evaluateRound、guard/audit 接線（含 expectedDirtyFiles/allowedPaths）、recurrence 餵回、explain-skip 禁令。主體登記了。
- 仍漏：plan raw issue→NormalizedFinding 轉換器、unchecked gate 義務、audit touchedFiles→fixerDiffFiles、public API 邊界、快照落盤、phase 目錄保護、audit→讀 config→verify 順序（B2 殘留）。
- 文件不如實殘留：REQUIREMENTS LOOP-01..06 仍全 `[x]` Complete、STATE Blockers「None」、summary 未回填修補。Phase 3 plan 若只讀 REQUIREMENTS 仍會默認閉環——靠 STATE 義務清單對沖，勉強夠，但 Complete 標記應降或註記。

## WARNING 處置速覽

- W1 cap：新增非 stall 的 iteration cap 測試（3→2→1），部分修；iteration 遞增時點仍靠實現約定。
- W2 狀態機：adjust 現在清 conflictCount/backlog/round1/recurrenceMap，有測試；REVISING→FAILED、retry 跳步仍在。
- W3 計數：backlog 按 id dedup 已加；duplicate id 重複計數、verify 與 LLM 雙計仍在。
- W4 revert 破壞面：仍 reset --hard+clean，且新增 B4 抹上一輪問題；quoted 路徑未修。
- W5 verify 細節：未動（空命令 passed:true、截斷保頭、總時無上限）。
- W6 retry/併發：未動。
- W7 文件：ROADMAP Phase 3 plans 複製殘留已清、REQUIREMENTS verify 路徑已改 dispatch-verify.test.cjs、Frozen Config 補 verify_timeout_ms；STATE Decisions 未吸收 Phase 2 決策、last_updated 過期。
- W8 測試：新增 B1/B3/B4 場景，密度改善；仍 import built cjs（本次 built 有更新，16:04）。

## 總評

**B1 已修；B2/B3/B4/B5 部分修；無一條未修，無判斷錯誤需修正。** Phase 3 可以進 plan-phase 接線，前提是 plan 寫死三件事：(1) B4 輪間策略（commit 或 baseline 快照）+ cap 口徑，write-role E2E 前落地；(2) B2 順序義務（audit/restore 先於讀 config/verify）+ phase 目錄進保護清單；(3) B5 漏登記五項補進 STATE。否則接線會把「revert 抹上一輪」接成正式行為。
