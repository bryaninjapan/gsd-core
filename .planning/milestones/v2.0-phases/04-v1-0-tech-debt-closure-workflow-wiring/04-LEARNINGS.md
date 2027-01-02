---
phase: 04-v1-0-tech-debt-closure-workflow-wiring
extracted_at: "2026-12-29T20:15:00Z"
artifacts_read:
  - 04-CONTEXT.md
  - 04-01-PLAN.md
  - 04-02-PLAN.md
  - 04-01-SUMMARY.md
  - 04-02-SUMMARY.md
  - 04-VERIFICATION.md
  - 04-REVIEW.md
  - STATE.md
missing_artifacts:
  - 04-UAT.md
---

# Phase 4 Learnings: v1.0 Tech Debt Closure & Workflow Wiring

## 1. Decisions

- **Fail-closed `hasExplicitPassMarker` + `loadDispatchStateStrict` hardening (`DEBT-02`, `DEBT-04`)**: Required `## Result` (`plan-check`) or `## Summary` (`code-review`) immediately before standalone `PASSED`/`No issues found.`, stripped `~~~` fences and 4-space/tab blocks, rejected multi-line contradictions (`PASSED` followed by `BLOCKERS REMAIN` / `CRITICAL:`), flagged `WR-*`/`IN-*` declared `BLOCKER`/`CRITICAL` as schema drift, and validated every nested field in `DISPATCH-STATE.json` (`maxRounds <= 10`, `arbitrationHistory`, `pendingConflict`, `configSnapshot`, `forcedRuns`).
  - **Why**: Prevents external models from accidentally passing via prose mentions of `PASSED`, quoted blocks, or downgraded severity labels.
  - **Source**: `04-01-SUMMARY.md`, `04-VERIFICATION.md`
- **Atomic `rename-to-claim` stale lock + strict CAS `callerSeq !== diskSeq` (`DEBT-03`)**: Replaced non-atomic stale lock unlink with `retryRenameSync` claim + token-verified `finally` cleanup, and tightened CAS so any `callerSeq !== diskSeq` aborts rather than overwriting newer state.
  - **Why**: Eliminates race conditions when two controller processes attempt stale lock recovery concurrently.
  - **Source**: `04-02-SUMMARY.md`, `04-VERIFICATION.md`
- **Per-round baseline dirty separation (`roundBaselineDirtyFiles` vs `verifyDirtyFiles` vs `fixerOnlyDirtyFiles`)**: Persisted `verifyDirtyFiles` separately from `fixerOnlyDirtyFiles` across rounds and re-snapshotted `roundBaselineDirtyFiles` before each verify step.
  - **Why**: Prevents verify-generated artifacts from polluting `fixerDiffFiles` on resume and prevents false dirty-tree refusals in multi-round loops.
  - **Source**: `04-02-SUMMARY.md` (`WR-01`), `04-VERIFICATION.md`
- **Explicit workflow fail-closed gates (`DEBT-01`)**: Aligned `AUTO_MODE`/`PHASE_NUMBER` across `plan-phase.md`, `code-review.md`, and `code-review-fix.md`, moved `workflow.code_review` gate before dispatch, and added fail-closed checks for malformed `workflow.dispatch_loop.enabled` and missing `DISPATCH-STATE.json`.
  - **Why**: Stops workflows from silently continuing after a failed or uninitialized dispatch-loop run.
  - **Source**: `04-02-SUMMARY.md`, `04-VERIFICATION.md`

## 2. Lessons

- **Never swallow Pass 2 rollback errors (`restoreFromSnapshotDir`)**: When a snapshot restore fails mid-way and rollback itself errors, throwing an explicit combined error prevents silent half-restored state.
  - **Context**: `DEBT-05` hardening in `src/dispatch-verify.cts`.
  - **Source**: `04-01-SUMMARY.md`
