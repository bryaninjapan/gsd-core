# REVIEW：Phase 3 思路邊角審查（2026-12-28 17:09 JST）

審查對象：Antigravity 向用戶轉述的 Phase 3 四點思路（讀寫權限隔離、超時監控與重試、遺留策略拍板、接入與驗收），對照 `.planning` 實際文件與 VERIFY-v5 殘留清單。

時序與文件事實：`.planning/phases/` 只有 Phase 1、Phase 2 兩個目錄，**Phase 3 目錄、CONTEXT、PLAN 均不存在**；ROADMAP/REQUIREMENTS/STATE Phase 3 段最後更新 16:57 JST（STATE `last_updated` 07:58Z），config.json 未含 `dispatch_loop`。轉述中的「90 秒」「DispatchLaneAdapter」「沙盒/測試分支」在 `.planning` 全文搜索零命中——這四點是對話層思路，尚未落盤成合同。以下判定以轉述為審查對象、文件為對照基準；思路未寫進 plan 前，任何「推薦」都不構成約束。

先說結論：**方向對，邊角沒做完。四點主路都對（只讀審查、idle watchdog、fail 不當 pass、opt-in 開關），但每點都停在主路：只讀如何強制未證、90 秒只有 idle 沒有總時長、verify_commands 為空的推薦與剛修好的 fail-closed 正面衝突、驗收範圍比 ROADMAP 縮水。Phase 2 殘留（W3 severity-max、failedStep 白名單、lock/CAS、baseline 真測試、SUMMARY 回填）四點裡一條沒提。** 這正是 v5 的模式延續：主路想過了，邊角留給接線時爆。

---

## 轉述與文件對照

| 轉述 | 文件依據 | 一致性 |
|---|---|---|
| 審查只讀、修補只改點名文件 ≤5、超了全撤 | LANE-01 read-only/write roles；LOOP-06 `max_fixer_files` 預設 5、diff audit revert + ESCALATED；STATE per-round diff cap | 主體一致；「只准改點名文件」文件寫的是 evidence files + direct internal call-sites，call-sites 推導未定義 |
| 90 秒無輸出殺進程、每輪重試 ≤2、失敗不當通過 | LANE-02 idle watchdog + `max_total_retries` 預設 2 統一預算 + `dispatch_failed` | 90 秒數字文件無；「2 次」是重試次數還是總嘗試數，文件未定（W6 殘留） |
| verify_commands 為空不報錯、記錄跳過 | 配置表預設 `[]`；STATE 義務「rejecting/warning when `skipped: true` if required」 | **衝突**：文件留的是待定義務，轉述直接拍板放行，且與 W5 已修的 fail-closed 相反 |
| unchecked 在 zero_warning 下算不通過 | LOOP-03 zero_warning 計 pre-downgrade severity；STATE「define concrete policies for unchecked」 | 部分一致；非 zero_warning 模式、unchecked 本身政策仍未定 |
| `dispatch_loop.enabled: true` 才走自動循環 | 配置表 `enabled` 預設 `false`；WIRE-02 opt-in hooks | 一致，預設關是對的 |
| DispatchLaneAdapter 插座換將 | 文件是複用 `resolveLanePlan`+`applyPromptOverride`+`runLane`（LANE-01），v2 才加 Hermes（LANE-04） | **轉述外新增**：新抽象層文件無，邊界未定義 |
| 真實卡住 phase 沙盒跑通閉環留日誌 | ROADMAP 成功標準 4：一個真實卡住 phase，`plan-check ↔ revise` **和** `code-review ↔ code-fixer` 兩條環 ≤3 輪；WIRE-02 E2E log 在 `.planning/` | **縮水**：轉述變一條環 + 沙盒分支，與「真實 phase」互相矛盾 |

## 逐點判定

### 1. 讀寫權限隔離 —— ⚠️ 方向對，強制手段未證

