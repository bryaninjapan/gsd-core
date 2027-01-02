# GSD 个人实战操作手册（大白话版）

> 这份手册只写给**你自己**看，不掺杂给 AI 看的八股文。记住一件事：**平时 90% 的事，AI 会按你定好的规矩主动问你、带着你走，你不用背指令。**

---

## 一、你电脑上已经配好了什么？（不用每次重设）

你现在相当于已经给所有新项目装好了 3 个“全局自动挡”：
1. **干活习惯（`AGENTS.md`）**：要求 AI 说中文、有话直说不拍马屁、给你选项时必须标出推荐答案、小改动直接改、大页面才起预览并照顾手机端；修安全边界和缺陷必须 Fail-Closed 收紧，不允许“只加不改”绕过去。
2. **GSD 流程卡点（`GEMINI.md`）**：
   - **第 1 节（规划前确认 & 必落盘）**：每个阶段进计划前先问你；`discuss` / `research` 结论必须落盘成 `<NN>-CONTEXT.md` / `<NN>-RESEARCH.md`，写计划时强制读取引用，不许凭聊天记忆瞎编。
   - **第 2–5 节（校验、审查与收尾）**：写完计划必须过校验（禁 `--skip-verify`）；写完代码必须先自动查 Bug 修完再找你验收；做完核对文件齐不齐。
   - **第 6 节（阿珍监理独立审查协议）**：**仅当项目存在 `.planning/muse/` 目录时自动启用**（普通项目不误伤）。在“规划关口”和“完成关口”先过完内部自检，再写 `.planning/muse/REVIEW-REQUEST.md`，用 5 分钟 `schedule` 定时器等 `.planning/muse/REVIEW-DONE.md`，按 `BLOCKER` 必改、`zero_warning` 项目 `WARNING` 同等阻断、满 3 轮或问题数不降写 `ARBITRATION.md` 停损交给你拍板。
3. **默认开关（`defaults.json`）**：已经帮你把“计划自检、结果验证、代码审查、自动提交文档、多 AI 隔离改代码”全默认打开了。**开新项目不用再调一遍，直接用就行。**

---

## 二、开新项目时，只看这 4 条路

```mermaid
flowchart TD
    A["准备开干"] --> B{"你手里有什么？"}
    B -->|"啥也没有，从零做"| C["新目录里跑 /gsd-new-project"]
    B -->|"想研究别人的 GitHub 项目再自己重写"| D["先把别人代码 clone 到参考文件夹"]
    D --> D1["参考文件夹里跑 /gsd-map-codebase"]
    D1 --> D2["新开空文件夹，参考报告跑 /gsd-new-project"]
    B -->|"手里已有半成品/老项目，想接着改"| E["老项目文件夹里跑 /gsd-onboard"]
    B -->|"想对标/重建已有成品软件（如 Windows 软件）"| F["分析目录里用 REA + Ghidra 拆解出技术分析报告.md"]
    F --> F1["新开空文件夹，把报告放进 docs/"]
    F1 --> F2["跑 /gsd-ingest-docs 一键转成 GSD 规划后开干"]
```

### 1. 从零做全新项目
- 在空文件夹里直接发：`/gsd-new-project`
- **注意**：这一步已经自带第一个大版本的规划了，**不要**同时再发 `/gsd-new-milestone`。等第一个大版本做完归档了，才用 `/gsd-new-milestone` 开下一版（比如 v1.1 / v2.0）。

### 2. 把别人的 GitHub 仓库拉下来，先研究再另起炉灶重做
1. 先把别人的 GitHub 仓库拉到本地一个参考文件夹（把链接发给 AI 让它帮你 `git clone` 也行）。
2. 在那个参考文件夹里跑：`/gsd-map-codebase`
   - AI 会派出几个“侦察兵”，从技术选型、整体架构、代码质量、潜在坑点 4 个方向把原项目扒个底朝天，在 `.planning/codebase/` 写出 **7 份研究报告**。
   - 如果原项目特别复杂、文件绕来绕去，可以补一句 `/gsd-graphify` 让它画一张代码关系图谱。
3. **另开一个全新的空文件夹**，把刚才研究出来的需求/想法喂给它，跑 `/gsd-new-project` 从零建你自己的版本。

### 3. 在别人或自己原有的代码上直接改/重构
- 在那个老项目文件夹里直接跑：`/gsd-onboard`
- 它会自己按顺序做三件事：先摸清老代码现状 → 再把老项目原本的文档吸收进来 → 最后帮你建好 GSD 规划，直接就能往下推进。

