# VERIFY v4：Phase 2 第五輪修補複查（2026-12-28 16:52 JST）

對照 REVIEW-phase2.md、VERIFY-v3-phase2-fix.md。新增審查基準：用戶已把「編碼與修補紀律」四條寫進全局 AGENTS.md 第 6 節——(1) Fail-Closed 優先於可選參數（安全邊界缺參拒跑，放寬須顯式）；(2) 修漏洞必須收緊、禁止只做增量；(3) 自寫解析/還原必帶穿越與完整性校驗及失敗測試；(4) 狀態標記如實（library-only; wiring pending）。本輪除逐條對照外，按此四條衡量是否仍「加法繞行」。

時序：本輪修補落在 16:36–16:37 JST——`src/dispatch-verify.cts`、verify 測試、built cjs、REQUIREMENTS.md（16:36）、PROJECT.md（16:36）。`dispatch-loop.cts`/`dispatch-contract.cts` 停在上一輪（16:16/13:11）未動；ROADMAP（16:03）、Phase 2 目錄七份文件（13:02–13:19）未動；STATE 16:16。未在用戶 PC 執行測試，判定來自實讀；summary 自述不作證據。

先說結論：**這是五輪裡第一次出現真正的「收緊」——B3 不傳白名單改為拒跑、W5 空命令改為 fail、REQUIREMENTS/PROJECT 加 library-only caveat 與 fail-closed 紀律條款，方向對了新紀律。但收緊只落在 verify 一個文件；B2 還原仍可被 hash=null 繞過、extraProtectedPaths 是新穿越面，W2/W3/W4 整條未動，文件如實性只修了兩份。按新紀律衡量：部分達標，未全過。**

---

## B1 假 CONVERGED —— ✅ 已修（維持）

`filterClosedScopeFindings`（loop:266-269）Round 2+ 對 `dimension==='verify-runner'` 無條件 in-scope，drift 用全量 `allCounts` 先判定。殘留：dimension 字串可自稱，方向 fail-closed，WARNING 級。

## B2 審計守不住 config.json —— ⚠️ 部分修（主路徑收緊，仍有繞法）

已修（紀律 3 部分達標）：`restoreFromSnapshotDir`（verify:437-453）key 限 `^[0-9a-f]{16}$`、`tryWithinRoot` 擋 `../` 穿越、缺 `.bak` 回 `ok:false`、sha256 與 manifest hash 不符回 `ok:false`；`prepareWriteRoleGuard` 驗 snapshotDir 在 repo 內必須 gitignored；`extraProtectedPaths` 永遠合併默認保護清單，不傳不丟。測試覆蓋 traversal 與 hash 竄改。

未修/新問題：
1. **hash=null 繞過完整性校驗**：verify:451 `entry.hash !== null && actualHash !== entry.hash`——manifest 把 hash 改 null 配任意 `.bak`，即可寫入 repo 任意相對路徑。紀律 3「hash 存了必須驗」未達標。
2. **extraProtectedPaths 無路徑驗證**：`captureProtectedSnapshots`/`auditAndRestoreProtectedSnapshots` 直接 `path.resolve(repoRoot, relPath)`，傳 `../../x` 或絕對路徑可快照並覆寫/刪除 repo 外文件——與 restore 的穿越防護不一致，新穿越面。
3. **部分還原**：逐條邊驗邊寫，後條失敗時前面已還原，`ok:false` 但工作樹改一半；無全量預驗。
4. snapshotDir 位置只在 prepare 驗，restore 本身不驗；`..foo` 目錄名誤判 repo 外跳過 gitignore 檢查；manifest 無簽名，hash 只防意外損壞。

## B3 只數文件不驗授權路徑 —— ⚠️ 部分修（默認已收緊，baseline 洞仍在）

已修（紀律 1 達標）：`prepareWriteRoleGuard`（verify:244-249）不傳 `allowedPaths` 且未顯式 `allowAnyPath:true` 直接拒跑，不再默認跳過；傳 `[]` 全判 unauthorized。這正是紀律 1 要求的「缺參拒跑、放寬顯式」。

殘留：baseline 文件本輪再被改完全不可見——只按路徑排除不比內容，worker 可任意改寫 baseline 文件不計 cap、不觸白名單；allowedPaths 精確字串匹配，`./src/a.ts` 與 `src/a.ts`、Windows 大小寫不等價。

## B4 多輪 clean-tree —— ✅ 已修（代碼層，維持）

baseline 快照還原成立，測試斷言 Round 2 違規後 Round 1 內容存活。殘留：reset/clean 任一失敗不還原 baseline（半 revert）；protected 快照在 reset 前還原，tracked 的 protected 文件會被 `reset --hard` 覆蓋（測試用 gitignored 路徑測不出）。

