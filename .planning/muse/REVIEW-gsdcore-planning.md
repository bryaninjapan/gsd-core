# 審核報告：Documents\gsd-core\.planning（Antigravity 生成，2026-12-28 11:05–11:17 JST）

對照基準：`DESIGN.md`（待用戶確認的設計稿）、gsd-core v1.26.0 core 合同（revision-loop / agent-contracts / dispatch-isolation-gate）、舊 gsd-addon 診斷。

先說做對的：範圍沒有重蹈 addon 覆轍——gsd-test、Hermes、custom prompts、雙向派工都進了 Out of Scope；OpenCode-only v1、opt-in config gate、dispatch_failed 不冒充 0 issues、worker 不許改 PROJECT/ROADMAP/STATE、scoped context budget，都對。codebase/ 七份文件抽查真實（src/review-lane-runner.cts、dispatch-isolation.cts、external-job.cts 均存在；STACK/STRUCTURE 描述與實際目錄一致，未發現幻覺路徑）。問題在下面。

---

## BLOCKER

### B1. 待拍板決策被擅自鎖定，且與設計稿推薦相反
- 證據：PROJECT.md Key Decisions 五條全標「🔒 Locked」，含「Build inside gsd-core (src/*.cts) instead of gsd-addon」「Zero-tolerance gates」；STATE.md Decisions 重複同一批。
- 為什麼是問題：設計稿 §8 六個決策點用戶尚未拍板（用戶原話先看設計稿再回）。其中掛載形態設計稿推薦「先 addon 獨立模塊跑通再談上游」，這套文檔直接選了最激進的「寫進 core 源碼 + 上游 PR」並鎖定；仲裁通道（決策 6）則被偷換成 LOOP-07 的硬邊界，阿珍 GUI 呈現方案消失。等於 Antigravity 替用戶做了架構決策，後續所有 phase 都建在未批准的地基上。
- 解決方案：五條 Locked 全部降為「Proposed（待用戶確認）」；PROJECT.md 增一節「Pending Decisions」逐條列設計稿 §8 六點與各自選項；用戶拍板前 ROADMAP 不進入 plan-phase。

### B2. Zero-tolerance WARNING=0 與 core 合同正面衝突，且會重造不收斂
- 證據：PROJECT.md「converge cleanly in 1–2 rounds with zero BLOCKER/WARNING」；LOOP-03「removes the explain why acceptable bypass — WARNING mandatory fix」；LOOP-05 零容忍 gate。
- 為什麼是問題：core revision-loop 合同是 WARNING「address or explain」、INFO 不擋、max 3 輪 + stall escalate。WARNING 本質含品質判斷，強制清零等於要求 reviewer 永遠能用新 WARNING 擋路——這正是用戶原痛點（循環不收斂）的機制，換個名字寫進了新項目。且與 core workflow 語義分叉，上游 PR 幾乎不可能被接受（改的是全用戶的 gate 語義，不只是加模塊）。
- 解決方案：gate 回到 core 語義：BLOCKER=0 才放行，WARNING 計入 stall 計數但可 explain，INFO 不擋；若用戶堅持零容忍，寫成 opt-in config（`workflow.dispatch_loop.zero_warning: true`）且只作用於 dispatch loop，不改 core 默認語義，並在 PROJECT.md 明示這是偏離 core 合同的用戶選擇。

### B3. CRITICAL/HIGH 分級漂移原封不動帶進來
- 證據：PROJECT/REQUIREMENTS/ROADMAP 通篇「zero CRITICAL/HIGH (BLOCKER == 0 && WARNING == 0)」。
- 為什麼是問題：core code-reviewer 只有 BLOCKER/WARNING 兩級；CRITICAL/HIGH 是舊 addon prompts 自創的漂移分級，設計稿 §1.5 已點名。括號裡的等式映射是掩耳盜鈴：實現時必然要維護兩套 severity 詞彙和映射表，新漂移就此誕生。
- 解決方案：全套文檔刪除 CRITICAL/HIGH，只用 BLOCKER/WARNING（plan）與 BLOCKER/WARNING/INFO 語義；歷史 addon 報告如需導入，映射只寫在 contract 解析層一處並標 drift。

### B4. 狀態機缺 CONFLICT 狀態，REVISION_CONFLICT 協議被抹掉
- 證據：LOOP-01 狀態列 `IDLE → CHECKING → EVALUATING → REVISING → CONVERGED | ESCALATED | FAILED`，無 CONFLICT；全文無 REVISION_CONFLICT、conflict cap、writer-owned slot。
- 為什麼是問題：core 合同裡 conflict 不耗 iteration 預算、同 property 連續兩次或總數三次 escalate、記錄寫入 REVIEWS.md slot 且 open line 阻擋 convergence。缺了它，fixer 撞 locked decision 時只能硬改或假裝失敗，LOOP-07 的「locked-decision conflicts 才打擾用戶」也沒有承接機制——何時算 conflict、記錄在哪、仲裁後怎麼續跑全空白。
- 解決方案：狀態機補 CONFLICT 及轉移（不 increment iteration、不更新 prev count、雙重 cap、仲裁後帶 resolution 回 REVISING、無人可問直接 ESCALATED）；REQUIREMENTS 增 LOOP-08 專門寫 conflict 協議與 slot sanitize 寫入。

### B5. 「1–2 輪收斂」寫成成功標準，不可驗證且與停損規則矛盾
- 證據：PROJECT Core Value「converge cleanly in 1–2 rounds」；ROADMAP Phase 1 Goal「monotonic 1–2 round convergence」。
- 為什麼是問題：輪數取決於外部模型產出，不是控制器能保證的屬性；core 合同是 max 3 + stall。把 1–2 輪寫進成功標準，驗收時要麼造假、要麼永遠不過。且 Round 2+ closed-scope 下若 Round 1 items 修不完，第 3 輪怎麼辦文檔沒說——是 escalate 還是破例，LOOP-04/07 都沒定義上限輪次。
- 解決方案：成功標準改為「≤3 輪內 CONVERGED 或正確 ESCALATED（stall/cap/conflict），全程無人工轉環」；明定 max rounds=3（或用戶拍板 2）及超限轉移。

---

## WARNING

### W1. Phase 劃分過粗，合同層被吞掉
- 證據：ROADMAP 只有 2 phase；Phase 1 一口氣含狀態機+零容忍+closed-scope+verify-runner+測試，LOOP-01..07 全塞。
- 為什麼是問題：設計稿五階段裡 Phase A 合同層（frontmatter/Issues 解析、schema 校验、計數重算、漂移識別）是地基，這套文檔沒有對應 requirement——LOOP-05 只提 finding ID，解析層、marker 偵測、schema 不合規判 FAILED 都沒立項。地基沒驗證就建狀態機，重蹈先寫後對齊。
- 解決方案：Phase 1 前加 Phase 0/1a 合同層，驗收用歷史 PLAN-CHECK/REVIEW fixture 解析計數正確、漂移字段被識別；verify-runner（LOOP-06）可後移，不與狀態機同 phase。

### W2. REQUIREMENTS 不可測試：無 must_have、無驗收命令
- 證據：12 條 requirement 全是能力描述（「Controller implements…」「enforces…」），無一條帶 verify 命令、fixture 或可執行斷言；Traceability 只映射 phase。
- 為什麼是問題：這正是設計稿警告的「能用測試判的不要用模型判」在文檔層的翻版——plan-checker 只能憑語義判斷覆蓋，check 循環的尺子又變軟。
- 解決方案：每條 LOOP/LANE/WIRE 補 `Verify:` 行（node:test 文件名或命令）；LOOP-04/05 補 fixture 序列（下降/持平/上升/conflict 重複）作為驗收輸入。

### W3. LOOP-04 closed-scope 的 regression 例外無定義
- 證據：LOOP-04「only permits new BLOCKERs from regressions」。
- 為什麼是問題：誰判定新 BLOCKER 是 regression 還是換尺子？判定標準（diff 觸及文件？must_have 引用？）沒寫，控制器無法確定性執行，實際會退化為模型自報。
- 解決方案：定義 regression = finding 的 evidence 文件在 fixer diff 內，或 must_have 與 Round 1 item 相同；其餘 new BLOCKER 進 backlog 不擋路並記錄。

### W4. LOOP-07 授權 code-fixer 跨文件重構，邊界過寬
- 證據：LOOP-07「authorized to make cross-file internal call-site updates and add unit tests without confirmation」；PROJECT「authorized cross-file local refactoring」。
- 為什麼是問題：與設計稿「fix 只修清單」相反；便宜外部模型被授權跨文件改 call-site，正是 scope 膨脹與新 BLOCKER 的來源，且「internal」無機械定義。
- 解決方案：授權收窄為「finding evidence 涉及文件 + 其直接 call-site，且 diff 文件數有上限（如 ≤5），超限 escalate」；加測試可以，改簽名需 finding 明示。

### W5. STATE 與實際不一致
- 證據：STATE.md Pending Todos「Resolve npm install network connectivity (ECONNRESET) before running build」同時 Blockers/Concerns「None」；config.json `branching_strategy: none` 與 PROJECT.md「clean local GSD development on a feature branch」矛盾；node_modules 已存在（11:00 JST 修改）與 npm install 未解決並存。
- 為什麼是問題：STATE 是後續 agent 的真相源，自相矛盾會讓 plan-phase 建立在錯誤前提上。
- 解決方案：核實 npm install 實際狀態後二選一修正；branching_strategy 改為與 feature branch 一致的值或刪 PROJECT 的 branch 聲稱；Blockers 與 Pending Todos 對齊。

### W6. 寫進 core 源碼的成本被低估
- 證據：PROJECT「passing all gsd-core CI checks」；codebase/CONCERNS.md 顯示 45+ 自定義 ESLint 規則、comment-ratchet baseline、contract-drift 機器核對、1,906 個測試套件、coverage 門檻。
- 為什麼是問題：新模塊要過這整套門禁，還要登記 agent-contracts、capability registry、config schema manifest 等多處註冊表——文檔完全沒提這些註冊義務，WIRE-01 只說暴露 subcommand + 改三個 workflow。Phase 2 實際工作量被嚴重低估。
- 解決方案：REQUIREMENTS 增 WIRE-03 列明註冊義務清單（config schema、capability、contract-drift、exit-codes 等以 codebase 文檔為準逐項核）；或回到設計稿推薦的獨立模塊先行。

### W7. 缺真實 phase 驗收（治痛點的那一步沒了）
- 證據：ROADMAP 驗收只有 unit tests + 「one --local grey-box test project」。
- 為什麼是問題：設計稿 Phase D 是用真實卡過的 phase 跑完整循環；grey-box 玩具項目證明不了收斂，因為痛點恰恰出現在真實 plan 的模糊地帶。
- 解決方案：Phase 2 成功標準加一條：選一個用戶真實卡過的 phase，check→revise 與 code-review→fix 各跑一遍，≤3 輪 CONVERGED 或正確 ESCALATED，仲裁記錄可追溯。

---

## INFO

### I1. Finding ID 控制器側映射是合理選擇，但應標為用戶決策
LOOP-05 選了設計稿決策 2 的非推薦項（控制器側 ID、不污染 artifact）。本身站得住（與 core schema 完全一致），但應在 Key Decisions 標明是取捨而非默認，並補 alias 匹配規則（property 文本改寫時 ID 漂移怎麼辦）。

### I2. config.json 缺 dispatch_loop 閘門預置
config.json 是通用模板（research/plan_check/verifier/code_review/text_mode），沒有 `workflow.dispatch_loop` 欄位。WIRE-01 實現時補上並默認 false；現在不算錯，但 STATE 沒提。

### I3. codebase/ 文檔質量好，可直接作合同層輸入
七份文件有 last_mapped_commit 錨點，抽查無幻覺。建議 Phase 1a 合同層直接引用 ARCHITECTURE/CONVENTIONS 的註冊與命名規範，省去重查。

---

## 總評

**不能直接開工，先改 B1–B5。** 這套文檔的骨架（範圍收斂、opt-in、OpenCode-only、fail-closed）是對的，說明設計稿的診斷被吸收了；但它在三個地方把舊病帶了進來：替用戶鎖定未拍板決策（B1）、用零容忍 WARNING 重造不收斂機制（B2）、保留 CRITICAL/HIGH 漂移詞彙（B3），同時漏掉 core 合同的 conflict 協議（B4）。改完 B1–B5 + W1（合同層立項）後可以進入 plan-phase；W2–W7 可在 plan 階段逐項落。

最重要 3 條：B2（零容忍與 core 合同衝突、重造痛點）、B1（決策擅自鎖定）、B4（conflict 協議缺失）。

---

## src 深讀補充（2026-12-28，Documents\gsd-core\src，288 模塊）

深讀範圍：review-lane-runner/descriptor/invocation、loop-resolver、review-history/scope/read-check、reviewer-step-dispatch/selection、gate-verdict/evaluation-scope、dispatch-isolation、external-job、lane-evidence、code-review-flags，並查 CLI/config/測試註冊約定。行號為近似值（±10）。

### 已實現什麼

**1. 外部 lane 雛形比規劃假設的成熟得多，但定位是 reviewer 專用、同步阻塞。**
- `review-lane-descriptor.cts` `REVIEWER_LANES`（約 L285）11 條 lane：claude/codex/coderabbit/**opencode**/qwen/cursor/antigravity/ollama/lm_studio/llama_cpp/kimi-code，另有 overlay 合併 `mergeReviewerLanes`。opencode lane（約 L415）：`opencode run {{model}} --format json -`，stdin prompt，`timeoutFloorMs:660_000`，模型 config `review.models.opencode`、effort 預設 high。
- `review-lane-runner.cts` `runLane`（約 L1545）spawn 路徑 `runSpawnLane` 全程同步 `spawnSync`；只有 HTTP lane 異步。**無 idle watchdog、無 retry、無串流**——LANE-02 的 watchdog 是真缺口，且同步假設意味長跑 fixer 會卡死呼叫方，async spawn 要動 `RunnerDeps.spawn` seam（seam 已注入，換實作不動 runner 本體，但同步假設需評估）。
- 輸出解析：`handleOpencodeOutput`（約 L606）逐行 parse JSONL、拼 `type==='text'`；空輸出寫診斷 stub（`writeReviewOrStub` 約 L475、`emptyOutputDiagnosis` 約 L500 區分 timeout kill/非零 exit/clean exit 無輸出）。
- **失敗語義與規劃有落差**：無 `dispatch_failed` 概念。型別化失敗只有 `LANE_UNAVAILABLE`（invocation 約 L45，只涵蓋跑不起來）；spawn 非零 exit/ETIMEDOUT/空輸出仍回 `ok:true` + `stubbed:true`。dispatcher 必須把 `ok:true+stubbed` 映射為 `dispatch_failed`，否則重演「失敗冒充 0 issues」——PROJECT 的 Strict Failure Semantics 寫對了，但沒意識到要做這層映射。
- Read-only 靠 prompt 約束非機制強制：opencode lane 無唯讀旗標，跑預設 build agent（技術上 write-capable）。fixer/reviser 寫入通道現成；checker/reviewer 若要硬唯讀需新增 descriptor 變體（如 `--agent plan`），規劃未提。
- Prompt 不在這三檔組裝：外部預寫檔案經 `artifactPaths`/`applyPromptOverride` 投遞；有 prompt cap 拒跑機制（`refuseIfOverCap`，超限整 lane 拒、不截斷）。

**2. 停損/計數/stall/escalation 代碼：src 裡不存在。**
- 288 個文件名：`*loop*` 只有 `loop-resolver.cts`（capability loop-hooks 解析，13 個掛載點，與 revision loop 無關）；`*converg*`、`*severity*`、`*revision*` 0 命中。max-3、stall、REVISION_CONFLICT 只活在 workflow markdown，靠模型自覺——這正是 dispatch-loop 要建的控制器本身，規劃立項正確。
- `review-scope.cts` `dropConflictsBlock`（約 L743）甚至把 conflicts 區塊直接刪掉不解析——B4（conflict 協議缺失）在 src 層同樣空白，控制器要從零建 conflict 計數與 slot 寫入。

**3. Finding/severity 解析已有，但詞彙是第三套。**
- 集中在 `review-history.cts`：ID prefix 編碼 severity，`ID_PREFIXES=['CR','BL','WR','IN']`（L34），`SEVERITY_OF_PREFIX` 把 CR 與 BL 同映射 critical（L94），ledger 三級 `critical/warning/info`（L422）+ disposition 四態 `open/fixed/skipped/deferred`（L423）。即 src 既不用 BLOCKER/WARNING 也不用 CRITICAL/HIGH——B3 的漂移問題比報告原判更深：實現時要維護 plan-check（BLOCKER/WARNING/INFO）、code-review ledger（critical/warning/info）、規劃文檔（CRITICAL/HIGH）三套詞彙映射，必須在合同層收斂為一套並寫明映射表。
- 跨輪追蹤相當完整（#6699）：`archivePass` 歸檔 pass、`computeIdSeed`/`checkReviewIds` 保 id 連續、`computeOpenFindings`（約 L624）算 open 集合、id 去重、最新輪勝出、`renderCarriedFindings` 產 carried 文件。**LOOP-05 的 controller-side finding ID 與跨輪追蹤大半已存在**，只需接線：控制器讀 open 集合計數，不必自建 hash ID 體系。但它追蹤「還開著哪些」不追「開了幾輪」：無 per-finding recurrence、無 age，身份鍵 id+title 脆弱（換標題重報視為新 finding）——stall 判準所需的 recurrence 仍要新建。
- 計數聚合幾乎沒有：無「critical 幾個」的 severity 門檻判定，只有排序與總數。「還剩幾個 blocker 不能收斂」不在代碼裡。
- `review-scope.cts` `buildPriorReviewBlock`（約 L892）把舊 REVIEWS.md 整段帶入（1 MiB cap）不解析不去重——LOOP-04 closed-scope 的輸入素材已有，判定邏輯沒有。
- lane 三檔另有證據驗證：`extractCitations`/`noteUnresolvedCitations` 驗 file:line 引用真偽、`stampUngroundedReview` 降權無引用 review——LOOP-02「objective evidence」可直接複用這層，不必從零。

**4. 其他現成件**：`dispatch-isolation.cts` 只是詞彙模塊（66 行，三值 enum + type guard，純函數無 I/O）——LANE-03「enforce fail-closed gate」實際執行在 workflow/hooks/sentinel，控制器接線時要走 `gsd_run query dispatch-isolation` 而非 import 這個檔。`external-job.cts` 是 SLURM async manifest 合同，與 dispatch-loop 無關，PROJECT Validated 列它屬湊數。`lane-evidence.cts` 已有 code-review→fix 跨輪證據持久化（TMPDIR、6h 過期、auto/once）。

### 規劃有無重複造輪子

- **LOOP-05 finding ID/跨輪追蹤**：重複。review-history 已有 id 連續性+open 集合+ledger，改為接線+補 recurrence。
- **LOOP-02 evidence 要求**：半重複。citation 驗證已有，缺的是把無證據 finding 降級的判定。
- **LANE-01 generalize lane**：低估既有成熟度。11 lane roster、模型/effort/timeout config、prompt cap、egress consent 全有；真工作量只有 write-role 語義（diff 範圍驗證、唯讀變體）與 prompt 組裝（從 agents/*.md 生成）。
- **LOOP-01 狀態機、LOOP-04 closed-scope 判定、LOOP-06 verify-runner、LOOP-07 escalation、LANE-02 watchdog**：真缺口，src 無對應實現（verify 類 gate 模塊是判定形狀非命令執行器）。

### 正確掛載點與註冊義務（W6 的具體清單）

新模塊 `src/dispatch-loop.cts`（handler `cmdXxx(ctx,options,raw)`、`export = {...}`）+ 以下註冊，缺一被 parity/drift 測試擋：
1. `gsd-core/bin/gsd-tools.cjs`：`routeDispatchLoop` + `HOST_COMMAND_ROUTERS` 表項（約 L5582 起）；async 另登記 `MAYBE_ASYNC_HOST_COMMANDS`。
2. `src/cli-surface.cts`：`DECLARED_VERBS` 宣告 + WORKSTREAM_DEPENDENT/INDEPENDENT 清單（約 L1323-1395）；重生 `docs/CLI-SURFACE-MANIFEST.json`。
3. `gsd-tools.cjs` 手寫 parity：`TOP_LEVEL_USAGE`（約 L6025）、視需要 `SKIP_ROOT_RESOLUTION`。
4. Config 鍵 `workflow.dispatch_loop`：`gsd-core/bin/shared/config-schema.manifest.json` validKeys 加一行（先例 `workflow.plan_review_convergence` L44，只登記合法性不給預設）；視需要 defaults manifest、`src/config-schema-defaults.cts` SCHEMA_DEFAULTS、`planning-config.md` 文件同步（config-field-docs 測試逐一對帳）。
5. 測試：`tests/dispatch-loop.test.cjs`，node:test + assert/strict，require 編譯產物 `bin/lib/*.cjs`；pretest 自動 build。
6. Build 零註冊：`src/*.cts` 被 tsconfig include 自動編到 `bin/lib/*.cjs`；import 兄弟模塊寫 `./<name>.cjs`。contract-drift 只管 agent marker，加 verb/config 不觸發；capability 義務只在走 capability 路線時觸發。
7. 控制器每步派工複用 `resolveLanePlan`+`applyPromptOverride`+`runLane`，不改 lane 三檔語義；狀態存自己的 DISPATCH-STATE.json。

### 對原報告的修正

- **B2 加強**：src 無任何 WARNING 強制清零的先例，ledger disposition 有 skipped/deferred 合法出口——零容忍與代碼層語義也衝突，不只 workflow 合同。
- **B3 加強並修正**：詞彙實際三套（見上），刪 CRITICAL/HIGH 之外還要定義 BLOCKER/WARNING ↔ critical/warning 映射，且 BL/CR 同級意味 code-review 側無法區分 blocker 與 critical。
- **B4 加強**：conflict 在 src 被 drop 不解析，控制器需自建全套。
- **W1 加強**：合同層不只是解析 frontmatter，還要收斂三套 severity 詞彙+失敗映射（stubbed→dispatch_failed）+recurrence 身份鍵，Phase 1 前置更必要。
- **W6 具體化**：註冊義務清單如上，WIRE-01 應逐項列明；同時 LANE-01 工作量因既有 lane 成熟度可下修，Phase 2 總量未必低估、是分配錯位。
- **I1 修正**：finding ID 不必控制器側自建 hash，review-history 的 id 體系可直接用，決策點應改為「複用 ledger id + 補 recurrence」。
- 無 BLOCKER/WARNING 被推翻。

### 真缺口清單（優先級）

1. 停損控制器本體：輪次計數、stall 判準（open 集合/計數不降）、max 輪次、escalation 出口、REVISION_CONFLICT 協議（計數/cap/slot）。
2. 合同層：三套 severity 詞彙收斂與映射、finding 計數聚合、無證據降級、stubbed/空輸出→dispatch_failed 映射、per-finding recurrence。
3. Async spawn + idle watchdog + bounded retry（現同步阻塞）。
4. Write-role 語義：fixer diff 範圍驗證、checker 唯讀 lane 變體、git_before 與 isolation sentinel 接線。
5. Prompt 組裝：從 agents/*.md + revision-loop 模板生成角色 prompt、closed-scope Round 2+ 輸入（複用 buildPriorReviewBlock/computeOpenFindings）。
6. Verify-runner 命令執行器與失敗→BLOCKER 轉換。
7. 註冊接線：CLI verb、config 鍵、manifest 重生、workflow opt-in。