- **Do not silently fall back on missing/unmatched `--slot` in `resolve`**: When `--action conflict` is called with an omitted or unmatched `--slot`, failing closed avoids marking the wrong conflict or claiming success on a no-op.
  - **Context**: `04-REVIEW.md` `WR-02` fix in `gsd-core/bin/gsd-tools.cjs`.
  - **Source**: `04-02-SUMMARY.md`
- **Share constants (`MAX_DISPATCH_ROUNDS = 10`) instead of duplicating**: Duplicating `maxRounds <= 10` across `loop.cts` and `lane.cts` caused drift until `04-REVIEW.md` `CR-01` unified them.
  - **Source**: `04-02-SUMMARY.md` (`CR-01`)

## 3. Patterns

- **Token-verified lock `finally` cleanup + `rename-to-claim`**: Write `<pid>:<ts>:<rand>` into lock files, verify ownership before `unlinkSync`, and use `renameSync` before unlinking stale locks.
  - **When to use**: File-based locks (`DISPATCH-LOOP.lock`, `DISPATCH-STATE.json.lock`) on Windows & POSIX.
  - **Source**: `04-02-SUMMARY.md`, `04-VERIFICATION.md`
- **Real `executeDispatchRole` prompt-cap regression test**: Test `refuseIfOverCap` through the full `executeDispatchRole` path (not just unit helper) so `configGet` key forwarding (`review.max_prompt_tokens*`) stays wired.
  - **When to use**: Any config-driven guard whose keys pass through an adapter (`configGet`).
  - **Source**: `04-02-SUMMARY.md`, `04-VERIFICATION.md`

## 4. Surprises

- **`lint-removed-but-needed.cjs` & `lint-workflow-shellcheck` on Windows**: `npm run lint:ci:checks` hits a Windows temp-path git error in `lint-removed-but-needed.cjs` (`C:\u{5C}`) and `lint-workflow-shellcheck` is Linux-CI-only, while `eslint`, `lint:skill-deps`, `lint:generated-sync`, and `lint-shipped-contract` all pass on Windows.
  - **Source**: `04-VERIFICATION.md`

---

## 大白话翻译

Phase 4 的核心就是**把 v1.0 留下的 12 笔技术债全部还清**：
1. **堵住「假通过」**：以前模型在正文里随口写句 `PASSED`（哪怕后面跟着 `BLOCKERS REMAIN`）或者把 `BLOCKER` 悄悄标成 `WR-01` 都可能蒙混过关；现在必须有规范标题紧挨着通过标记，前后矛盾直接拒收，前缀和严重度对不上也记成漂移。
2. **修好并发锁与脏文件误判**：抢过期锁改用原子 `rename` 防并发踩踏，状态序号 `stateSeq` 严格比对；把「原本就脏的文件」、「verify 跑出来的文件」和「fixer 改的文件」分开记账，多轮重跑不再自己拦自己。
3. **把工作流参数接严实**：`plan-phase`、`code-review`、`code-review-fix` 统一传 `--auto` 和期号，配置写歪或没生成状态文件直接报错停下，不再静默放行。

---

## 规范与 Skill 收录建议

1. **全局规范（`~/.gemini/config/AGENTS.md`）**
   - Phase 4 实践中提炼的「Fail-Closed 优先」「修漏洞同步收紧默认值/不绕开」「状态标记如实」已在前面写入全局 `AGENTS.md` 第 6 节，无需重复新增。
2. **仅限当前工作区规范（`gsd-core/AGENTS.md`）**
   - `npm run lint:ci:checks` 中 `lint-workflow-shellcheck` 仅在 Linux CI 运行，Windows 侧验证以 `npm run lint` + `node scripts/run-static-checks.cjs` + `tests/dispatch-*.test.cjs` 为准（已在第 1 节覆盖，保持即可）。
3. **Skill 沉淀建议**
   - Phase 4 属于内部还账与接线修复，无新增跨项目通用流程，不单独打包 Skill。
