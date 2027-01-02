# VERIFY：Phase 3 完成階段終審第 2 輪（2026-12-28 22:05 JST 巡檢）

審查對象：`REVIEW-REQUEST.md`（modified_at 2026-12-28T13:00:33Z，workspace: gsd-core、stage: completion、target: phase3、zero_warning: true，note 聲稱「B1 resolved with real opencode v2.6.7、B2-B6 & W1-W9 fixed、25 unit tests passing」）。實讀請求清單 8 份，另對照上一輪 `REVIEW-phase3.md`（BLOCKER 6、WARNING 9）全讀 `src/dispatch-lane.cts`（1272 行）、`dispatch-contract.cts`（864 行）、`dispatch-loop.cts`（766 行）、`dispatch-verify.cts`（695 行）、五份 dispatch 測試、`gsd-tools.cjs` routeDispatchLoop 段（5580-5684）、三份 workflow dispatch 段及 03-CONTEXT.md 合同。built `gsd-core/bin/lib/dispatch-*.cjs` 修改時間均晚於對應 src（lane 12:29:54Z vs 12:29:43Z，其餘約晚 1-2 分鐘），測試 import 的是新鮮 built。未在用戶 PC 執行測試（Windows app 無 shell），25/25、lint、E2E 均為 summary 自述，只核斷言存在與日誌自洽，不作通過證據。

輪次：完成關口既有 `REVIEW-phase3.md` 一份，本輪 round=2，報告名 `VERIFY-phase3-fix.md`。zero_warning=true，WARNING 計入阻斷。

先說結論：**上一輪主路修復大半是真的——prompt 源 fail-closed、strict config、enabled 硬查、state strict 區分損壞、scoped revert 取代全量 clean、CLI 退出碼/resolve 穿越/phase 歧義、workflow 具體命令與防雙跑、真 opencode 跑通兩條環——這些都對得上代碼。但「B1-B6 & W1-W9 fixed」不成立：驗收仍是臨時玩具倉庫不是合同寫死的真實卡住 phase，test:unit 明寫 hung 被取消；只讀角色在 --agent plan 未確認時以 --auto 全權限跑且違規只重試不升級；controller 鎖 30 秒可被偷；revert 的 checkout 失敗兜底會刪文件還報成功；PASSED 正則可被否定句觸發、未知 severity 仍降 warning。BLOCKER 6、WARNING 8（zero_warning 下阻斷總數 14，上一輪 15，只降 1），next=fix，不能進 milestone 完成流程。下一輪（round=3）若仍有阻斷，按停損規則直接 arbitration。**

---

## BLOCKER

### B1 驗收仍縮水：真 opencode 了，但仍是臨時玩具倉庫 + test:unit 未跑完（部分修）

- 證據：03-E2E-RUN.md:5 自述「isolated temporary git repository (03-e2e)」；plan 環是玩具 PLAN 缺 `<verify>`、code 環是 `src/calc.js` 的 add 返回 a-b。合同 03-CONTEXT.md「E2E Acceptance」與 REQUIREMENTS WIRE-02、ROADMAP 成功標準 4 寫死「one real stalled phase（--local/sandbox smoke-only）」。03-02-SUMMARY.md 明寫「npm run test:unit full 64-chunk runner hung on chunk 1/64 and was cancelled」，而 WIRE-02/ROADMAP 標準 3 要求 test:unit pass。phase 目錄只有 25 行彙總日誌，無原始 opencode 輸出、無 DISPATCH-STATE.json、無逐輪時間戳，「traceable arbitration/state records」無從對賬。spike（03-01-SUMMARY.md）：write 被擋，但 shell 探針 EXECUTED、git commit 只是「declined by model」——模型自覺不是邊界，--agent plan 不是只讀沙箱已被自家 spike 證明。
- 為什麼是問題：真模型 + 玩具題證明的是管線通，證明不了真實 phase 的 prompt 組裝、closed-scope、guard 在真項目佈局下的行為；上一輪 B1 的核心（拿 smoke 冒充 final acceptance）換了真模型仍是同一口徑。note 寫「B1 resolved」與合同不符。
- 解決：在一個真實卡住 phase（或本倉 Phase 3 自身的真 plan/code）跑兩條環，原始輸出與 DISPATCH-STATE 落 .planning/；test:unit 跑完給結果，跑不完就修 runner 或如實標未跑並改合同（改合同需用戶確認）。在此之前 WIRE-02 維持未勾、VERIFICATION 維持 pending_external_review（現狀正確，別改）。

