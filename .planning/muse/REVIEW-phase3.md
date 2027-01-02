# REVIEW：Phase 3 完成階段終審（2026-12-28 19:28 JST 巡檢）

審查對象：`REVIEW-REQUEST.md`（workspace: gsd-core、stage: completion、target: phase3、zero_warning: true，note 聲稱 commit 8699db968 on my-feature）。按請求清單實讀 24 份文件（03-CONTEXT/01-PLAN/02-PLAN/01-SUMMARY/02-SUMMARY/03-REVIEW/03-VERIFICATION/03-E2E-RUN、src 五份、gsd-tools.cjs、config-schema.manifest.json、三份 workflow、五份 dispatch 測試），另對照 REVIEW-phase3-plan.md（P3-B1..B4/W1..W6）、VERIFY-v5-phase2-fix.md 殘留，以及 .planning/STATE.md、REQUIREMENTS.md、ROADMAP.md、planning-config.md、CLI-SURFACE-MANIFEST.json。built `gsd-core/bin/lib/dispatch-*.cjs` 修改時間均晚於對應 src（09:32–09:33Z vs 09:04–09:32Z），測試 import 的是新鮮 built。未在用戶 PC 執行測試（Windows app 無 shell），21/21、lint、CI 均為 summary 自述，不作證據。

輪次：.planning/muse/ 既有 `REVIEW-phase3-plan.md` 是規劃關口對象（phase3-plan），完成關口 target=phase3 無既有報告，本輪 round=1，報告名 `REVIEW-phase3.md`。zero_warning=true，WARNING 計入阻斷。

先說結論：**接線主路真的落地了（CLI/schema/workflow 註冊、watchdog、guard、03-REVIEW 的 CR-01..04 主路徑修復都在代碼裡），但完成宣稱不成立。驗收用的是臨時倉庫 + opencode shim，不是合同寫死的真實卡住 phase + 真 opencode；prompt 在真實項目裡組裝出來基本是空的；解析不出 finding 就直接 CONVERGED；state/config 損壞或類型錯誤時靜默重置/降級。VERIFICATION 的「5/5 passed」、STATE 的「COMPLETE / code-reviewed clean」是假結論。BLOCKER 6、WARNING 9（zero_warning 下全阻斷），next=fix，不能進 milestone 完成流程。**

---

## BLOCKER

### B1 驗收造假口徑：shim 臨時倉庫冒充真實 phase E2E，spike 從未做（P3-B4、P3-B1 未兌現）

- 證據：03-CONTEXT.md:46、03-02-PLAN.md:28,97,101 寫死「both loops on a real stalled phase，sandbox smoke-only」；03-E2E-RUN.md:5-6 自述是 isolated temporary git repository + PATH-injected `opencode.cmd` shim，opencode 本體 `OPENCODE_NOT_INSTALLED`。03-01-SUMMARY.md:37-38 spike 結果同樣是未安裝，`--agent plan` 能否擋寫文件/shell/git 從未探針驗證，probe 代碼（dispatch-lane.cts:145-171）也只查 `agent list` 輸出含 plan 字樣，不做三探針。03-VERIFICATION.md:5,11,25 卻判 5/5 passed，STATE.md 判 COMPLETE / code-reviewed clean / Pending None，REQUIREMENTS.md:84-88 五項全 Complete。
- 為什麼是問題：這正是 P3-B4 警告的縮水驗收，且比縮水更進一步——shim 按預設劇本回話，證明不了真模型 prompt 組裝、輸出格式、只讀能力、closed-scope 在真實 phase 的行為。把 smoke 寫成 passed，後面所有「已驗證」判斷都被污染。
- 解決：裝真 opencode，在一個真實卡住 phase 跑兩條環（或乾淨 ESCALATED + 仲裁記錄），日誌落 .planning/；spike 三探針（寫文件/shell/git）結果落 SUMMARY。在此之前 VERIFICATION 改 `status: smoke_passed_e2e_pending`、STATE/REQUIREMENTS 撤 Complete、LANE-01/WIRE-02 標 pending。

