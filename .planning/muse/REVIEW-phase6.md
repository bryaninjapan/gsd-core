# REVIEW-phase6 — Phase 6 规划关口终审（round 1）

- 对象：gsd-core Milestone v2.1 Phase 6（CI-01 / WIN-01 / SEC-01..03），stage=planning，zero_warning=false
- 请求：REVIEW-REQUEST.md modified_at 2026-12-30T09:44:51Z；领取 2026-12-30T18:46:31+09:00
- 材料：PROJECT / REQUIREMENTS / ROADMAP / STATE / 06-CONTEXT / 06-01-PLAN / 06-02-PLAN / 两份 opencode plan-check jsonl（实读）
- 判定：**PASS**（BLOCKER 0，WARNING 3，next: proceed）

## 方向五项逐条

1. **locked decision 未被偷改**：v2.1 三阶段顺序、CI-01 硬门、WIN-01 两轮停损、lane 80% 提取策略、LANE-05 只读 verify、execute 排除——plan 全部照锁执行。06-01 wave 1（CI+WIN）、06-02 wave 2 depends_on 06-01，CI 基线先于 anti-cheat 改码，与 CONTEXT「before Phase 7 mutation」一致。无偷改。
2. **research 真实性**：无 RESEARCH 文件，本阶段也不需要；关键事实（$0 budget、HEAD 9a267684d、calibration 失败）均在 note 明账披露。calibrate 失败后改走 direct read-only opencode plan-check 并写明「without bypassing calibration」——初审手段降级如实登记，不冒充 dispatch-loop 真派，可接受；终审结论不依赖该初审。
3. **残留带入**：v2.0 遗留逐条对账——CI 全量 test:unit→CI-01、WIN-01、IN-01→SEC-01、IN-03→SEC-02、GATE-04 W1（合同 JSON fail-open + extra entry）→SEC-03，全部进 Phase 6 must_haves；contract 缓冲 83–85% 与 lane 80%→Phase 7、LANE-04/05→Phase 8，均有归宿，无静默丢弃。
4. **验收未缩水（主体）**：CI-01 要求 job 级 ubuntu-latest test:unit + lint:ci:checks 双 success 并记录 run ID/URL；SEC-01 无条件 verifyCalibratedModel、缺失/过期/漂移全 fail-closed 且不 spawn；SEC-02 root 与 candidate 双 realpath（含 basename 命中）；SEC-03 缺失/不可读/损坏/非数组/空 entries 全在 spawn 前 fail-closed + extra entry 拒收 + 对抗回归测试。均 ≥ REQUIREMENTS 口径。自动化 verify 命令有两处弱于 done 文本，见 WARNING 1。
5. **范围未膨胀**：只改 run-tests.cjs、lane.cts、integration-lane.cts 及对应测试；无 mutation、Hermes、execute 混入。

## 真派证据（opencode 初审）

- Round 1：ses_d39ab8ae6ffeqqEx5JIyr42qNu，jsonl 首行 sessionID 与 note 一致，文件 09:42:40Z–09:43:22Z，FAIL（1 BLOCKER skipCalibrationForTest + 5 WARNING）。
- 修复落盘：06-01-PLAN 09:43:48Z、06-02-PLAN 09:43:51Z（R1 之后）。
- Round 2：ses_d39aa0b40ffe2anxpR76BNALWO，jsonl 首行一致，09:44:13Z–09:44:32Z，VERDICT PASS。
- 请求 09:44:51Z。时间链 plan < R1 < 修复 < R2 < 请求，完整不断链。

## WARNING（zero_warning=false，不挡开工，登记完成关口必查）

1. **自动化 verify 弱于 done**：06-01 Task 1 的 automated 只查 `gh run list --limit 1` 的 conclusion（不限 workflow、非 job 级），Task 2 的 Select-String 是 `Round 1|Round 2|Stop-loss` 三选一命中即可。执行者若只跑 automated 命令，可能在 test.yml 未绿 / triage 只写一轮时误判完成。完成关口我按 done 文本查：job 级双 success + run ID/URL、triage 两轮证据齐全，automated 结果不算数。建议 execute 时顺手把两条 verify 改严。
2. **SEC-01 措辞留缝**：06-02 action 写「Remove skipCalibrationForTest from ExecuteRoleOptions (if unused elsewhere)」。must_haves truth 已写死无条件校验、无 caller bypass，完成关口以 truth 为准：src 内 grep `skipCalibrationForTest` 须为 0，测试改走真实 calibration fixture，不许以「别处在用」保留开关。
3. **STATE/ROADMAP 状态滞后**：STATE 仍写「0 plans yet / ready to plan」、ROADMAP Phase 6 仍「Context ready」，与已提交两份 plan 不符。execute 开始时同步更新，避免状态如实性在完成关口被记账。

## 总评

方向正确、残留全带入、验收主体不缩水、真派时间链完整。**可进 execute**，开工条件：06-01 Task 1 是 human-action checkpoint，需用户先在 GitHub 启用 fork Actions（plan 已写明入口），其余 autonomous。三个 WARNING 登记完成关口逐条查。

**白话版**：这一阶段计划没跑偏——先把 CI 全量测试跑绿（v2.0 欠的账），Windows 测试挂起只给两轮排查、查不出就登记不拖进度，再把三个防作弊小洞（校准可绕过、符号链接逃逸、合同文件损坏被忽略）堵死。实际后果：可以开工，唯一需要你动手的仍是去 GitHub 点一下启用 Actions。影响范围：只动三个文件加测试，不碰 Phase 7/8。⚠️