- **只讀靠什麼強制沒說清。** LANE-01 原文是「verified via spike for read-only agent variant such as `--agent plan`」——spike 還沒做，`--agent plan` 是否真只讀（能否寫文件、跑 shell、改 git）未驗。若只靠 prompt 約束，就是紀律 1 明禁的「靠自覺替代校驗」。邊角解法必須寫進 plan：spike 先驗只讀變體的實際能力；驗不過就退到事後審計——審查角色也走 clean-tree 前置 + post-round diff audit，改了就 revert + `dispatch_failed`/ESCALATED。轉述只給修補模式配了審計，審查模式改文件誰發現、怎麼處置，隻字未提。
- **5 文件上限口徑只定了一半。** STATE 已定 per-round diff cap（`roundNewOrChanged.length`），但：新建測試文件算不算、rename 算 1 還是 2、生成文件/lockfile 算不算、revise 角色改 PLAN.md 是否同受 5 上限（plan 修補通常只改 1–2 份，與 code-fixer 同 cap 是否合理）、worker 自己 commit 後 diff 還數不數得出來——全未定。baseline 消失盲區（v5 B3 殘留）在接線後會直接變成 cap 漏計。
- **「超了全部撤銷」繼承 v5 殘留。** 半 revert（reset/clean 失敗不還原 protected）、無 lock 用戶並發編輯被抹、diff 側 quoted 路徑未修——四點全未提。接線後 revert 從 library 變成真實破壞面，這三條必須進 must-haves，不能再拖。

### 2. 超時監控與重試 —— ⚠️ idle 有了，總時長與預算語義缺

- **只有 idle、沒有總時長。** 90 秒無輸出殺進程擋假死，擋不住「一直有輸出但永遠不結束」（模型刷屏、死循環工具調用）。LANE-02 也只寫 idle。必須加 per-dispatch 總時長上限（與 `verify_timeout_ms=120000` 同級配置），且心跳口徑寫死：stdout 字節增長還是 log 文件增長、緩衝導致假 idle 誤殺怎麼辦、Windows 殺進程樹（子進程殘留）怎麼處理。
- **重試預算語義未定（W6 原樣帶入）。** 「最多重試 2 次」= 共 3 次嘗試還是共 2 次？lane 內部重試與 loop 重試共用 `max_total_retries` 時誰扣賬、retryCount 何時重置（不重置 = lifetime 預算）、failedStep 未驗證可注入（v5 W2/W6 殘留）——接線後 state 文件是真實攻擊面/損壞面，load 白名單 + save lock/CAS 必須在 Phase 3 內定，四點未提。
- **寫角色被殺後的半成品狀態未提。** 修補跑到一半被 idle-kill，工作區留半改文件；重試前必須先 audit/restore 到 git_before 再重派，否則第二 attempt 在污染基線上跑、cap 與白名單全失真。這是接線特有的邊角，library 層不存在，思路裡也沒有。
- 做對的：`dispatch_failed` 不當零問題通過，與 CONT-02 一致；partial output 判失敗的映射義務 STATE 已登記。

### 3. 遺留策略拍板 —— ❌ 一條與紀律衝突，一條只定一半

- **verify_commands 為空「不報錯記錄跳過」是 fail-open 回退，BLOCKER。** W5 剛在 Phase 2 修成空命令 fail-closed、僅顯式 `allowEmpty:true` 放行；轉述推薦在接線層把它改回默認跳過，等於把修好的洞在上一層重新打開，直接違反 AGENTS.md 第 6 節紀律 1。正確口徑：`enabled:true` 且 verify_commands 為空 = 配置錯誤拒跑或 ESCALATED，除非用戶顯式配置 `allow_empty_verify:true`（文檔型項目自己聲明跳過，留痕）。「記錄一下繼續」不是留痕，是把沒驗證包裝成已處理——與 B5 假 Complete 同病。
- **unchecked 只定了 zero_warning 一半。** 非 zero_warning 模式下無證據 finding 怎麼計、unchecked 的 critical 是否擋 CONVERGED、與 CONT-03 downgrade 如何疊加（先 downgrade 再計 pre-downgrade？）、空 id 與 W3 first-wins 丟 critical 的交互——全未定。STATE 義務原文是「define and enforce concrete policies」，轉述只答了四分之一。public API 邊界政策（LOOP-06「no unrequested public API signature changes」如何機械判定）同樣未提。

### 4. 接入與驗收 —— ⚠️ 開關對，adapter 多餘，驗收縮水