## B5 生產者義務/如實性 —— ⚠️ 部分修（紀律 4 修了兩份文件）

已修：STATE「Phase 3 Producer Obligations」8 條登記完整；REQUIREMENTS Traceability 表 LOOP-01..06 改「Library-only; Phase 3 wiring pending」；PROJECT 新增 Constraints「Fail-Closed & No Additive-Bypass Discipline」，明定未接線須標 library-only。

未修：REQUIREMENTS 正文 checkbox 仍 `[x]` 無 caveat，與 Traceability 自相矛盾；ROADMAP Phase 2 仍 `[x] completed`、Progress「Complete」無 caveat；STATE Current Position 仍「COMPLETE」無限定；Phase 2 SUMMARY/VERIFICATION/REVIEW 未回填（requirements-completed、7/7 passed、clean 原封不動）；PROJECT Active 五項仍全 `[ ]` stale。unchecked/public API 仍只有「待定義」登記，政策未定。

## WARNING 處置

- **W1 部分修**：fixer cap 口徑一致（去重、合併 committed/staged/untracked、排除 baseline）；rename 只計 1、gitignored 文件改動不計、stall 口徑與收斂口徑不一致。
- **W2 未修**：`retryFailedStep`（loop:336-355）targetStep 由呼叫方任意傳，可跳過失敗步驟；state 不記錄失敗步驟；不清 failureReason。loop 本輪未動。
- **W3 未修**：duplicate id 重複計數、backlog 同批雙進、verify+LLM 雙計，`evaluateRound` 不去重。contract 本輪未動。連續四輪繞開。
- **W4 未修**：全量 `reset --hard`+`clean -fd` 無 lock，用戶並發編輯可被抹；quoted/unicode 路徑未解（porcelain 未用 `-z`），誤判 unauthorized 觸發 revert。
- **W5 ✅ 已修**：`runVerifyCommands` 空/全空白命令默認 `passed:false, skipped:true` + critical finding，僅顯式 `allowEmpty:true` 才通過。紀律 1 達標。殘留：總時無上限、shell:true、baseline 同權重。
- **W6 部分修**：`loadDispatchState` 驗 version/state 白名單/三個計數下限/四個陣列；不驗 mode、retryCount、recurrenceMap 形狀等；save 無 lock/CAS，併發後寫全覆蓋；load 回 null 不分不存在與損壞。
- **W7 部分修**：REQUIREMENTS Traceability、PROJECT Constraints 已修；ROADMAP/STATE 宣稱/SUMMARY 未同步（見 B5）。
- **W8 部分**：測試仍 import built cjs 不驗新鮮度（本輪 cjs 較新，但忘 build 時舊產物照樣全綠）；缺 hash=null、extraProtectedPaths traversal、quoted 路徑、baseline 再改、duplicate 計數、retry 錯 target 等覆蓋。

## 按新紀律衡量（AGENTS.md 第 6 節）

1. **Fail-Closed 優先於可選參數**：B3、W5 達標（缺參拒跑、放寬顯式）；B2 的 extraProtectedPaths/snapshotDir 仍可選且驗證不一致，未全達標。
2. **修漏洞必須收緊**：本輪首次出現真收緊（改默認行為），不再只是加功能加登記；但 W2/W3/W4 整條未動，收緊只覆蓋 verify 文件。
3. **自寫解析必帶校驗與失敗測試**：traversal/hash 主路徑達標；hash=null 繞過、extraProtectedPaths 穿越、部分還原未達標，失敗測試缺這三場景。
4. **狀態標記如實**：REQUIREMENTS Traceability 與 PROJECT 達標；正文 checkbox、ROADMAP、STATE 宣稱、SUMMARY 未達標。

判定：**不再是純加法繞行，但收緊不完整——挑了 verify 一個文件收緊，loop/contract 與三份文件原封不動。**

## 總評

**B1、B4、W5 已修；B2、B3、B5 部分修；W2、W3、W4 未修。** Phase 3 可進 plan-phase 接線，plan must-haves 須自帶：(1) B2 hash=null 與 extraProtectedPaths 路徑驗證、restore 全量預驗；(2) W3 evaluate 前去重、W2 綁定失敗步驟、W4 porcelain `-z` 與 revert 前 lock/確認；(3) baseline 文件內容比對；(4) unchecked/public API 具體政策；(5) ROADMAP/STATE/SUMMARY/REQUIREMENTS 正文同步 library-only caveat。只按 STATE Pending + REQUIREMENTS Traceability 進場可以，只按 SUMMARY/ROADMAP 的 Complete 進場仍會被蒙。 ⚠️
