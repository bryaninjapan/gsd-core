# REVIEW：Phase 2 Deterministic Dispatch Loop + Verify Runner（2026-12-28）

審查對象：`.planning/phases/02-deterministic-dispatch-loop-verify-runner/` 全部文件（CONTEXT、02-01/02-02 PLAN+SUMMARY、02-REVIEW、02-VERIFICATION）、REQUIREMENTS/ROADMAP/STATE Phase 2 段，並抽查 `src/dispatch-loop.cts`、`dispatch-verify.cts`、`dispatch-contract.cts` 與測試實際代碼。對照基準：REVIEW v3（N3-B1 等）、VERIFY-01-01-code（W3、scope/recurrence、B2）。

先說結論：**Phase 2 不是假報，但「Complete」標記過滿。** 核心 library 與 13 個測試真實存在，N3-B1 的 hash 快照、W3 的 ±15/token、scope='all'、pre-downgrade 計數、ESCALATED_PROCEEDED 分離都真落地了——plan 層吸收前三輪審核處方的程度比 Phase 1 明顯進步。但交付的是**未接線的 library primitives + unit tests**，不是可運作的 deterministic loop：verify finding 可被 closed-scope 丟進 backlog 後假 CONVERGED、審計守不住 config.json 與授權路徑、多輪 clean-tree 自相矛盾，且 summary/verification 把這些都蓋成 7/7、clean、LOOP-01..06 Complete。Phase 3 接線前須先修下列 BLOCKER，否則接線會把 fail-open 路徑接成正式行為。

時序事實：STATE `phase_2_complete`、13/13 tests（contract 6 + loop 4 + verify 3，靜態數與 summary 一致）、02-REVIEW Round 2 clean。本審查未在用戶 PC 執行 build/test，代碼判定來自實讀 src 與測試內容；測試 import 的是 built `bin/lib/*.cjs`，忘記 `build:lib` 時可驗舊產物。

---

## 一、Plan vs Summary 逐項對照（must_haves / 需求 ID）

