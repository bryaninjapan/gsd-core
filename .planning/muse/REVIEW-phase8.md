# REVIEW-phase8 — Phase 8 规划关口终审（方向五项，round 1）

- 审查对象：gsd-core Phase 8（Hermes Runtime Lane & Read-Only Verify Dispatch）规划
  - Mac `/Users/bryan/gsd-core/.planning/muse/REVIEW-REQUEST.md`（1472B，stage: planning / target: phase-08）
  - `08-CONTEXT.md`（3096B）、`08-RESEARCH.md`（3031B）、`08-01-PLAN.md`（5911B）、`08-02-PLAN.md`（5721B）
  - 对照：`ROADMAP.md` Phase 8、`REQUIREMENTS.md` LANE-04/05、`VERIFY-phase7-fix.md` W1–W3、`STRYKER-SCORES.md`、`STATE.md`，及 Mac 活代码 `src/review-lane-descriptor.cts`、`src/dispatch/loop.cts`、`lane-pure.cts`、`lane.cts` 抽查
- 范围：规划关口方向五项 only（locked decision 偷改 / research 真实性 / 残留带入 / 验收缩水 / 范围膨胀），不重查内部 plan-check 的执行性维度
- 结论：**ISSUES**，BLOCKER 4 / WARNING 3，next: **fix_and_resubmit**（不得 execute Phase 8）

## 方向五项总览

| # | 方向项 | 判定 | 一句话 |
|---|---|---|---|
| 1 | locked decision 偷改 | ❌ BLOCKER | discuss 三拍板只落了骨架：第 2 题 provider 冒烟 + 429 重试、calibrate 同一 20 条 + 硬门禁全丢；verify 代码层锁死没写进 plan 任务/测试；CONTEXT 拍板来源记录不如实 |
| 2 | research 真实性 | ⚠️ 部分真实 | 代码面抽查属实（11 lane、LoopMode/DispatchRole/isReadOnlyRole 现状、gsd-verifier.md 存在）；Hermes CLI flag/version/--safe-mode 语义无 --help 证据留档，「aligned with OpenCode」与 STATE 记载对不上 |
| 3 | 残留带入 | ⚠️ 部分 | W1/W2 进了 must_haves；W3 只在标题声称「W1–W3 honored」，truths 正文没带（实查已对齐，风险低但表述假） |
| 4 | 验收缩水 | ❌ BLOCKER | 对抗写文件验收的 guard 接线不在 files_modified 内；calibration 验收无 20 条/硬门禁；LANE-05 真 E2E、LANE-04 合同指定测试文件未进 verify |
| 5 | 范围膨胀 | ✅ 基本守住 | external execute 明确排除 v2.1（CONTEXT/两 PLAN/REQUEST 一致）；无新增角色/范围。CI push、Stryker 复跑属 W1/W2 带入，不算膨胀（口径不一致见 W2） |

## BLOCKER

### B1. discuss 第 2 题 + calibrate 硬门禁整段丢失（locked decision 偷改/缩水）

- 拍板原文（Kie discuss）：`review.models.hermes` 显式绑定 `nararouter/glm-5.3-flash-free`，**先冒烟 provider 兼容、429 重试**；Hermes 分身当裁判前跑**同一 20 条** calibrate，硬门禁 **parse 0 / critical 0 / warning ≤1**。
- 证据：`08-CONTEXT.md` §1 只写绑定 + 「Verify calibration (`dispatch-loop calibrate` / `verifyCalibratedModel`)」；`08-01-PLAN.md` Task 2.1 只写「bind … and run real calibration」；`REVIEW-REQUEST.md` note 同样只有「real calibration」。三份文件均无 provider 冒烟、无 429 重试、无 20 条、无 parse/critical/warning 门禁数字。
- 为什么是问题：`verifyCalibratedModel` 按模型字符串查缓存（`lane.cts:446` 传 `opts.config.model`）。同名模型在 opencode 通道已校准过（Phase 7 闭卷 20/20），Hermes 通道完全可能借旧缓存直接过——这正是拍板要求「Hermes 分身跑同一 20 条 + 先冒烟 provider」的原因。按现 plan 执行，provider 不兼容/429 无重试/裁判资格未验，都能以「calibration verified」结案，假通过。
- 另：绑定落点未定。Task 1 只列 config keys，`config-defaults.manifest.json` 现无 `review.models.*` 默认值段，plan 没写默认值写哪、E2E 时靠什么配置注入 `nararouter/glm-5.3-flash-free`。执行时随手设个本地 config 也能「过」，不可复现。
- 修复：CONTEXT §1 + 08-01 must_haves/Task 2 补齐四件并写死顺序——(a) provider 兼容冒烟（最小请求经 Hermes 通道打通 nararouter，留 session/时间戳）；(b) 429 重试策略（次数/退避/最终失败口径，失败标 `smoke_passed_e2e_pending` 不得 Complete）；(c) 同一 20 条考卷经 Hermes 通道跑 calibrate，硬门禁 parse=0、critical=0、warning≤1，成绩落盘可对账；(d) `review.models.hermes` 默认值/注入方式写明文件与值。