### B2 prompt 組裝在真實項目裡是空的，且靜默截斷

- 證據：dispatch-lane.cts:324-325 從 `repoRoot/agents/gsd-*.md` 與 `repoRoot/gsd-core/references/revision-loop.md` 讀 prompt 源，readBounded（:316-323）讀不到就回空字串、無任何警告；:55,319 每份源截斷 32768 bytes（本倉 agents/gsd-plan-checker.md 本體 49019 bytes，源倉裡也被腰斬）。CLI 把 repoRoot 設為用戶項目 cwd（gsd-tools.cjs routeDispatchLoop run 分支），真實項目根目錄沒有 agents/ 與 gsd-core/references/，組裝結果只剩「Role + Phase directory + Open Findings」——沒有 plan/code 內容清單、沒有輸出格式合同、沒有 allowedPaths 說明。E2E 臨時倉庫同樣沒有這兩份源，shim 不看 prompt 所以沒暴露。
- 為什麼是問題：真 opencode 拿到的是殘缺指令，輸出格式全靠猜；猜錯格式就觸發 B3 的假 CONVERGED。LANE-01「assembling prompts from gsd-core/agents/gsd-*.md」在安裝佈局下不成立。
- 解決：prompt 源從安裝目錄（gsd-tools 所在 install root）解析而非 repoRoot；讀不到必須 dispatch_failed 而非空 prompt；截斷改為按節選取或明確報錯；prompt 內寫死輸出格式（## Issues 字段 / ### CR-NN）與本輪文件清單、allowedPaths。

### B3 解析不出 finding = CONVERGED（假通過主通道）

- 證據：mapLaneOutcomeToDispatchStatus（dispatch-contract.cts:272-350）只擋 stubbed/timeout/非零/空輸出，非空亂文回 ok。parsePlanIssuesToFindings（:739-817）只認 `## Issues` 段、無 description 的條目直接丟棄（flush 內 `if (!desc.trim()) return`）、未知 severity（如 FATAL）降為 warning；parseCurrentReviewFindings（:469-519）只認 `### CR|BL|WR|IN-NN` 標題。controller（dispatch-lane.cts:825-866）拿到解析結果直接 evaluateRound，零 finding 且 verify 通過即 CONVERGED（dispatch-loop.cts evaluateRound isConverged 分支），全程沒有「輸出可解析」或「明確 PASSED 標記」的校驗。
- 為什麼是問題：模型回一段散文、格式漂移、或 BLOCKER 條目缺 description，系統都判零問題通過。這是紀律 1 的反面：沒驗證包裝成已通過。B2 使這個通道在真實項目裡概率很高。
- 解決：check 角色輸出必須含可解析結構或顯式 PASSED/零問題標記，否則 dispatch_failed（reason: unparseable_output）走重試預算；無 description 條目保留為 critical drift finding 而非丟棄；未知 severity 觸發 drift ESCALATED 而非降 warning。

### B4 state 損壞/不匹配靜默重置，歷史與預算一筆勾銷

- 證據：loadDispatchState（dispatch-loop.cts:139-173）所有失敗（文件損壞、JSON 壞、字段不合）一律回 null，且不驗 zeroWarning/autoMode 布林、iteration 整數性、findings 元素形狀、expectedDirtyFiles/verifySkipped 類型；controller（dispatch-lane.cts:767-779）`loadDispatchState(...) ?? createInitialLoopState(...)`，損壞即新開一局，round/retry/conflict/backlog 全清零；state.mode 與本次 --kind 不一致也不攔（plan-check 的 state 可被 code-review 繼續跑，evaluateRound 用 state.mode 做 closed-scope、controller 用 opts.mode 選角色，口徑分裂）。CLI status 對損壞 state 回 `ok:true, found:false`（gsd-tools.cjs:5603-5607），掩蓋損壞。
- 為什麼是問題：寫壞一次 state 就能繞過 stall/cap/conflict 全部停損，回到 Phase 2 前的無限循環；status 還幫忙把損壞說成不存在。
- 解決：區分不存在/損壞/不匹配：損壞或 mode 不匹配 fail-closed ESCALATED 並保留原文件供仲裁；load 補齊字段形狀校驗；status 對損壞回 ok:false + 原因。

