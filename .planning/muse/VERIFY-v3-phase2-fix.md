# VERIFY v3：Phase 2 第四輪修補複查（2026-12-28 16:29 JST）

對照 REVIEW-phase2.md、VERIFY-phase2-fix.md、VERIFY-v2-phase2-fix.md。本輪改動落在 16:16–16:18 JST：`src/dispatch-loop.cts`、`src/dispatch-verify.cts`、兩份測試、STATE.md、built cjs 同步更新。REQUIREMENTS/ROADMAP（16:03）、PROJECT（13:02）、Phase 2 目錄七份文件（13:02–13:19）未動。未在用戶 PC 執行測試，判定來自實讀代碼與文件；summary 自述不作證據。

先說結論：**這輪真修了 B2 的還原函數、W5 截斷、W6 載入驗證擴充、STATE 登記補齊；但 B3 默認放行、W3、W4、W8 原封不動，W5 空命令與 W6 lock/冪等仍未修，文檔如實性只修了 STATE 一份。還原函數本身新增路徑穿越問題。**

---

## B1 假 CONVERGED —— ✅ 已修（維持）

`filterClosedScopeFindings` Round 2+ 對 `dimension === 'verify-runner'` 無條件 in-scope；drift 用 filter 前 `allCounts.driftCount` 判定。測試有 VR-1234 與 out-of-scope drift 場景。殘留：dimension 字串可被 LLM finding 自稱，方向 fail-closed，WARNING 級。

## B2 審計守不住 config.json —— ⚠️ 部分修（還原函數已補，新增穿越洞）

- 已修：`prepareWriteRoleGuard` 的 `snapshotDir` 現在寫 `manifest.json`（gitBefore、relPath、existed、hash、key）+ `.bak`；新增匯出 `restoreFromSnapshotDir(repoRoot, snapshotDir)` 從磁盤還原，測試竄改後斷言還原。STATE 義務已要求傳 `extraProtectedPaths`（含 `*-SUMMARY.md`、`DISPATCH-STATE.json`）與 `snapshotDir` 限 gitignored `.planning/` 或 repo 外。
- 未修：保護清單默認仍五份，`extraProtectedPaths` 可選默認空，不自動掃 phase 目錄；`snapshotDir` 可選，不傳無 crash recovery；代碼不驗 snapshotDir 位置，非 ignored 路徑仍自觸違規且 revert 的 `clean -fd` 會刪備份（只靠 STATE 義務約束）。
- 新問題：`restoreFromSnapshotDir` 不驗 manifest 路徑——`path.resolve(repoRoot, entry.relPath)` 無 `tryWithinRoot`，manifest 含 `../` 可寫入/刪除 repo 外文件；`entry.key` 未消毒；hash 存了不驗，`.bak` 損壞原樣還原；`existed:true` 但 `.bak` 缺失時跳過仍回 `ok:true`；manifest 非原子寫入；三份清單不去重。

## B3 只數文件不驗授權路徑 —— ⚠️ 部分修（登記回來，默認仍放行）

- STATE 義務已補回 `allowedPaths`（由 evidenceFile + direct call-sites 派生），上輪丟失的登記回來了。
- 代碼未變：不傳 `allowedPaths` 整段授權檢查跳過、只剩 cap，無 fail-closed 默認；傳 `[]` 語義正確（全拒）。無不傳/傳 `[]` 的測試。
- baseline 排除仍可利用：baseline 文件不在 allowedPaths 內也被排除；worker 本輪再改 baseline 文件，audit 不比對 baseline hash，無其他違規就放行，甚至可 commit。

## B4 多輪 clean-tree —— ✅ 已修（代碼層，維持）

baseline 快照還原成立，測試斷言第二輪違規後 README 仍為 Round 1 內容。cap 為每輪增量口徑，STATE 已登記定義、REQUIREMENTS 配置表已寫 per round。殘留：reset/clean 任一失敗不還原 baseline（半 revert）；staged 狀態不還原；策略未進 STATE Decisions。

