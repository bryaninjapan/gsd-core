# VERIFY v2：Phase 2 第三輪修補複查（2026-12-28 16:14 JST）

對照 REVIEW-phase2.md（BLOCKER 5 / WARNING 8）與 VERIFY-phase2-fix.md（B1 已修、B2–B5 部分修、W4/W5/W6 未動）。本輪改動落在 16:10–16:11 JST：`dispatch-loop.cts`、`dispatch-verify.cts`、`dispatch-verify.test.cjs`、STATE.md、built cjs。`dispatch-loop.test.cjs`（16:03）、`dispatch-contract.cts`（13:11）、REQUIREMENTS/ROADMAP（16:03）、PROJECT（13:02）、Phase 2 目錄七份文件（13:02–13:19）均未動。未在用戶 PC 執行測試，判定來自實讀代碼與文件。

先說結論：**B1、B4 真修好；B5 登記層補齊；B2、B3 仍部分修（默認不 fail-closed，靠生產者義務兜底）；WARNING 只推進 W2、W4，W3/W5/W6 整條未動；文檔層除 STATE 外全面未回填。**

---

## B1 假 CONVERGED —— ✅ 已修（維持）

`filterClosedScopeFindings` 首分支 `dimension === 'verify-runner'` 直接 in-scope；drift 用 filter 前 `allCounts.driftCount` 在 converged 判定前 ESCALATED。本輪未改，修復成立。殘留：dimension 字串可被 LLM finding 自稱繞過 closed-scope，方向 fail-closed，WARNING 級。

## B2 審計守不住 config.json —— ⚠️ 部分修

- 保護清單仍五份（PROJECT/ROADMAP/STATE/REQUIREMENTS/config.json）；phase 目錄未進默認清單，仍靠可選 `extraProtectedPaths`。STATE 義務已新增傳 `extraProtectedPaths`（`*-PLAN.md`、`DISPATCH-STATE.json`）+ `snapshotDir`，但漏 `*-SUMMARY.md` 與 `.planning/muse/` 報告。
- 快照落盤：`prepareWriteRoleGuard` 新增可選 `snapshotDir`，寫 `<shortHash(relPath)>.bak`。**只寫不讀**：無 manifest、無從磁盤還原函數、8 位 hex 碰撞風險；crash 後仍無恢復路徑。不傳就完全不落盤。
- 順序義務已登記 STATE：audit/restore → 讀 config → `runVerifyCommands` → `evaluateRound`。代碼無法強制，靠 Phase 3 接線。
- 新問題：`snapshotDir` 若在 repo 內非 gitignored 路徑，`.bak` 會被 audit 計入 touchedFiles 自觸違規，revert 的 `clean -fd` 還會刪備份。測試放在 gitignored 路徑避開了。義務未限定位置。

## B3 只數文件不驗授權路徑 —— ⚠️ 部分修

- `allowedPaths` 不傳時行為未變：`if (guard.allowedPaths)` 才查，不傳即只數 cap，無 fail-closed 默認（傳 `[]` 倒是全拒）。且 STATE 義務清單本輪改寫時**把 allowedPaths 弄丟了**，全文無此詞——代碼靠可選參數、文檔靠不存在的義務，雙落空。
- call-sites 推導未定義；public API 邊界代碼不存在（已登記義務，但政策未定）。
- baseline 文件排除授權檢查仍在：第二輪再改 baseline 文件不算違規，ok 路徑下無 hash 比對察覺。
- 小修：`recordAuditViolation` 新增終態守衛，CONVERGED/ESCALATED_PROCEEDED 時 throw。

## B4 多輪 clean-tree 自相矛盾 —— ✅ 已修（代碼層）

- 輪間策略定為 baseline 內容快照還原：`baselineSnapshots = captureProtectedSnapshots(repoRoot, currentDirty)`；違規 revert（reset+clean）成功後還原 baseline，第一輪合法修復寫回；untracked 新檔可重建、已刪除檔還原時 unlink。
- 測試已斷言第二輪違規後 README 仍為 `'round 1 fix\n'`、unauthorized.ts 消失——上輪缺的斷言補上了。
- cap 改查 `roundNewOrChanged.length`，3+3 假超限消除。口徑變成每輪上限、累計無上限，STATE 未註明此取捨。
- 殘留：baseline 還原只在 reset+clean 都成功時執行；worker 新建 gitignored 文件 revert 後殘留。B4 策略至今未登記進任何文檔（STATE/ROADMAP/REQUIREMENTS 全無）。