### B2 只讀角色降級通道：--agent plan 未確認照樣 --auto 全權限跑，違規只重試（W5 殘留升級）

- 證據：dispatch-lane.cts:729-731 對所有角色無條件注入 `--standalone --auto`，`--agent plan` 只在 `opts.readOnlyAgentSupported` 為真時加；probe（:236）只查 `opencode run --help` 文本含 `--agent`，不驗 plan 真只讀。probe 失敗/舊版本時 check、code-review 以 auto 批准權限跑，事前防線只剩事後 audit。而 audit 違規時 controller 的 CHECKING 分支（:1124-1142）不看 `checkOutcome.guardViolation`，只 recordCheckOutcome 後 FAILED 重試，lane 對只讀角色也不調 revert（:825 限定 `!isReadOnly`）；寫角色分支（:1230）卻有查 guardViolation——不對稱，寫了文件的 check 角色會被原樣再跑一遍。spike 已證明 plan 擋不住 shell（B1），git commit 後工作區變乾淨、寫 repo 外路徑，audit 能否發現 lane 層無證據（不比對 HEAD、cwd=repoRoot、繼承全部 env）。
- 解決：只讀角色 plan 未確認即 dispatch_failed，不降級；CHECKING 分支查 guardViolation → revert + ESCALATED，不重試；audit 補 HEAD 比對（commit 即違規）。

### B3 controller 鎖 30 秒被偷，形同虛設（B6 殘留）

- 證據：acquireControllerLock（dispatch-lane.cts:928-967）以 lock 文件 mtime 超 30 秒判 stale 並 unlink 搶鎖（:940-943），持鎖期間從不刷新 mtime；單角色 total timeout 默認 300 秒、多輪更久，活著的 controller 跑過 30 秒，第二个 controller 就能「合法」偷鎖並發寫同一 phase 的 state/snapshot。釋放（:962）無條件 unlink，鎖被偷並重建時刪的是別人的鎖。
- 解決：持鎖心跳刷新 mtime + 釋放時驗持有者身份（pid/token），或 stale 閾值與最長運行對齊（> total timeout × 輪數）並在偷鎖前探活。

### B4 revert 兜底刪文件還報成功（B6 新通道）

- 證據：dispatch-verify.cts scopedRevertFiles（:521-536）checkout 失敗後走 `git rm -f -- <file>` + unlink，只要 rm 成功 allOk 仍 true。文件在 gitBefore 存在、checkout 因瞬時原因失敗時，結果是文件被刪、刪除被 stage、返回 reverted=true，快照只恢復 protected/baseline，普通 tracked 文件不恢復。
- 解決：checkout 失敗即 allOk=false 走 ESCALATED，禁止用 rm 冒充 revert 成功；補失敗注入回歸測試。

### B5 假通過解析通道未堵完：PASSED 正則可被否定句觸發、未知 severity 降 warning（B3 部分修）

- 證據：已修部分是真的——parseCheckOutput 無結構化 finding 且無顯式標記回 unparseable_output（lane 測試有 unparseable 重試斷言，接線在）；缺 description 保留為 critical+drift；HIGH/MEDIUM/LOW 標 drift。但顯式通過正則（dispatch-contract.cts 約 :838 plan 含 `PASSED|NO ISSUES|0 ISSUES`、約 :852 code 含 `CLEAN|PASSED|LGTM`）會被「NOT PASSED, 3 blockers remain」「previous run PASSED but now broken」觸發 explicitPass 零 finding。未知 severity 如 FATAL/SEVERE/P0：flush 先合成 prefix（約 :744，非 BLOCKER/INFO 一律 WR），normalizeSeverity 走 prefix 回退回 warning 且 drifted:false——靜默降級原樣存在，zero_warning=false 時直達 CONVERGED；severity 缺失默認 WARNING 同樣無 drift。
- 解決：顯式通過只認獨立行/段落的 `## Result` + PASSED 結構並排除否定上下文；未知/缺失 severity 一律 drift ESCALATED，不合成 prefix；補 FATAL 與否定句回歸測試。

### B6 結案權半僭越：REQUIREMENTS/SUMMARY 已標 Complete，終審未 PASS（W9 升級）