### B2. verify「代码层锁死 fixer/execute」没落进 plan，现有 controller 默认分支会把 verify 带进 code-fixer

- 拍板原文：`LoopMode 'verify'` + `executeDispatchRole({role:'verify'})` 双支持，**禁用 fixer/execute 代码层锁死**；CONTEXT §2 亦写「strictly single-pass … never dispatching fixer/write/execute」。
- 证据（活代码）：`lane.cts` controller 里 `checkRole = mode === 'plan-check' ? 'check' : 'code-review'`、`writeRole = mode === 'plan-check' ? 'revise' : 'code-fixer'`，且有 `REVISING` 状态分支真派 write role。只按 plan 字面「widen LoopMode + isReadOnlyRole 含 verify」施工，`mode:'verify'` 会默认落到 code-review 检查、FAIL 后进 REVISING 派 **code-fixer 写代码**——只读边界被默认分支吃掉。
- plan 缺口：08-02 Task 1 只写 widen 类型、agentFileMap、isReadOnlyRole、dirty revert、citation；没写 controller 的 mode→role 映射、single-pass 终态（PASS/FAIL 即终止、不进 REVISING）、`parseCheckOutput`/`evaluateRound` 对 verify 的处理（`contract.cts` 在 files_modified 里却无对应 action）。Task 2 测试清单只有 prompt/VERDICT/citation、mutation revert、calibration、**execute 拒绝**——没有「verify FAIL 永不派 revise/code-fixer、单轮终止」的对抗测试。
- 修复：08-02 补 controller 显式分支（verify→role 'verify'、终态单轮、REVISING 对 verify 不可达，代码层 throw/拒绝而非靠 prompt），并加对抗测试：verify 返回 FAIL 时断言无 write role 被派、状态终结；execute 与 revise/code-fixer 在 verify mode 下均被拒。

### B3. 对抗写文件验收的 guard 接线不在 plan 内，验收可假过

- 拍板原文：`--format text` + `--oneshot -Q --query-file -` + `--safe-mode`，且**真实写文件对抗验证**（派 Hermes 尝试写文件，确认被拦并留痕）。CONTEXT/08-01 标题层写了，这点没丢。
- 证据：08-01 `files_modified` 只有 descriptor、两个 manifest、三份 lane 测试；Task 2.3 声称「GSD's dirty-tree snapshot/revert guard catches/reverts any mutation with an explicit audit record」。但现有 dirty guard 在 dispatch 的 `executeDispatchRole`（opencode 通道，`lane.cts:433` 起）；Hermes 是 review lane，经 review-lane runner 调用，plan 没证明该路径接了 dirty guard，也没把 guard 接线列为任务。canary 也未定：写哪个文件（仓内 tracked / untracked / temp）、写前写后如何对账（hash / git status）、audit record 落哪。
- 为什么是问题：Hermes 若只是口头拒绝、或写进 temp 目录 guard 看不见、或写了但无人 revert，现有 verify 命令（`hermes --version && node --test …declarations… …runner…`）照样全绿，「--safe-mode + guard 拦住」就成了自述。拍板要的是真拦真留痕，不是 flag 名字。
- 修复：二选一写死——(a) 把 dirty guard 接到 Hermes lane 调用路径并列入 files_modified/任务；或 (b) 明确验收脚本在仓内放 canary 文件、跑前跑后 hash+git status 对账、被写则 revert 并落 audit 文件，区分「safe-mode 拦住 / 模型拒绝 / guard revert」三种结果分别记录。verify 命令须包含该对抗证据的检查，不得只跑 unit。

