# Milestone v2.0 范围决定（2026-12-29 01:57 JST 用户拍板）

用户选**方案 A**，拆两个 phase：

- **Phase 1**：13 条 WARNING 还账 + AUTO_MODE/PHASE_NUMBER 接线（小修快清，文档小项顺手清不单独成 phase）
- **Phase 2**：变异测试门禁 + 模型口径校准程式 + logbook 权限分离 + milestone integration check dispatch 只读 lane

**LANE-04（Hermes）/ LANE-05（execute 外包）放 v2.1**，v2.0 不做。

## 三问答复

1. 范围：方案 A（先加固 + 还清 13 条，扩展功能延后）。理由：先证明闸门骗不过，再扩大外包。
2. 变异测试边界：只跑 `src/dispatch-*.cts` 核心文件认可；**变异分数门槛写死 ≥80%**，不定门槛等于 soft gate。
3. test:unit Windows 挂起：**维持 targeted + CI 全量**，v2.0 不修 runner，登记 WARNING 继续挂。

## 模型

主力模型 `nararouter/gpt-6-luna-free` 为**用户本人选定**（2026-12-29 01:57 JST 确认）。模型校准程式以此为基准模型建样本集；今后换模型先跑校准测偏差。

## 协议

zero_warning=false；三个关口照常（规划方向审查 / 完成全审 / 里程碑跨 phase 对账）；结案权在终审。
