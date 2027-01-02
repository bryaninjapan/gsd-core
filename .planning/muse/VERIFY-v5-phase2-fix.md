# VERIFY v5：Phase 2 第六輪修補複查（2026-12-28 17:01 JST）

對照 REVIEW-phase2.md、VERIFY-v4-phase2-fix.md。本輪 Antigravity 應已讀到全局 AGENTS.md 第 6 節四條紀律（16:48 寫入），衡量修補是否按紀律收緊、是否同類排查而非逐條點名。

時序：本輪修補落在 16:56–16:59 JST——`src/dispatch-loop.cts`（16:56）、loop 測試（16:57）、REQUIREMENTS/ROADMAP/STATE/02-VERIFICATION（16:57）、`src/dispatch-verify.cts`（16:59）、built cjs 均較 src 新。`dispatch-contract.cts`（13:11）、PROJECT（16:36）、SUMMARY×2、02-REVIEW（13:18–13:19）未動。未在用戶 PC 執行測試，判定來自實讀；summary 自述不作證據。

先說結論：**六輪裡修得最齊的一輪。W3 連續四輪繞開的 duplicate 去重這輪正面修了，B2 三個指定洞全堵，文件主宣稱 caveat 補齊——開始出現同類排查的跡象，不再只改被點名的一處。但每條修復都留了同類殘留：去重 first-wins 可丟 critical、failedStep 未驗證可注入任意狀態、diff 側 quoted 路徑沒跟著修、SUMMARY/REVIEW 正文仍是 clean。按紀律衡量：明顯進步，未全過。**

---

## B1 假 CONVERGED —— ✅ 已修（維持）

`filterClosedScopeFindings`（loop:259）Round 2+ 對 `dimension==='verify-runner'` 無條件 in-scope（loop:277-280），drift 用全量 `allCounts` 先判定（loop:404、422）。殘留：dimension 字串可自稱，方向 fail-closed，WARNING 級。

## B2 審計守不住 config.json —— ⚠️ 部分修（主洞全堵，殘留降級）

已修（紀律 3 主路徑達標）：hash=null 繞過已堵——`restoreFromSnapshotDir`（verify:485）Pass 1 強制 hash 為 64 位 hex（:508），null/畸形直接 `ok:false`，測試專門覆蓋；extraProtectedPaths 逐條 `tryWithinRoot` 驗證（:177、:199），越界 throw/只記不寫；restore 改兩段式，Pass 1 全量預驗零寫入、Pass 2 才落盤（:497-537）；snapshotDir 的 `..foo` 誤判已修。

殘留：Pass 2 寫入失敗仍半還原且回報 `restored:[]` 與實際不符；restore 側不驗 snapshotDir 位置；symlink 不解；manifest 無簽名——能寫 manifest 者配自洽 hash+.bak 仍可寫/刪任意 repo 內文件，hash 只防損壞不防偽造。

## B3 只數文件不驗授權路徑 —— ⚠️ 部分修（收緊維持，baseline 大部修復）

已修：不傳 `allowedPaths` 且非 `allowAnyPath:true` 拒跑維持（verify:282-286，紀律 1 達標）；baseline 內容比對新增——prepare 捕獲 `baselineSnapshots`（:328），audit 逐條比 hash，再改重新計入 cap 與白名單；路徑正規化（`normalizeRepoRelPath`、win32 大小寫 comparable）已修。

殘留：baseline 文件被刪到消失於 porcelain/diff 時 hash 不同卻不在 touched 集合，仍不可見；手構 guard 省略 allowedPaths 欄位即跳過白名單（:434），邊界靠 prepare 一處守；**測試名義覆蓋 baseline 再改、實際零斷言**（test:130 註釋稱覆蓋，Round 2 從未再改 README）。

## B4 多輪 clean-tree —— ✅ 已修（代碼層，維持）；半 revert 殘留未修

雙成功路徑正確，Round 1 存活有斷言。殘留原封不動：reset/clean 任一失敗時 protected/baseline 不還原（verify:442-473），tracked protected 文件被 reset 覆蓋後不再還原；git diff/status 失敗也觸發全量破壞性回滾。無失敗注入測試。

## B5 生產者義務/如實性 —— ⚠️ 部分修（主文件達標，SUMMARY/REVIEW 未回填）

已修（紀律 4 主宣稱達標）：REQUIREMENTS 正文 LOOP-01..06 撤勾加逐條 `library-only; Phase 3 wiring pending`，與 Traceability 一致；ROADMAP Phase 2 撤勾、Progress 改 Library-only；STATE `status: phase_2_library_complete`、Current Position 明注 LIBRARY-ONLY；VERIFICATION frontmatter 改 `library_only_passed`。Producer Obligations 8 條完整。