### 4. 对标或重建一款已有软件（例如 Windows 原生软件 IDM）
核心原则：**拆解归拆解，写代码归写代码，两个文件夹彻底分开**，别在分析工具的目录里直接写新业务代码。
1. **第一步（先拆解取证，在任意分析目录）**：用 **REA MCP + Ghidra** 把目标软件的结构、协议、核心逻辑拆解清楚，整理成一份结构化的**技术分析报告（`.md`）**。
2. **第二步（另开干净新项目，一键转成规划）**：
   - 新建一个空白项目文件夹，把刚才那份技术分析报告放进 `docs/` 目录；
   - 运行 **`/gsd-ingest-docs`**，GSD 会自动把报告吃进去，直接生成 `.planning/` 里的全套规划文件；
   - 之后就和正常项目一样，按 `discuss → plan → execute → code-review → verify` 一步步往下做。

---

## 三、一个阶段（Phase）从头到尾怎么走？

### 懒人托管路线（推荐：`discuss` 完一句 `/goal` 跑到底）
1. 先跑 **`/gsd-discuss-phase <N>`**（如有需要再跑 `/gsd-plan-phase --research-phase <N>`），把边界聊透并确认已落盘 `<NN>-CONTEXT.md` / `<NN>-RESEARCH.md`。
2. 聊完直接发下面这一句精简版 **`/goal`** 指令（不用再贴长段协议，`GEMINI.md` 第 6 节已经写死）：
   ```text
   /goal 执行 Phase <N>，严格遵守 GEMINI.md 第 6 节独立审查协议（本项目 zero_warning：<true/false>）。
   ```
3. 接下来 AI 会自己跑完「写计划 → 内部校验 →（若存在 `.planning/muse/` 则自动发 `REVIEW-REQUEST.md` 等阿珍监理过关）→ 写代码 → 自动代码审查修 Bug →（若存在 `.planning/muse/` 再过完成关口终审）→ 交付给你验收」。

---

### 手动分步路线（想每步亲自盯盘时）
1. **动笔写计划前（AI 会先停下来问你）**
   - 需求还没想太清楚 → 选 `/gsd-discuss-phase`（AI 陪你一问一答把需求聊透，并落盘 `<NN>-CONTEXT.md`）。
   - 技术方案拿不准 → 选 `/gsd-plan-phase --research-phase`（让 AI 先查资料出 `<NN>-RESEARCH.md` 调研报告，**先不写计划**，改调研比改计划省事得多）。
   - 啥都清楚了 → 直接进 `/gsd-plan-phase` 写计划。
2. **写计划 + 自动检查**
   - 写完计划后 AI 会自己派检查员挑刺，直到没问题为止（不允许跳过检查）。每次改计划都会自动 Git 提交一次留底，不会把第一版弄丢。
   - 若项目有 `.planning/muse/`，会自动走规划关口独立审查。
3. **动手写代码**
   - 跑 `/gsd-execute-phase <阶段号>`，AI 会拆出多个子代理按顺序写完代码，并自动写好工作总结和核对报告。
   - **任务太大别一把梭**：如果这阶段拆出了很多子任务，先敲 `/gsd-execute-phase <阶段号> --wave 1` 只做第 1 批；确认能跑通后，再敲 `--wave 2` 做第 2 批，稳步推进。
4. **先让 AI 自己查 Bug 并修掉（只要这步写了代码）**
   - 跑 `/gsd-code-review <阶段号> --fix --auto`
   - AI 会自己当审稿人找 Bug/安全隐患，找到就自己改，改完再复查，最多自动循环 3 轮（若项目有 `.planning/muse/`，之后会再过完成关口独立终审）。
5. **最后找你验收 + 兜底检查**
   - 跑 `/gsd-verify-work <阶段号>`，AI 会一项一项带你确认功能好不好用。
   - 如果测出还有没收尾的小毛病，跑 `/gsd-audit-uat` 列出来，你点头后让 AI 跑 `/gsd-audit-fix` 自动修完。
   - 收工前如果发现少了文档或测试，让 AI 跑 `/gsd-validate-phase <阶段号>` 或 `/gsd-health` 补齐就行，**不需要你人工去补文件**。

---

## 四、长任务防翻车：跨天开工与换新对话

1. **隔天继续做之前，先体检再写新代码**
   - 昨天做到一半关电脑、今天重开时，**别急着写新功能**。
   - 开工第一句直接发：**“先帮我跑一下 `/gsd-health`，再跑一遍现有的构建/测试，确认昨天留下的代码没报错再继续。”**