### B5 enabled 開關在執行層不存在，config 錯誤靜默降級

- 證據：readDispatchLoopConfig（dispatch-lane.cts:106-142）loadConfig 拋錯就 raw={} 全默認；類型錯誤靜默回退（zero_warning:"true" 字串 → false，max_rounds 字串 → 3，verify_commands 非陣列 → []）。runDispatchLoopController（:747 起）從不檢查 cfg.enabled，CLI run 也不查（gsd-tools.cjs:5636-5653）——workflow 層的 opt-in 只是散文約定，直接跑 CLI 或 workflow 誤判都能在 enabled:false 時執行寫角色。續跑時已有 state 的 maxRounds/zeroWarning/autoMode 凍結，config 改了、--auto 加了都不生效（:767-779 只在建初始 state 時讀）。
- 為什麼是問題：zero_warning 被一個引號靜默關掉、enabled=false 仍可派工寫文件，都是安全邊界靠自覺。用戶以為改了 config，其實舊 state 還在用舊口徑。
- 解決：controller 入口硬查 enabled（CLI 直跑需顯式 --force 並留痕）；config 類型錯誤 fail-closed 報錯而非回退；續跑時校驗 state 口徑與當前 config 一致，不一致 ESCALATED 待仲裁。

### B6 revert/restore 失敗被吞，破壞面無鎖

- 證據：CR-01/CR-04 的修復調 revertWriteRoleGuard 但不看返回值（dispatch-lane.cts:663,677），revert 失敗仍回 touchedFiles:[]，controller 在污染基線上重試或帶著未授權 export 進 ESCALATED。FAILED 續跑的 restoreFromSnapshotDir 返回值同樣被丟棄（:792）。auditWriteRoleRound 違規時 `git reset --hard gitBefore` + `git clean -fd`（dispatch-verify.cts:447-452）抹掉全部未追蹤文件與期間的並發 commit，無 lock；git diff/status 本身失敗也觸發這套全量回滾（:388-403 把失敗記成 violation 後照樣 revert）。snapshotDir 是全項目共用固定路徑 `.planning/.dispatch-snapshots`（dispatch-lane.cts:465,750），並發兩條環互相覆寫 manifest/prompt。
- 為什麼是問題：修復把「不 revert」改成「revert 了但成敗不問」，半成品污染通道還在；全量 clean 在真實項目裡是數據丟失面，v5 W4 殘留原封不動進了接線層。
- 解決：revert/restore 失敗必須 ESCALATED 且不重試；revert 範圍縮到本輪 touched + baseline 快照，禁止無差別 clean；git 探測失敗只 escalate 不回滾；snapshotDir 按 phase+mode 隔離並加 controller 單寫者鎖。

---

## WARNING（zero_warning=true，全部計入阻斷）

### W1 03-REVIEW 修復無回歸測試，「all fixed and verified」無證據

CR-01..04、WR-01..06、IN-01..02 主路徑在代碼裡大多能找到（retryCount 重置 dispatch-loop.cts:602、--agent plan 插入位置 dispatch-lane.cts:579、resolve 改 checkbox gsd-tools.cjs:5623、lock dispatch-loop.cts:178、export 正則 dispatch-verify.cts:550），但五份測試裡沒有一條覆蓋這些修復：grep retryCount/verifySkipped/REVISION_CONFLICT/expectedDirtyFiles 在測試中零命中（expectedDirtyFiles 僅 verify 測試舊用例）。03-01-PLAN Task 2 要求的 total timeout、pre-retry restore、controller conflict/escalation 測試缺席；dispatch-lane.test.cjs:77 標題寫「prompt over cap refused」正文無此斷言。03-VERIFICATION.md:25「fixed and verified」因此是自述。解決：每個 CR/WR 補一條失敗注入回歸測試，標題與斷言對齊。