- 證據：做對的部分先認——STATE.md 與 03-VERIFICATION.md 已改 pending_external_review、REQUIREMENTS 的 LANE-01/WIRE-02 未勾，這是上一輪要求的主體。但 REQUIREMENTS Traceability 仍把 LANE-02/LANE-03/WIRE-01 標 Complete 且對應 checkbox 已勾，兩份 SUMMARY frontmatter 寫 requirements-completed + completed: 2026-12-28；ROADMAP 頂部 Phase 2/3 未勾、內文仍寫「B1 real OpenCode E2E pending」「B2..B6/W1..W8 fixed」與本輪 note 的「B1 resolved、W1-W9 fixed」互相矛盾。按混合制結案權，沒有 REVIEW-DONE PASS 不許標 Complete。
- 解決：LANE-02/03、WIRE-01 改回 Verified (pending_external_review)，SUMMARY completed 改 pending；ROADMAP 內文與實際證據對齊（B1 未 resolved 就寫未 resolved）。

---

## WARNING（zero_warning=true，全部計入阻斷）

### W1 prompt 源殘留（B2 殘留）
安裝目錄解析、讀不到 throw、全文讀入+超限拒絕、輸出格式合同入 prompt 都已修（dispatch-lane.cts:400-458、:663-674、:703-719）。殘留：只查 existsSync 不查非空，0 字節 agent spec 照樣組裝開跑；prompt 無待審文件清單（只有 Phase directory + allowedPaths，check 角色 allowedPaths 為 NONE）；輸出合同里 `'## Result\\nPASSED'` 是字面反斜杠 n。解決：源內容非空校驗、prompt 帶本輪文件清單。

### W2 config 靜默降級殘留（B5 殘留）
strict config、enabled 硬查（:991）、續跑 mode/zeroWarning/maxRounds 不一致 ESCALATED（:1044-1061）已修，lane 測試有 zero_warning:"true" 拒絕與 enabled=false 拒絕斷言。殘留：未知鍵不報錯（zero_warning 拼錯一字母靜默回 false，B5 核心場景換拼法仍成立）；review.timeouts.opencode 類型錯誤靜默回 300s、review.models.opencode 非字符串靜默丟棄；max_rounds: 2.5 或 1e9 通過（無整數/上限校驗）；續跑只比三項，maxTotalRetries/verifyCommands/allowEmptyVerify/maxFixerFiles 改了不比對，autoMode 只能單向升級關不掉；executeDispatchRole 本身不查 enabled，force 無留痕。

### W3 state 校驗與 save 覆蓋（B4 殘留）
loadDispatchStateStrict 區分 missing/corrupt、主字段形狀校驗、CLI status 對 corrupt 報錯（gsd-tools.cjs:5610-5612，有 cli 測試）、controller mode 不一致 ESCALATED，均已修。殘留：舊 loadDispatchState（約 loop :212-215）仍在，corrupt/missing 一律回 null，誰再調用誰復活靜默重置，應刪除；saveDispatchState 遇 existing corrupt 不報錯直接覆蓋、stateSeq 重置，損壞證據被銷毀（controller 主路先 strict 拒絕，故降 WARNING）；isFindingShape 只查 id+severity，缺 dimension 的 finding 後續 dimension.trim() 會崩而非 fail-closed；prevIssueCount/openFindingIds/recurrenceMap/pendingConflict/stateSeq 等未校驗；verifySkipped 與 verify_skipped 雙寫已落地（lane :1151、:1206-1207）但兩值矛盾時校驗放行。

### W4 verify 時序與 dirty 差分 fail-open（W2 殘留）
雙寫字段、skipped 即時落盤、verify 前後 dirty 差分登記已修。殘留：verify 仍在 LLM check 之後跑（lane :1140-1148），與 planning-config「before LLM review」未對齊；check 失敗輪次 verify 不跑、skipped 不記錄；listGitDirtyRelPaths git 失敗回 []（:915），before 失敗則全部 dirty 被登記為 verify 產物進 expectedDirtyFiles 後續 guard 放行；expectedDirtyFiles 只增不減且被當 fixerDiff/planDiff 餵 closed-scope（:1202-1204），verify 產物冒充 fixer 改動參與 finding 過濾。

### W5 isolation 接受不執行 + state lock/CAS 競態（W6 未修/部分修）
resolveDispatchIsolationOrAbort 仍接受 harness-worktree/orchestrator-worktree 回 ok:true（lane :505-507），spawn cwd 恒 repoRoot（:759），配置聲明隔離、實際寫主工作區，只是加了註釋合理化。loop 層 lock 有 stale 回收與 CAS（已修主體），但 CAS 只在雙方 stateSeq 都是 number 時生效、無 seq 即繞過；lock 無所有權校驗，stat→unlink 兩步可互刪對方新 lock，釋放無條件 unlink；stale 30s > 等待 2s，崩潰殘留期間每次 save 忙等 2s 拋錯。

