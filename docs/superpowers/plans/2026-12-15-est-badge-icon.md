# est 徽章去重与图标化（🎯）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 藏掉 dataview 的 est 裸值芯片，徽章改 🎯 图标成为估算唯一出口，无 dataview 时阅读视图剥原始字段文字

**Architecture:** 一条 CSS 按 dataview 的 data-dv-key 属性精确隐藏 est 芯片；badges.ts 文案换 🎯；badgeReading 的无条件 li 循环里剥原始 est 文本节点。数据契约零改动

**Tech Stack:** TypeScript、Obsidian API、CodeMirror 6、vitest、dataview（dev-vault 活体）

**Spec:** `docs/superpowers/specs/2026-12-15-est-badge-icon-design.md`（用户已确认；方案 A＋🎯）

## Global Constraints

- 记录行/任务子行/est 字段契约零改动；tests/recordFormat.test.ts 不许改
- 用户可见字符串禁 pomodoro；中文文档全角标点、段末不落句号
- 门禁：npm test ＋ TZ=UTC npm test 全绿、lint 0 errors、build 绿
- 永不 push；收尾合入 main（主仓 pull → merge → 门禁复跑 → 清理工作树）
- 工作树 `.claude/worktrees/est-badge-icon`；开工先 npm ci

## Review Focus

1. 没装 dataview 的阅读视图：原始 `(est:: 3)` 文字被剥，但 code/pre 里的同形文字不动——Task 2 实现＋Task 4 GUI（临时禁用 dataview）
2. 括号与方括号两种写法的 est 芯片都被藏，其他字段芯片不受影响——**终审修正**：阅读视图方括号只键名 span 带 data-dv-key，需容器 :has 规则；嵌入/hover 弹窗排除在外保留芯片——Task 2 CSS＋Task 4 GUI 矩阵（写法×视图×dataview×开关）
3. 徽章开关关闭时阅读视图仍剥原始文字（剥离与开关正交，child-line tagging 先例）——Task 2 实现位置＋Task 4 GUI
4. popout 窗口里 TreeWalker 用 li.ownerDocument 而非全局 document——Task 2 代码选择，Task 4 抽查
5. 🎯 文案三形态与 tooltip 箭头语义——Task 1 测试钉死

---

### Task 1: 徽章 🎯 文案（纯逻辑 TDD）

**Files:**
- Modify: `src/records/badges.ts`（taskBadgeText / taskBadgeTooltip）
- Test: `tests/badges.test.ts`（更新 est 形态断言）

**Interfaces:**
- Consumes: 现有 TaskBadge / TaskAppleStyle
- Produces: `taskBadgeText(t, style?, est?)`——est 有值且 count>0 → `🎯 ${est} · ${base}`；count=0 → `🎯 ${est}`；est null 照旧。`taskBadgeTooltip(t, est?)`——est 有值 → `Planned ${est} → ${t.count} sessions · ${t.minutes}m`；否则照旧

- [ ] **Step 1: 更新测试断言（RED）**：现有四条 est 用例期望值改为——'🎯 2 · 🍎×3'、'🎯 2 · 🍎🍎'、'🎯 2'、tooltip 'Planned 2 → 3 sessions · 75m'；无 est 用例不动
- [ ] **Step 2: 跑测试确认失败**：`npx vitest run tests/badges.test.ts`
- [ ] **Step 3: 实现文案替换**（badges.ts 两个函数的 est 分支）
- [ ] **Step 4: 跑测试确认通过**＋全量 `npm test`
- [ ] **Step 5: Commit**：`git commit -m "feat(est): target-icon badge copy replaces est word"`

### Task 2: 藏芯片 CSS ＋ 阅读视图原始文字剥离（胶水）

**Files:**
- Modify: `styles.css`（at-cal- 规则附近新增）
- Modify: `src/ui/badgeReading.ts`（readingPass 的无条件 li 循环）

**Interfaces:**
- Consumes: dataview 的 `data-dv-key` 属性（活体核实）；现有 readingPass 结构
- Produces: CSS `.dataview[data-dv-key="est"] { display: none; }`；badgeReading 内 `stripEstimateText(li)`——li.ownerDocument.createTreeWalker 收集文本节点（parentElement.closest('code, pre, .at-badge-task') 者拒），nodeValue 替换 `/\s*\(est:: [^)]*\)/g` 为 ''；在 readingPass 既有的「child-line tagging」无条件循环里对每个 li 调用（与徽章开关正交）

- [ ] **Step 1: CSS 规则**（含注释说明只藏 est、dataview 属性漂移时退化回重复显示）
- [ ] **Step 2: stripEstimateText 实现＋接线**（先收集节点再改值；enabled=false 路径也经过该循环）
- [ ] **Step 3: 验证**：npm run build 绿＋lint 0 errors＋npx vitest run 全绿
- [ ] **Step 4: Commit**：`git commit -m "feat(est): hide dataview estimate chip, strip raw field text in reading view"`

### Task 3: 三语 README 文案同步

**Files:**
- Modify: `README.md` / `README-CN.md` / `README-JP.md`

- [ ] **Step 1: 功能区徽章示例改 🎯**（EN `est 2`/`est 2 · 🍎×3` → `🎯 2`/`🎯 2 · 🍎×3`；CN/JP 同款），补一句芯片隐藏与查询不受影响
- [ ] **Step 2: Data format 估算段改口径**：「dataview 渲染 chip」改为「插件隐藏 dataview 的 est 芯片、🎯 徽章为唯一估算出口；file.lists FLATTEN 查询不受影响」
- [ ] **Step 3: 验证**：相对链接 grep 门禁＋三语结构对照；Commit：`git commit -m "docs: target-icon badge and chip hiding in three READMEs"`

### Task 4: GUI 活体＋全门禁

- [ ] **Step 1: 门禁**：npm test＋TZ=UTC npm test＋lint＋build；git diff main -- tests/recordFormat.test.ts 为空
- [ ] **Step 2: GUI（/tmp/at-gui/cdp.mjs，端口应仍开；若关则按约定请用户重启带端口）**：双视图 est 芯片消失（querySelectorAll('[data-dv-key="est"]') 全部 offsetParent null）、徽章 🎯 三形态、tooltip 箭头文案、其他字段芯片仍在（夹具加一个 (due:: …) 对照）
- [ ] **Step 3: 无 dataview 场景**：app.plugins.disablePlugin('dataview') → 阅读视图原始 `(est:: …)` 文字被剥、code 块内同形文字不动 → enablePlugin 复原
- [ ] **Step 4: 徽章开关关闭场景**：settings.showTaskApples=false 保存 → 阅读视图原始文字仍被剥 → 复原
- [ ] **Step 5: console 零 error；收尾请用户普通重启 Obsidian 关 9222**

### Task 5: 合入 main＋清理

- [ ] **Step 1: 主仓 pull origin main → merge worktree-est-badge-icon → 冲突当场解决**
- [ ] **Step 2: 主仓门禁复跑全绿**
- [ ] **Step 3: ExitWorktree/工作树清理＋分支删除；永不 push**