2. **聊太久觉得 AI 开始忘事/变笨了，立刻换新对话**
   - 别硬撑同一个长对话，按这三步无损接力：
     1. 在**当前旧对话**里敲：`/gsd-pause-work`（把当前进度和下一步存到硬盘）；
     2. **新开一个空白对话窗口**；
     3. 在**新对话**里敲：`/gsd-resume-work`（新对话里的 AI 读档后满血接着干）。
   - 想中途看对话是不是快撑爆了，随时敲 `/gsd-health --context`；超过 60%–70% 就按上面三步换新对话。

---

## 五、万一想临时改开关怎么办？（`/gsd-config` 大白话对照）

平时不用碰它，你的全局默认设置已经是最稳的组合。只有当**某一个项目**你想换换口味时，才在那个项目里发 `/gsd-config`（或加 `--advanced`）：

- **“我不想让它总停下来问我确认，想让它自己一路干完”**
  → 用 `/gsd-config --advanced` 把运行模式从“交互模式（`interactive`）”改成“全自动模式（`yolo`）”。
- **“这个项目太贵了想省点额度” / “这个项目特别核心，要上最强脑子”**
  → 直接发 `/gsd-config --profile budget`（省钱档）或 `/gsd-config --profile quality`（最强档）；平时保持默认的 `inherit`（跟你当前选的模型一致）最省心。
- **“我怕 AI 把主分支代码改乱，想让每个阶段单独开个 Git 分支”**
  → 跑 `/gsd-config` 里的分支策略，把默认的“不切分支（`none`）”改成“按阶段建分支（`phase`）”。
- **“我觉得它把任务拆得太碎了（或者太粗了）”**
  → 用 `/gsd-config --advanced` 把拆解粒度（`granularity`）从“标准（`standard`）”改成“粗一点（`coarse`）”或“细一点（`fine`）”。

---

## 六、大版本做完了怎么收尾、怎么把经验留给下个项目？

1. **版本收尾三步走**
   - 确认这个版本的所有阶段都做完了 → 跑 `/gsd-audit-milestone` 做一次总检查（看有没有漏需求、模块之间有没有接不上）→ 没问题后跑 `/gsd-complete-milestone` 正式归档并打 Git 标签 → 之后才能跑 `/gsd-new-milestone` 开下一个大版本。
2. **把踩过的坑留给以后用**
   - **别直接去翻以前改废的旧草稿（`archive/`）当新项目教材**，里面很多是被打回的错误思路，喂给新项目反而会带偏 AI。
   - 大版本或重要阶段做完时，跑一次 **`/gsd-extract-learnings`**，让 AI 把真正有效的设计决定、踩坑教训提炼出来。
   - 想跨项目自动记住这些经验，还可以配合 `/gsd-mempalace-capture` 存进记忆库，或者直接让我帮你整理成一个新的全局 Skill。

---

## 七、新项目接入阿珍监理（半自动，一次性）

巡检只盯已登记的项目路径，新项目不会自动被发现。接入就三步，缺一不可：

1. **goal 里带上接入句**（在 Antigravity 里发给 Gemini）：
   ```text
   /goal 执行 Phase <N>，严格遵守 GEMINI.md 第 6 节独立审查协议（本项目 zero_warning：<true/false>）。若项目尚无 .planning/muse/ 目录，先建好并在回复里告诉我完整路径，等我确认阿珍巡检已接入后再放 REVIEW-REQUEST.md。
   ```
2. **把路径转告阿珍**：Gemini 报出 `.planning/muse/` 完整路径后，你发给阿珍，阿珍把路径加进巡检并确认接入。
3. **回 Gemini 一声「已接入」**：它才放 `REVIEW-REQUEST.md`，阿珍 hook 退避接单终审（活跃期 5 分钟，闲置逐步拉长到 12 小时封顶，有请求重置回 5 分钟）。

**为什么等确认不能省**：巡检没盯上就放请求，等于没人接单，Gemini 会一直等 `REVIEW-DONE.md` 等不到——这就是假完成的一种。

**停损仲裁时你只做一件事**：满 3 轮还有 BLOCKER 或问题数不降，巡检会发消息找你拍板。你定口径（放开/收紧/改合同/破例修一轮），结论写进 `.planning/muse/ARBITRATION.md`，Gemini 读完改名归档为 `ARBITRATION-<对象>-decided.md` 再开工——不改名巡检会被仲裁文件挡住不接新请求。

**经验（2026-12-28 Phase 3 五轮终审）**：`zero_warning` 零容忍会逼施工方谎报全修完；放开后只守 BLOCKER、WARNING 登记下一阶段，反而两轮真清零。默认 `zero_warning: false`，核心项目才开 true。