## B5 生產者義務/如實性 —— ⚠️ STATE 補齊，其餘文件未修

- STATE Pending Todos 義務清單完整（順序、extraProtectedPaths/allowedPaths/snapshotDir、轉換器、unchecked、public API、touchedFiles 傳遞、conflicts/recurrence 餵回）；B4 cap 口徑已登記。
- 未修：REQUIREMENTS LOOP-01..06 仍全 `[x]` Complete 無 caveat，頁腳卻寫 audit reconciliation；STATE Blockers 仍「None」（理由只提 install/build）、`status: phase_2_complete`；SUMMARY/VERIFICATION/REVIEW 未回填（13:19 版，clean/passed/7/7 無層級標明）；PROJECT Active 五項全未勾、保護清單仍三份、頁腳日期動了內容沒動。
- unchecked/public API 仍只有名詞，政策未定，與 LOOP-06 Complete 矛盾。

## WARNING 處置

- **W1 部分修**：iteration 時點代碼定死、cap 非 stall 測試在；口徑無文件定義，stall 仍遮蔽 cap 原因（evaluateRound 順序 drift→conflict→converged→stall→cap）。
- **W2 部分修**：adjust 清理有測試、retry 耗盡轉 ESCALATED 有測試。未修：retryFailedStep 仍 caller 任選步驟可跳步（無 failedStep 欄位）、guard 拒絕無 state 轉移、終態無出口、adjust 不清 failureReason。
- **W3 未修**：duplicate id 重複計數、backlog 同批 duplicate 雙進、verify+LLM 雙計無合併、explained/skipped 計入 gate，無對應測試。連續三輪未動。
- **W4 未修**：仍全量 `reset --hard`+`clean -fd`，無 lock，用戶同工作區編輯可被抹；quoted/非 ASCII 路徑未處理（porcelain 未用 `-z`）；baseline 快照只是局部緩解。
- **W5 部分修**：截斷改保頭尾。未修：`commands=[]` 仍回 `passed:true`（測試甚至斷言之）fail-open、總時無上限、shell:true、baseline 失敗同權重、duplicate command 產生 duplicate finding 放大 W3。
- **W6 部分修**：`loadDispatchState` 驗證擴充（iteration/maxRounds/maxTotalRetries/四個 findings 陣列），bogus state 與 maxRounds:0 有測試。未修：多欄位仍可竄改（retryCount 負數、maxRounds 極大、recurrenceMap 型別等）、無 lock/CAS、無冪等鍵、retryCount lifetime 未寫死。
- **W7 部分修**：STATE Decisions 吸收 Phase 2 鎖定決策、last_updated 已修；修補決策（cap 口徑、allowedPaths 派生、snapshotDir 約束）仍在 Pending 未進 Decisions；PROJECT/summary 未回填。
- **W8 未修**：仍 import built cjs、mega-test 更膨脹（LOOP-01&04 一個 test 塞十種行為），W3/W5/W6 行為多無覆蓋。

## 總評

**B1、B4 已修；B2、B3、B5 部分修；W3、W4、W8 未修，W5/W6 只修一半。** 修補是真修但挑軟的修：還原函數、截斷、載入驗證、STATE 登記都落地；默認 fail-open（B3 不傳不驗、W5 空命令 passed）、計數正確性（W3）、破壞面（W4）連續多輪繞開。還原函數新增 manifest 路徑穿越，屬修出新洞。

Phase 3 可進 plan-phase 接線，但 plan must-haves 必須自帶：(1) `allowedPaths`/`extraProtectedPaths`/`snapshotDir` 必傳，snapshotDir 位置代碼驗證，restore 路徑穿越+hash 驗證先修；(2) W5 空命令改 fail-closed、W3 去重、W6 lock/冪等至少定政策；(3) unchecked/public API 具體政策；(4) REQUIREMENTS/SUMMARY 加 library-level caveat 或降 Complete 標記。只按 STATE Pending 進場可以，只按 REQUIREMENTS Complete 進場仍會被蒙。 ⚠️