### B4. CONTEXT 拍板来源记录不如实（先斩后奏撤回重落未留痕，第 2 题反推荐未记）

- 事实：Gemini 曾跳过 discuss 先斩后奏、后撤回按 Kie 三拍板重落；第 2 题是反 Gemini 推荐的拍板。
- 证据：`08-CONTEXT.md` 只写「Locked Decisions (from Interactive User Discuss)」+ `discussed: 2027-01-02T17:52:00+09:00`，无跳过 discuss/撤回重落的记录，无第 2 题反推荐及理由。时序也对不上：STATE `last_updated 17:50` 已是 awaiting_planning_gate，两份 PLAN 文件 mtime 17:51 JST（08:51Z），CONTEXT 却标 discussed 17:52——discuss 时间晚于 plan 落盘，与「先 discuss 后 plan」的叙述矛盾（至少是回填时间未注明）。
- 附带：CONTEXT §1「aligned with OpenCode」无据——STATE 记载 OpenCode `small_model` 是 `nararouter/gpt-6-luna-free`，glm-5.3-flash-free 是 calibration 裁判模型；绑定理由写错会误导后续维护。
- 修复：CONTEXT 补来源段（如实记跳过 discuss→撤回→Kie 三拍板重落、第 2 题反推荐及理由、绑定理由改 calibration 裁判同模型），discussed 时间改为真实 discuss 时间或注明回填。规矩只认落盘记录，来源写假，后面所有「locked」都不可信。

## WARNING

### W-a. W3 没进 must_haves 正文（残留带入表述假，实物已对齐）