**三个关口**：规划关口（plan 落盘后方向审查）、完成关口（summary 落盘后全审对账）、**里程碑关口**（`/gsd-audit-milestone` 后、`/gsd-complete-milestone` 归档前，跨 phase 对账，target 写 `milestone-<版本>`）。归档打标签是不可逆动作，终审 PASS 才可执行。里程碑收尾 goal 模板：
   ```text
   /goal 先运行 /gsd-audit-milestone 审计 Milestone <版本>，严格遵守 GEMINI.md 第 6 节独立审查协议（本项目 zero_warning：false）：audit 完成后、/gsd-complete-milestone 之前放里程碑关口 REVIEW-REQUEST.md（stage: completion，target: milestone-<版本>）等阿珍终审 PASS，PASS 后才执行 /gsd-complete-milestone 归档。
   ```

**默认启动流程（2026-12-29 拍板）**：新 milestone / 新 Phase 默认先 discuss 落盘 CONTEXT → 按需求判断 research（新技术/外部 API 才做，纯还账不做）→ plan 后续流程。不再停下来问启动方式，goal 另有指示以 goal 为准（GEMINI.md 第 1 节）。

**全流程图（三关口，ASCII 等宽字体）**：

```text
开工先读 .planning/muse/ 最新 *-ADVICE.md 与未归档 ARBITRATION.md（不等用户转告）
  → discuss（人+Gemini，结论落 CONTEXT.md）
  → research（Gemini，按需落 RESEARCH.md）
  → plan（Gemini 写 PLAN.md）
  → 【规划环】dispatch 派 opencode（只读）
        ↑ finding 回来，dispatch 计数
        dispatch 派 opencode plan-reviser 修 → 再派 opencode 复查（只看 diff+上轮 finding）
        停损：问题清零→出环；不下降或满3轮→停，找你仲裁
  → 【关口一】muse阿珍终审规划（CONTEXT/RESEARCH/PLAN+规划环记录；hook 退避接单 5分×6→30分×2→2时×3→12时，有请求重置）
        PASS 才准 execute；ISSUES 退回 Gemini 修，修完重新送审
  → execute（Gemini 写代码）
  → 【代码环】dispatch 派 opencode code-review（只读）+ dispatch 真跑 verify 命令
        ↑ dispatch 派 opencode code-fixer 修（每修必带回归测试）→ 复查
        停损同上
  → verification + summary（Gemini 写，但只能标 pending_external_review）
  → 【关口二】muse阿珍终审完成（代码、测试证据、summary 对账）
        PASS 后 Gemini 才准标 Complete；ISSUES 退回代码环
  → audit-milestone（Gemini 审计；integration checker 经 dispatch 派 opencode 只读深查，按接口面拆跑并带 session 证据，Gemini subagent 只做预扫清单、判定不算审查结论）
  → 【关口三】muse阿珍终审里程碑（跨 phase 对账、WARNING 登记、数字核对、integration checker 真派证据链）
        PASS 才准 complete-milestone 归档；ISSUES 退回修手续/补证据
  → complete-milestone（归档打标签）
```

---

## 八、阿珍与 Gemini 交锋几回合？项目边界怎么定？（2026-12-30）

**回合数**：一个 phase 正常 2–4 回。discuss（Gemini 出选项、你拍板，一回）→ plan（内部环初审 + 阿珍规划关口终审，ISSUES 退回修，通常 1–2 轮）→ execute（Gemini 干活 + 内部代码环修）→ 完成关口终审（1–2 轮）。实测 home-repo Phase 1：规划 2 轮、完成 1 轮 PASS。复查满 3 轮还有 BLOCKER 或问题数不下降就停损找你仲裁，不无限磨。

**边界不是吵出来的，是三层文件定死的**：
1. **基线**（设计文档 + 已拍板决策，如 D1–D6/B1–B5）：方向边界，你拍板冻结，谁都不许重开；discuss 只谈实施细节。
2. **REQUIREMENTS / ROADMAP**：每 phase 做什么、验收什么，保真关口对过账才转正。
3. **CONTEXT.md**：discuss 定的实施细节，plan 必须照着写。

阿珍终审就是拿这三层对账：plan 偷改基线、验收缩水、范围膨胀，抓到退回。边界内怎么实现是 Gemini 的事，阿珍不插手；越界才出手。

**你的角色只有两个**：discuss 时拍方向细节，停损时仲裁。其余回合阿珍与 Gemini 用 `.planning/muse/` 文件握手转（REQUEST → CLAIMED → DONE），巡检 cron 每 10 分钟查两个工作区，你不用传话、不用盯。Gemini 的 schedule 绑会话会无声熄灭，熄了戳它一句查 DONE 即可接上，状态全在文件里不丢。