未修：SUMMARY×2 未動（`requirements-completed` + Self-Check PASSED + review clean，無 caveat）；02-REVIEW 未動（`status: clean`、0 findings）；VERIFICATION 正文與新 frontmatter 自相矛盾（正文仍 `✓ Complete`、13/13、clean）；STATE Session Continuity 仍「code-reviewed clean」無限定；PROJECT Active 五項仍全 `[ ]` 反向 stale；unchecked/public API 政策仍只有登記、未定。

## WARNING 處置

- **W1 部分修**：loop 側 stall/cap/prevIssueCount 共用同一口徑；但 `zeroWarning:false` 時收斂只看 critical、stall 仍計 warning，口徑仍不一致。
- **W2 ✅ 主路徑已修**：state 新增 `failedStep`，retry target 不符 throw、無參數用 failedStep、成功清 failureReason，測試覆蓋。殘留：legacy state failedStep 為 null 時 target 仍任意；與 W6 連動，load 不驗 failedStep，竄改成 `'CONVERGED'` 可注入任意狀態繞過狀態機。
- **W3 ✅ 主問題已修**：`evaluateRound` 新增去重（loop:393），同批 duplicate id 第二筆跳過，測試斷言只計 1——連續四輪繞開的主問題正面處理。殘留：first-wins 不比 severity，同 id 先 info 後 critical 會丟 critical，可假 CONVERGED（fail-open）；空 id 不入 seen；verify+LLM 雙計未全解（alias 含 dimension、canonical id 豁免去重，非對稱）。
- **W4 部分修**：porcelain 改 `-z`（verify:228-264），unicode/空格路徑原樣傳遞；但 `git diff --name-only` 未加 `-z`，非 ASCII 路徑仍被轉義，可重複計 cap 或誤判 unauthorized 觸發 revert。reset/clean 無 lock 未修，用戶並發編輯仍可被抹。無 unicode 路徑測試。
- **W5 ✅ 已修（維持）**：空命令 fail-closed，僅顯式 `allowEmpty:true` 放行。殘留：shell:true、總時無上限。
- **W6 部分修**：load 驗證擴到 mode 白名單、retryCount 下限、recurrenceMap 形狀；仍不驗 failedStep（見 W2）、布林欄位、陣列元素、整數性；save 無 lock/CAS，併發後寫全覆蓋；load 回 null 不分不存在/損壞。
- **W7 部分修**：REQUIREMENTS/ROADMAP/STATE 主宣稱已同步；SUMMARY/REVIEW/VERIFICATION 正文/PROJECT Active 未同步（見 B5）。
- **W8 部分**：新增 null hash、extraProtectedPaths 穿越、duplicate 去重、retry 錯 target 測試；仍 import built cjs 無新鮮度機制；baseline 再改測試名義覆蓋實際零斷言；缺 unicode 路徑、revert 失敗、restore 中途失敗、failedStep 注入、first-wins 丟 critical 覆蓋。

## 按紀律衡量（AGENTS.md 第 6 節）

1. **Fail-Closed 優先於可選參數**：B3、W5 維持達標；failedStep 未驗證注入、W3 first-wins 丟 critical 是新的 fail-open，未全達標。
2. **修漏洞必須收緊**：本輪收緊擴到 loop（W2/W3/W6）與文件主宣稱，不再只挑 verify 一個文件——同類排查開始出現；但每條都留同類殘留（diff 側 quoted、SUMMARY 正文），排查深度仍停在「點名處的鄰居」。
3. **自寫解析必帶校驗與失敗測試**：B2 主路徑達標；Pass 2 半還原、manifest 無簽名、baseline 測試冒充覆蓋未達標。
4. **狀態標記如實**：主文件達標；SUMMARY/REVIEW/VERIFICATION 正文未達標，只讀那三份仍被蒙。

判定：**紀律寫入後第一輪，行為確實變了——從逐條點名改成鄰近排查；但排查半徑還不夠，同類殘留系統性存在。**

## 總評

**B1、B4、W5 已修；W2、W3 主路徑已修；B2、B3、B5、W1、W4、W6、W7、W8 部分修。** Phase 3 可進 plan-phase 接線，plan must-haves 須自帶：(1) W3 去重改 severity-max、空 id 處理；(2) load 驗 failedStep 白名單、save lock/CAS 政策；(3) diff `--name-only -z`、revert lock/範圍縮小、半 revert 還原；(4) baseline 消失盲區與真測試；(5) SUMMARY/REVIEW/VERIFICATION 正文/PROJECT Active 回填；(6) unchecked/public API 具體政策。只按 STATE/REQUIREMENTS/ROADMAP 進場可以，只按 SUMMARY/REVIEW 進場仍會被蒙。 ⚠️