## B5 生產者義務未登記 —— ⚠️ 登記補齊，文件如實性未修

- STATE 義務清單重寫，上輪漏的七項全有名：順序、`extraProtectedPaths`+`snapshotDir`、plan raw→NormalizedFinding 轉換器、unchecked gate、public API、`touchedFiles`→`fixerDiffFiles`、conflicts/recurrence 餵回。unchecked/public API 只登記名詞，政策（擋路還是降級、邊界如何定義）未定。
- 改寫丟失：`allowedPaths` 義務被刪；verify findings 餵入只剩順序鏈暗示。
- 未如實三項原封不動：REQUIREMENTS LOOP-01..06 仍全 Complete 無註記、STATE Blockers 仍「None」、`status: phase_2_complete`；Phase 2 SUMMARY/REVIEW/VERIFICATION 未回填，STATE 仍引用修補前的 clean/passed 當現況；PROJECT 全面過期（Active 五項全未勾、保護清單仍三份）。

## WARNING 處置

- **W1 部分修**：iteration 時點代碼定死（start=1、revised 才 +1、conflict 不遞增、cap `iteration >= maxRounds`），但無註解/文件定義口徑；stall 檢查在 cap 前，cap 原因被遮蔽。
- **W2 部分修**：新增 `{kind:'failed'}`→FAILED、recordAuditViolation 終態守衛。未修：retryFailedStep 仍 caller 任選步驟可跳過檢查、guard 拒絕無狀態轉移、終態無出口；新邏輯無測試。
- **W3 未修**：duplicate id 重複計數、backlog 同批 duplicate 雙進、verify+LLM 雙計無合併（contract 有 dedup 函數但 evaluateRound 不呼叫）、explained/skipped 仍計入 gate。
- **W4 部分修**：baseline 快照還原解了抹上一輪。未修：仍全量 reset --hard+clean，派工期間用戶同工作區編輯被抹、無 lock；protected-only 違規全量 revert；git 出錯觸發破壞性 revert；quoted/非 ASCII 路徑未處理，baseline 快照會抓錯路徑。
- **W5 未修**：`commands=[]` 回 `passed:true` fail-open；截斷保頭丟尾部真錯誤；每條 timeout 120s、總時無上限；shell:true 未說明；baseline 失敗與 regression 同權重。
- **W6 未修**：retryCount 只在 initial/adjust 重置（lifetime 語義未寫死）；DISPATCH-STATE 無 lock，雙 host last-writer-wins；load 只驗 version 與 state 型別，竄改 state/cap 可載入；無冪等鍵，crash resume 重複派工。
- **W7 部分修**：STATE Decisions 吸收 02-CONTEXT 摘要、last_updated 已修；兩輪修補決策未進 Decisions，PROJECT 未動，summary 未回填。
- **W8 部分修**：verify 測試新增 Round 1 存活斷言；仍 mega-test、import built cjs，W2/W3/W5/W6 新舊行為多無覆蓋。

## 總評

**B1、B4 已修；B5 登記補齊但文件如實性未修；B2、B3 部分修；W3/W5/W6 未動。** Phase 3 可進 plan-phase 接線，但 plan 必須自帶 STATE 沒寫的三件：(1) `allowedPaths`/`extraProtectedPaths`/`snapshotDir` 必傳且 snapshotDir 限 gitignored 或 repo 外、cap 為每輪口徑註記；(2) W5 空命令 fail-open 與 W6 state 載入驗證先修，否則接線把 fail-open 與可竄改 state 接成正式行為；(3) unchecked gate 與 public API 邊界的具體政策。只按 REQUIREMENTS 的 Complete 進場，仍會漏掉這些。 ⚠️