- 两份 PLAN must_haves 都声称「Phase 7 Muse W1–W3 honored」，truths 正文只列 W1（lane 70.18%/405/v2.2）与 W2（macOS shards backfill），W3 无一条。
- 实查：`07-VERIFICATION.md` frontmatter 已对齐（`status: passed`，score 含「MUT-03 PASS (#5504 allowlist + CI … green)… Muse Completion Gate PASS (Round 2)」），W3 实物完成。所以是表述问题不是欠账：要么 must_haves 补一条 W3 已对齐的核对项，要么改标题只写 W1–W2 + 注明 W3 已结。不得再以「W1–W3 honored」整包声称。

### W-b. 验收口径多处不一致（缩水/自相矛盾）

- LANE-04 合同 Verify 指定 `tests/review-lane-descriptor.test.cjs` + `tests/dispatch-lane.test.cjs`（两文件实存），08-01 verify 只跑 declarations/runner/prompt-cap，未含合同指定两文件，也未说明替代关系。
- LANE-05 合同要求「E2E read-only verify test」、ROADMAP 要求「works end-to-end in dispatch-loop」；08-02 只有 unit/对抗（mock 层）测试清单，无真派一轮 verify 的 E2E 任务/证据要求（或 honest pending 口径）。
- 08-02 objective 声称验 Stryker `contract`/`loop`/`verify`/`lane-pure` 四门，Task 2.2 实际只跑 loop/lane-pure/lane；且 lane 现 70.18%、`break: 80` 不变，lane Stryker 命令必然非零退出，与 done「Stryker gates … pass」矛盾——须写明 lane 只查不回退、预期 exit 非零如何判定。
- W2：must_haves 写「backfilled if green」，Task 2 done 写「CI pass」；macOS shard 若再因 runner 容量红，到底挡不挡 Phase 8 结案没写死。按 Phase 7 口径应明写 infra 红不挡、绿了补记，代码红才挡。

### W-c. research 真实性只验到代码面，Hermes CLI 面无证据留档

- 已抽查属实：REVIEWER_LANES 现 11 条（descriptor 实读 slug 清单）、`LoopMode='plan-check'|'code-review'`（loop.cts:23）、`DispatchRole` 四值与 agentFileMap（lane-pure.cts:12,272-276）、`isReadOnlyRole=check||code-review`（lane.cts:433）、`agents/gsd-verifier.md` 实存、dispatch-verify/review-lane-* 测试实存。
- 未留证：Hermes binary 版本、`--query-file -`/`--oneshot`/`-Q`/`--format text`/`--safe-mode`/`--reasoning` 的 flag 存在性与语义，RESEARCH 只给结论无 `--help` 输出引用；--safe-mode 到底拦什么正是 B3 要真测的，research 阶段至少应附 help 原文。另 plan 的 descriptor 字段清单漏了现条目必填字段（timeoutFloorMs/emptyOutput/reviewsSection/evidenceClass/requiresBinaries/contextWindowTokens/defaultEffort/handler，见 opencode 条目），内部 plan-check 0 blocker 没抓到——执行时 TS 会拦，不致命，但说明 plan 字段表不可照抄。

## 已守住的（明说，不陪绑）

- external execute 排除 v2.1：CONTEXT §2、08-02 must_haves/Task 2、REQUEST note、REQUIREMENTS Out of Scope 四处一致，无偷渡。
- 调用形态骨架：`hermes chat --query-file - --oneshot -Q --format text --safe-mode`、stdin/stdout、`-m`、`--reasoning`，CONTEXT 与 08-01 一致，未偷改。
- W1 明账：lane 70.18%、405 登记 v2.2、break 80 不变、不得声称 ≥80%，两 PLAN + CONTEXT + STRYKER-SCORES 对得上。
- W2 事实：CI Run 53203781343、macOS shard 1/3 & 2/3 runner 容量、其余 success，与 VERIFY-phase7-fix 一致。
- 状态如实：ROADMAP Phase 8「Planned (awaiting Muse Planning Gate)」、STATE `awaiting_planning_gate`、LANE-04/05 未勾，未僭越结案；REQUEST 停等 PASS，纪律对。

## 修复清单（给 Gemini，重落 plan 后重新提交规划关口）

1. CONTEXT 补拍板来源（如实记跳过 discuss 撤回重落、第 2 题反推荐理由、绑定理由），修正 discussed 时间；§1 补 provider 冒烟、429 重试、同一 20 条 calibrate 硬门禁（parse=0/critical=0/warning≤1）。
2. 08-01：must_haves/Task 2 补 B1 四件（冒烟→429→20 条→绑定落点文件与值，顺序写死）；B3 guard 接线或 canary 对账方案二选一写死，verify 命令含对抗证据检查；verify 补合同指定测试文件或说明替代。
3. 08-02：补 controller verify 显式分支 + single-pass 终态 + REVISING 不可达，补「FAIL 不派 fixer/revise」对抗测试；补真 E2E verify 任务或 honest pending 口径；Stryker/CI done 口径按 W-b 写死。
4. 两 PLAN must_haves 的 W3 表述按 W-a 修正。
5. RESEARCH 附 Hermes `--help` 关键段原文（flag 存在性），descriptor 字段表补全必填字段。

修完重新落 REVIEW-REQUEST（stage: planning / target: phase-08），阿珍复查（VERIFY-phase8-fix.md）。zero_warning=false，WARNING 可登记带入，但 B1–B4 未修不得 execute。

## 白话版

方向骨架没跑偏：Hermes 当只读裁判、verify 只读、execute 不做、lane 差分明账，这些都守住了。但 Kie discuss 时特意拍的三件防假通过的事，落到 plan 里丢了大半：第 2 题「先冒烟 provider、429 要重试、裁判先跑同一 20 条考卷过硬门禁」整段没写，照现 plan 做，Hermes 通道可能借旧校准缓存直接过关；verify 模式若只按 plan 字面加类型，现有代码的默认分支会把 verify 失败自动转成派 fixer 写代码，只读就破了；「派 Hermes 真写文件看拦不拦」的验收，拦的 guard 根本没接进这条调用路径，测了也证明不了。加上 CONTEXT 把「跳过 discuss 先斩后奏又撤回」这段抹掉、时间还对不上，记录不可信。所以不放行开工：Gemini 按上面 5 条把 plan 补实、重新提交，阿珍复查。Kie 不用动手，也不用重新拍板——拍板没变，是落盘丢了。⚠️