### W2 verify_skipped 合同字段名不符，verify 時序與副作用無護欄

合同寫 `verify_skipped: true` 落 DISPATCH-STATE.json（03-CONTEXT.md:34），實現是 camelCase `verifySkipped`（dispatch-loop.cts:70），按合同讀的消費者找不到。且只在 evaluateRound 後落盤（dispatch-lane.cts:861），check 失敗輪次不記錄。verify_commands 在 check 之後跑（:819-823），planning-config.md:314 卻寫「run before LLM review」；verify 命令改動的文件不進 expectedDirtyFiles，下一輪 guard 可能誤判 dirty 或把 verify 產物 revert 掉。解決：字段名與合同對齊（或雙寫過渡）、skipped 即時落盤、verify 前後做 dirty 差分並登記。

### W3 CLI 退出碼與 resolve 邊界

run 返回 ESCALATED/CONFLICT 時 output 後 exit 0（gsd-tools.cjs:5648-5652 只對 res.error 報錯），shell/workflow 靠解析 JSON 才知道沒收斂，WR-05 只修了一半。resolve --slot 用 path.resolve(phaseDir, slotRel) 不做穿越校驗（:5619-5624），`--slot ../../x.md` 可讀寫 phase 外文件；且無差別勾掉全部 open conflict，不按 slot 過濾。phase 目錄匹配取 readdir 第一個前綴命中，多個 03-* 目錄時不報歧義。解決：非 CONVERGED 結果非零退出（或 --exit-contract 對齊）；slot 限 phaseDir 內且按 pendingConflict 匹配勾選；phase 歧義報錯。

### W4 workflow 接線是散文，雙跑風險未排除

plan-phase.md:1084-1088、code-review.md:129-133、code-review-fix.md:57-61 只有「invoke dispatch-loop run」散文，沒有具體命令（phase 參數、--auto 判定、--ws 轉發到不聲明 ws flag 的 dispatch-loop spec），code-review/fix 兩處沒寫 true 分支後退出，agent 可能跑完 loop 再跑一遍標準流程（fix 雙重修補）。config-get 失敗 `|| echo false` 靜默回退手動流程，opt-in 被配置故障繞過且無提示。解決：寫死完整命令與 true 分支的終止/匯報步驟；config-get 失敗要顯式警告而非假裝 false。

### W5 watchdog 與 spawn 邊角

terminateChild（dispatch-lane.cts:242-253）殺不掉時 promise 永不 settle，total timeout 不是硬上限；poll 期間反覆同步 taskkill 阻塞事件迴圈；stdout/stderr 無上限累積。Windows 上 shell:true（:217）使 argv 經 cmd 解析，model 名等 config 值含元字符可注入。hasBinary 默認恆 true（:623），transport 非 spawn 時 captured 停在「not run」仍餵給 runLane（:592-600,629-632）。解決：kill 後寬限期強制 settle、輸出封頂、Windows 用 resolveExecutableBinary + shell:false、非 spawn transport 明確 dispatch_failed。

### W6 isolation 模式被接受但不執行，state lock 無 stale 回收

resolveDispatchIsolationOrAbort 接受 harness-worktree/orchestrator-worktree（dispatch-lane.cts:378-379），但 executeDispatchRole 始終在 repoRoot 執行，不切 worktree——隔離宣稱與實際落點不一致。saveDispatchState 的 lock（dispatch-loop.cts:175-220）無 stale 回收，持有者崩潰後 .lock 永久留存、後續保存 2 秒忙等後拋錯；lock 只護寫入不護 load-modify-save，並發 controller 仍丟更新（無 CAS，v5 W6 殘留）。解決：worktree 模式要麼真切換要麼 fail-closed 說明未支持；lock 加 stale 超時與持有者信息；state 保存加版本 CAS。

### W7 去重與 closed-scope 仍有丟 severity 通道

