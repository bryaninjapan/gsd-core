# 决策记录：gsd-core 自有 Fork 冻结上游合并 & `.planning/` 入库（用户拍板）

- 日期：2027-01-02
- 拍板人：Kie
- 冻结基线 `HEAD`：`c8826ac84ac75ea1eff27a712feaefb72b38ef0b`（分支 `my-feature`）
- 状态：已拍板生效

## 拍板内容

1. **自有 Fork、不合并上游**：`gsd-core` 为自有 fork，**不再合并上游主干**；后续仅按需 `cherry-pick` 明确需要的修复。
2. **`.planning/` 状态正本入库**：移除 `.gitignore` 中的 `.planning/` 忽略项，将 `.planning/`（含 `.planning/muse/`、`STATE.md`、`ROADMAP.md`、`REQUIREMENTS.md`、各阶段计划与交接文件）提交并推送至 `origin/my-feature` 作为跨端唯一状态正本（保留 `.planning/.gsd-trace.jsonl` 与 `.planning/.mempalace-stage/` 本机忽略）。
3. **构建产物与临时文件清理**：`gsd-core/bin/lib/dispatch/` 已实测可由 `npm run build:lib`（清 `tsconfig.build.tsbuildinfo` 后 `tsc -p tsconfig.build.json`）字节级重建，纳入 `.gitignore`；清理本机 `.stryker-incremental-dispatch-*.json` 与 `gsd-core-planning.zip`；保留 `AGENTS.md` 待合并 `CLAUDE.md`。