| 項目 | 判定 | 證據 |
|---|---|---|
| LOOP-01 狀態機持久化 resume | 部分真做 | transition 函數齊全（CONFLICT、ESCALATED_PROCEEDED、maxRounds=3），但全是純函數回傳新 state，**沒有任何 transition 自動持久化**——「All state transitions persisted atomically via retryRenameSync」不成立，只有手動呼叫 `saveDispatchState` 才寫檔。`loadDispatchState` 只驗 version 與 state 是 string，`state:'BOGUS'`、缺 arrays、被竄改 cap 都可載入。recurrenceMap 有欄位但決策從不讀它（write-only），誰把 `trackFindingRecurrence` 結果餵回無生產者契約。 |
| LOOP-02 REVISION_CONFLICT | 部分真做 | slot sanitize/upsert/count 真實、exact-line 冪等、`--auto` conflict 直接 ESCALATED。缺：open-conflict 擋 CONVERGED 的測試缺席且無 producer 把 `countOpenConflictsInSlot` 結果傳入 `evaluateRound`；plan 匯出的 `handleRevisionConflict` 不存在（改名未登記）；`CONFLICT→ESCALATED` 無直接 transition；sanitize 不處理 `-->`，requiredProperty 可偽造 slot 結尾；slot 文本與 state conflictCount 雙真相誰權威未定。 |
| LOOP-03 zero_warning + stall | 縮水 | pre-downgrade 計數真修。但 plan truth 的「disables explain-skip」在 task 清單裡根本沒排、summary 全文未提，REQUIREMENTS LOOP-03(4) Round 1 mandatory 範圍無 task 無交代卻標 `[x]`。`zero_warning:false`（預設）時 stall 仍用降級後計數，降級灌水在預設模式仍可繞 stall。stall 的 gateIssueCount 混雜 warning：critical 2→1 但 warning 0→5 會 stall，critical 不變 warning 減少可避 stall——判準與 gate 語義不一致。 |
| LOOP-04 closed-scope | 有 fail-open 洞（見 B1） | filter 用 preDowngradeSeverity、plan exact basename 真實（02-1 不誤配 02-10）。但 verify/drift finding 可被 route 到 backlog 後假收斂；alias 分離未套用到 closed-scope（同 file 同 dimension 遠距離新 bug 仍視為 Round 1 target）；planDiffFiles 為空時任何新 critical 都 in-scope（fail-open）；ROADMAP requirement ID regression 通道未交代；Round 1 target 清單與 fixer diff 未持久化，resume 後 filter 無參照。 |
| LOOP-05 verify-runner | 本體真做，接合沉默 | `runVerifyCommands` 120s/條、截斷、失敗轉 critical 真實。缺：Round 1 baseline 與 Round 2+ 呼叫方、finding 進 `evaluateRound` 計數的接合全未排（02-02 未改 dispatch-loop）；config 讀取無生產者，trust boundary（命令只來自用戶 config.json）無法證明；空命令回 `passed:true` fail-open；timeout 每條各 120s 總時無上限；截斷保留開頭 2000 字，尾部真錯誤可被丟；`verify_timeout_ms` 不在 Frozen Config 表。 |
| LOOP-06 寫入安全 | 主體真做，範圍縮水（見 B2/B3） | sha256 快照還原三保護文件、clean-tree 檢查、porcelain -uall、reset+clean revert 並查 exit code，CR-01 等修正大體落地。缺：public API boundary 檢查完全不存在；audit 只數檔案數不驗授權路徑；violation 不轉 ESCALATED（只回 `{ok:false,violations,reverted}`）；LOOP-06 在兩份 summary 重複計功。 |
| D-01/D-02 config/arbitration | 無生產者 | max_rounds/zero_warning/verify_commands/timeout/max_fixer_files 全靠函數參數與 hard-coded defaults，無 config 讀取；ESCALATED structured payload、ask_question/CLI、`--auto` 寫 phase report 均不存在。 |
| W3 alias | 部分修 | ±15 行/token 只在 `trackFindingRecurrence`，不在 closed-scope/dedup；token 門檻 `>=1` 個長度≥3 非 stopword 詞（error/null/file 都算）仍誤合併；plan 側只比 requiredProperty。 |
| scope/unchecked/drift | 形狀補齊，下游無義務 | scope='all'、evidenceStatus='unchecked'、driftCount gate 都有；但 unchecked 在 EVALUATING 清單無檢查項（標記了 gate 不查）；drift 檢查在 closed-scope filter 之後，out-of-scope drift 不觸發 fail-closed；info 驗證失敗仍標 verified。 |

Summary 證據質量：測試數算術一致（10+3=13）但不可分解（contract 原有 6 個，loop 新增多少不明；verify 3 個 mega-test 打包至少六種行為）；零 commit hash；REVIEW/VERIFICATION/STATE 三份文件同一秒時間戳，獨立驗證時序證據為零；VERIFICATION `score: 7/7` 表格只有 6 列，evidence 欄全是檔名羅列；02-01 summary 顯然 Phase 結束後回填，Round 1 findings 原始記錄已被覆寫；REVIEW 自承 necessity-review 未讀，此遺留未進 summary/STATE。

---

## 二、BLOCKER（Phase 3 接線前必須修）

**B1. Verify critical / drift finding 可被 closed-scope 丟入 backlog，loop 假 CONVERGED。**
`runVerifyCommands` 的 finding 無 evidenceFile、dimension=`verify-runner`；`filterClosedScopeFindings` code-review 分支要求新 finding 的 evidenceFile 在 fixerDiffFiles 內，Round 2+ 的 verify failure（非 Round 1 id）被 route 到 backlog，in-scope critical=0 → CONVERGED，build/test 仍失敗。違反 D-05「in-scope critical，計入 gate 與 stall」。同理 out-of-scope drift 不觸發 driftCount fail-closed。
解法：verify finding 永遠 in-scope（filter 前分流或標記 bypass）；drift 檢查移到 filter 之前；補 Round 2+ verify failure 與 out-of-scope drift 測試。