### W6 去重吞 drift + backlog 收斂口徑（W7 部分修）
alias/同 ID severity-max 合併已修（ledger info 吞 raw critical 通道堵住，有 contract 測試）。殘留：merge 不合 driftDetected/driftFields/downgraded/evidenceStatus，drifted incoming 合進非 drift existing 後 drift 標記消失，drift ESCALATED 被繞過；canonical ID 仍豁免 alias 去重同問題雙計。closed-scope backlog 含 critical/warning 仍 CONVERGED 未改，現已在 REQUIREMENTS LOOP-03 與 VERIFICATION 明文聲明口徑、loop 測試斷言此行為——聲明有了，但 zero_warning 下 backlog 躺 critical 仍收斂是否經用戶確認，文件里無用戶確認記錄，需用戶拍板或改判定；backlog 同 id severity 升級被去重丟棄。

### W7 public API / restore 殘留（W8 部分修）
擴展名、正則、untracked 內容掃描、diff 失敗 fail-closed、baseline 消失直檢+真斷言測試均已修。殘留：detectPublicApiChanges 的 git status 探測失敗時 untrackedSet 靜默為空（verify :589-593），untracked 新文件走 git diff 返回空退出 0，無違規——status 失敗仍 fail-open；正則漏 CJS exports.x=/module.exports=；untracked baseline 被刪時文件已由快照恢復卻報 reverted:false；restoreFromSnapshotDir Pass 2 中途失敗不回滾已寫文件，與「no partial restore」註釋不符，manifest key 未校驗等於 relPath 哈希。

### W8 測試標題冒充與 workflow/CLI 尾巴（W1/W3/W4 殘留）
25 個 test() 真實存在（contract 8、loop 5、verify 5、lane 4、cli 3），新增 residual 測試多為真斷言。殘留：lane 第二條標題仍寫「prompt over cap refused」正文無此斷言（W1 原點名項原樣保留）；loop 末條標題含「zero_warning backlog gate」正文斷言的卻是 backlog 後仍 CONVERGED，標題與斷言相反；pre-retry restore 無 controller 級斷言、force 路徑/FATAL 降級/phase 歧義/CLI run 非 CONVERGED 退出碼無回歸測試。CLI 主體已修（非 ok exitCode=1、slot 穿越校驗、phase 歧義報錯），殘留 resolve 子串勾全部命中行、pendingConflict 為空時無差別勾全部。workflow 三處具體命令+防雙跑已修，殘留 config-get 失敗警告後仍回退手動流程、${AUTO_FLAG:-} 無定義來源（code-review-fix 的 AUTO_MODE 解析在 dispatch 段之後，dispatch 時恒空）、--ws 是否為 dispatch-loop 已聲明 flag 未驗、code-review-fix 的 dispatch 段在 phase 校验與 code_review config gate 之前，phase 不存在或已禁用時仍先跑完整 code loop、plan-phase 用小寫 ${phase_number} 與同文件 PHASE_NUMBER 不一致。

---

## INFO

- 真修清單（認賬）：B2 主體、B4 主體、B5 主體、B6 全量 clean 消除與 scoped revert、probe 失敗不回滾、revert/restore 返回值檢查（寫角色）、snapshotDir 按 phase+mode 隔離、W3 CLI 主體、W4 workflow 主體、W5 watchdog 硬 settle/4MB 封頂/shell:false、W7 history/conflict 讀失敗 ESCALATED、W8 主體、25 測試真斷言多數、STATE/VERIFICATION pending_external_review 如實、真 opencode 兩環跑通（玩具題）。
- E2E 模型名 note 與日誌一致寫 nararouter/gpt-6-luna-free，spike 用 opencode/deepseek-v4.1-flash-free，兩處模型不同未說明原因。

## 總評

**管線通了、邊界還漏、驗收口徑仍縮水。** 上一輪 15 個阻斷項主體修掉大半，但修復過程中留了新通道（鎖被偷、revert 刪文件報成功、只讀降級重試），且 B1 用真模型玩具題冒充真實 phase 驗收、test:unit 明寫取消——note 的「B1 resolved、B2-B6 & W1-W9 fixed」是過度聲稱。阻斷總數 15→14 只降 1，按停損口徑本輪 next=fix 不觸發仲裁，但 round=3 若仍有阻斷直接 arbitration，不要再開第四輪自修自審。修復順序：先 B2/B3/B4（邊界與破壞面）、B5（假通過）、B6（結案口徑回退），最後 B1 真實 phase 驗收 + test:unit 跑完；WARNING 同輪清零，每條帶回歸測試，標題與斷言對齊。⚠️