- **enabled 預設 false 是對的**，但邊角未定：config 類型錯誤（`enabled:"yes"`）、未知 key、config-schema 註冊前舊版本讀到新 key 的行為——WIRE-01 註冊清單文件已列全，plan 照單執行即可，思路未提不算缺口，plan 漏了才算。
- **DispatchLaneAdapter 是轉述外新增抽象，邊界未定義。** 文件路線是複用既有 `review-lane-runner` 三件套，Hermes 明確排 v2。現在包一層「插座」要回答：接口簽名是什麼、錯誤分類（timeout/idle/empty/stubbed）誰映射、只讀/寫角色能力如何聲明。答不出就是為換將預付複雜度，且與 LANE-01「reusing」原文衝突。建議：Phase 3 不做 adapter，按文件複用 runner；真要換第二條 lane 時再抽。
- **驗收標準縮水且自相矛盾，BLOCKER。** ROADMAP 要求兩條環（plan-check↔revise 和 code-review↔code-fixer）在真實卡住 phase 跑通；轉述變「一條環 + 沙盒/測試分支」。沙盒跑通證明不了真實 phase 的 prompt 組裝、closed-scope、仲裁記錄；只跑一條環，另一條的接線就是未驗證交付。日誌格式/位置（WIRE-02 要求 recorded E2E run log in `.planning/`）、CONVERGED 與 ESCALATED 哪種算驗收通過、仲裁記錄可追溯的判定方法——都需寫死，否則驗收又是自評 clean。

## 邊角缺口清單

### BLOCKER（進 plan 前必須寫死）

- **P3-B1 只讀強制未證**：`--agent plan` spike 未做，審查角色改文件的發現與處置路徑不存在。解法：plan 第一個 task 做只讀能力 spike（寫文件/shell/git 三探針），驗不過則審查角色同走 clean-tree + diff audit + revert。
- **P3-B2 verify_commands 為空放行**：與 W5 fail-closed 及紀律 1 衝突。解法：enabled 且空命令拒跑，顯式 `allow_empty_verify` 才跳過並在 state/日誌留痕。
- **P3-B3 寫角色中斷的半成品與重試冪等**：idle-kill/超時後工作區污染、重試基線、預算扣賬語義全未定。解法：重試前強制 audit/restore；`max_total_retries` 語義（總嘗試數）與重置時點寫死；failedStep load 白名單。
- **P3-B4 驗收縮水**：一條環 + 沙盒 ≠ ROADMAP 兩條環 + 真實 phase。解法：按 ROADMAP 原文驗收，沙盒只作 smoke；日誌位置/格式與通過判定寫進 plan must-haves。

### WARNING（plan 內定義，不擋 plan-phase）

- **P3-W1** 無 per-dispatch 總時長上限；心跳口徑、誤殺、Windows 進程樹未定。
- **P3-W2** 5 文件 cap 口徑：新建/rename/生成文件/revise 角色/worker commit 未定；baseline 消失盲區與真斷言測試（v5 殘留）未提。
- **P3-W3** revert 破壞面殘留：半 revert、無 lock、diff quoted 路徑（v5 W4/B4）未進思路。
- **P3-W4** unchecked 非 zero_warning 政策、public API 機械判定未定；W3 severity-max 去重未提。
- **P3-W5** DispatchLaneAdapter 與文件複用路線衝突，建議砍掉或給出接口合同。
- **P3-W6** SUMMARY/REVIEW/VERIFICATION 正文回填（v5 B5 殘留）未排期；Phase 3 開工前不回填，舊假 clean 會繼續污染驗收判斷。

### INFO

- 90 秒 idle 數字本身合理，但應做成配置（與 verify_timeout_ms 同表），不同模型首 token 延遲差異大。
- STATE Producer Obligations 8 條是現成 must-haves 清單，plan 應逐條映射到 task，不要另起爐灶。

## 總評

**思路主路合格，邊角不及格——和 Phase 2 六輪是同一個病：想過主路，沒想邊角。** 可以進 plan-phase，但 plan must-haves 必須自帶：P3-B1 只讀 spike + 審查審計兜底、P3-B2 空命令 fail-closed 不回退、P3-B3 中斷恢復 + 預算語義 + failedStep 白名單、P3-B4 按 ROADMAP 兩條環真實驗收，外加 v5 殘留六條（W3 severity-max、lock/CAS、diff `-z`、baseline 真測試、SUMMARY 回填、unchecked/public API 政策）逐條映射。寫不進 plan，這些就會在接線後以真實事故的形式回來——接線意味著真進程、真文件、真並發，邊角不再是理論問題。 ⚠️