**B2. 審計看不見 ignored 文件，保護清單漏 config.json——trust boundary 被擊穿。**
`git status --porcelain -uall` 不列 ignored 文件；worker 改 `.planning/config.json`（verify_commands 來源，改了下一輪 controller 執行 worker 指定命令）、REQUIREMENTS、phase PLAN、DISPATCH-STATE.json，審計全看不見、不還原。保護清單只有 PROJECT/ROADMAP/STATE 三份，summary 說「gitignored `.planning/` files」過寬。快照只在記憶體 Buffer，controller crash 即失去還原能力。
解法：保護清單擴到 config.json + phase 目錄 + DISPATCH-STATE，或 audit 改查 ignored 變更；快照落盤（controller 私有目錄）以抗 crash。

**B3. Diff 審計只數檔案數，不驗授權範圍；violation 不轉 ESCALATED。**
LOOP-06 授權「evidence files + direct call-sites、no public API changes」，實現只查 maxFixerFiles（預設 5）。worker 改任意 5 個檔案（CI、package.json scripts、安全模組）都過。audit 回傳 violations 但不接 DispatchLoopState，D-06 的「+ ESCALATED」無人寫入。
解法：audit 加 allowed-paths 檢查（evidence files + call-sites 白名單）與 public API 邊界定義；violation 由 controller 寫入 ESCALATED 並測試。

**B4. Clean-tree 與多輪 fixer 自相矛盾。**
write role 要求派工前工作區 clean，但 Round 1 fixer 合法改動不 revert 就留在工作區，Round 2 派工必然被 dirty-tree 拒絕。文件未定義輪間 commit/stash 或 baseline 豁免。單輪 temp-git 測試測不出；真實 code-review↔fixer loop 只能跑一輪 write。
解法：定輪間策略——controller 每輪後 commit 到工作分支、或記錄 baseline diff 並以增量審計、或 stash/pop 含 untracked；寫進 LOOP-06 並補兩輪整合測試。

**B5. 生產者義務整批未寫死，Phase 3 會在介面上再轉一圈。**
execOutcome（B2 殘留：LANE-02 未命名欄位、未寫 runner 返回形狀）、plan raw issue→NormalizedFinding 轉換器、recurrenceMap 餵回、unchecked gate 義務、config 讀取、countOpenConflicts→evaluateRound、audit touchedFiles→fixerDiffFiles、verify findings→evaluateRound、audit violations→ESCALATED——全推 Phase 3 且 REQUIREMENTS 未登記義務。STATE Blockers 寫「None」，遺留清單為空，Phase 3 plan 只讀 STATE 會默認 LOOP 全閉環。
解法：Phase 3 plan 前把上列逐條登記進 STATE Pending / REQUIREMENTS 註記，寫明生產者與形狀；explain-skip 與 public API 邊界二選一排入 Phase 3 或明文降級出範圍。

---

## 三、WARNING