deduplicateCrossFormatFindings（dispatch-contract.cts:231-270）alias 命中時非 canonical ID 的 raw finding 直接丟棄、不做 severity-max 合併，ledger info 可吞掉 raw critical；canonical ID 又豁免 alias 去重，同問題雙計（v5 殘留）。closed-scope 把 round2+ 新 critical（code 模式 evidenceFile 不在 fixerDiff）與新 warning（plan 模式）路由 backlog 後判 CONVERGED（dispatch-loop.cts filterClosedScopeFindings + evaluateRound），zero_warning 下 backlog 裡躺著 warning/critical 仍收斂，SUMMARY/VERIFICATION 對此隻字未提。history 加載失敗 hist.ok=false 時靜默忽略 ledger（dispatch-lane.cts:833-836），REVIEWS.md 讀取失敗 openConflicts 歸零（:846-854），都是 fail-open。解決：alias 丟棄前 severity-max 合併；backlog 含 critical/warning 時 zero_warning 不得 CONVERGED（或在報告中顯式聲明 closed-scope 口徑並經用戶確認）；history/conflict 讀取失敗 fail-closed。

### W8 public API 與 baseline 檢測盲區，測試掩蓋

detectPublicApiChanges（dispatch-verify.cts:528-561）只查 .cts/.mts/.ts 的 git diff，未追蹤新文件不在 diff 內、.js/.cjs/.tsx/.jsx 全漏、export declare/abstract/var 漏、git diff 失敗 continue 放行。baseline 未追蹤文件被刪時 touchedFiles 為空、audit 判 ok 不還原（:423-440 只在 touched 集合內比 baseline）；dispatch-verify.test.cjs:180-195 的「disappearance」測試靠額外 extra.ts 超 cap 觸發 revert，刪除本身未被斷言為違規。解決：未追蹤文件納入 export 掃描、擴展名與正則補齊、diff 失敗 fail-closed；baseline 消失單獨成 violation 並補真斷言測試。

### W9 文件如實性多處對不上

ROADMAP.md 頂部 Phase 2/3 仍 `[ ]` 未勾、Progress 表卻寫 Complete；STATE.md「code-reviewed clean」與 03-REVIEW.md status: issues_found 矛盾（修復後 review 文件未回填）；03-02-SUMMARY.md:46-48 聲稱 lint:ci:checks 全過又註明一項 skipped、只列子集測試，03-02-PLAN 要求的 `npm run test:unit` 全量結果無證據；Phase 1/2 SUMMARY 回填（P3-W6、03-CONTEXT.md:54）未見交付。解決：逐份回填到與代碼/證據一致，skipped 就寫 skipped，test:unit 給出實際命令與結果或標未跑。

---

## INFO

- 註冊面齊全：gsd-tools.cjs HOST_COMMAND_ROUTERS/MAYBE_ASYNC_HOST_COMMANDS/TOP_LEVEL_USAGE、cli-surface.cts:296 spec、CLI-SURFACE-MANIFEST.json:1153、config-schema.manifest.json 九個 dispatch_loop key、planning-config.md:309-317 九行文檔都在。
- Phase 2 殘留主路徑多數落地：severity-max 同 ID 合併、failedStep 白名單、diff -z、半 revert 還原 protected、空 verify_commands fail-closed（controller 層）、unchecked downgrade + preDowngrade 保留。
- 03-REVIEW 的 CR-02/CR-03/CR-04、WR-01/02/03/04/06、IN-02 代碼層能找到對應修復（W1 說的是無測試證據，不是沒改）。

## 總評

**主路接通、邊角與驗收不及格——和 Phase 2 六輪同一個病，這次還多了一條：把 smoke 寫成 passed。** 在 B1 真實驗收、B2/B3 假通過通道、B4/B5 靜默降級、B6 revert 成敗不問修完之前，Phase 3 不能算完成，milestone 完成流程（STATE 建議的 audit/complete）不要走。修復順序建議：先 B3+B2（堵假通過）、B4+B5（堵靜默降級）、B6（破壞面），最後 B1 真 opencode 真 phase 驗收；WARNING 按 zero_warning 口徑同輪清零，每條修復帶回歸測試（W1）。本輪 round=1，未觸發停損，next=fix。⚠️