- **W1 cap off-by-one 文件打架**：LOOP-01 `iteration > max_rounds` vs plan `iteration+1 > maxRounds`，iteration 遞增時點未定義，差一整輪；prevIssueCount 初始值靠實現特判。現有 cap 測試實際由 stall 觸發，獨立 cap 未測。
- **W2 狀態機轉移洞**：REVISING→FAILED 未列；audit 違規/guard 拒絕無狀態；CONVERGED/ESCALATED_PROCEEDED 無出口；adjust 重置 iteration/retry 卻不清 conflictCount/backlog/recurrence/round1Findings，舊狀態污染新一輪；retryFailedStep 可由 caller 任意選 CHECKING/REVISING 跳過失敗步驟（state 不存 failedStep）。
- **W3 計數殘留**：duplicate id 重複計數、backlog 每輪重複累積無 dedup 永不回流；verify critical 與 LLM 同根因雙計無合併規則；中途改 zero_warning 使 prevCount 不可比；explained WARNING 在 stall 是否算 open 未定。
- **W4 revert 破壞面**：plan 寫 `git checkout --`，實現 `reset --hard`+`clean -fd`；派工期間用戶同工作區編輯會被抹掉，無 lock 無警告；protected-only 違規也全量 revert 合法改動；git 出錯同樣觸發破壞性 revert。parsePorcelainPaths 不處理 quoted/非 ASCII 路徑與 rename。
- **W5 verify 細節**：failureSignature 未定義（stderr 含路徑/時間戳使 recurrence 漂移）；一命令一 finding 掩蓋進展；verify_commands=[] 靜默無驗證；shell:true 與「zero POSIX shell」及 Windows 引號未說明，timeout 殺子進程樹未定；Round 1 baseline 失敗與 regression 同權重，baseline 目的被抵消。
- **W6 retry/併發**：retryCount 重置時點未寫（不重置=lifetime 預算）；lane 內部 retry 不遞增 state 計數則統一預算虛設；max_total_retries=2 語義（2 次重試 vs 共 2 次）未定；DISPATCH-STATE 無 lock，雙 host last-writer-wins；crash 後 resume 重複派工無冪等鍵；state version 無遷移語義。
- **W7 文件不如實**：ROADMAP Phase 3「Plans: 1/1 plans complete (01-01-PLAN.md)」複製殘留與 Progress 0/TBD 矛盾；STATE Pending 仍掛已拍板的 max_rounds todo；STATE Decisions 未吸收 Phase 2 決策（maxRounds=3、ESCALATED_PROCEEDED、hash 快照、±15、scope='all'、verify timeout）；REQUIREMENTS LOOP-05/06 Verify 仍指 `dispatch-loop.test.cjs`，實際在 `dispatch-verify.test.cjs`，照它跑驗證測不到 verify/snapshot；PROJECT Active checkbox 未同步；Frozen Config 表放在 v2 標題下且漏 verify_timeout_ms、無取值範圍。
- **W8 測試密度**：13 個 mega-test 覆蓋 6 條 LOOP，缺 open-conflict blocking、corrupt state、adjust 清理、alias token 正例、遠距離新 bug、verify 空命令、snapshot 刪除/新建還原、protected-only revert、quoted filename、worker commit、端到端 loop。測試 import built cjs 非 src。

## INFO

- 02-01 Task 2、02-02 Task 1 仍是巨型 task，W6 粒度教訓未落實。
- npm blocker 已解除，v3 非文件前置兌現。
- 函數改名（handleRevisionConflict→recordRevisionOutcome+resolveConflict、auditProtectedSnapshots→auditAndRestoreProtectedSnapshots）未作 deviation 登記。

---

## 四、總評與 Phase 3 開工條件

**Phase 2 地基真做、收尾過滿：library primitives 已實現並有 unit tests，但 LOOP-01..06 Complete 與 review clean 是誇大——準確狀態是「未接線 library，含 B1 fail-open 與 B2/B3 審計洞」。**

Phase 3 開工前必須：(1) 修 B1（verify 永遠 in-scope、drift filter 前 fail-closed）；(2) 定 B4 輪間 commit/baseline 策略；(3) B2 保護清單擴到 config.json+phase 目錄、快照落盤；(4) B5 遺留逐條登記進 STATE/REQUIREMENTS 並寫死生產者義務。B3 的 allowed-paths/public API 可在 Phase 3 plan 內定義但須先登記為未完成，不得沿用 Complete 標記。文件對帳（W7）半小時級，順手做。

計數：BLOCKER 5、WARNING 8、INFO 3。
