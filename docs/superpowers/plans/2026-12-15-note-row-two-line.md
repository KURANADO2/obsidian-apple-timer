# 速记框两行布局 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 速记框展开时拆两行——输入框独占一行让 placeholder 全文可见，第二行按钮 + 常驻灰字「Esc = count only」教会跳过方式

**Architecture:** 纯骨架结构 + CSS 改动：noteRowEl 内加两个子容器（输入行 / 动作行），行为、引擎、数据契约零改动。验证走 CDP 测量断言（现状 RED → 改后 GREEN）+ 行为复验

**Tech Stack:** TypeScript（obsidian 胶水）、styles.css、vitest（回归）、/tmp/at-gui/cdp.mjs（GUI 断言）

**Spec:** `docs/superpowers/specs/2026-12-15-note-row-two-line-design.md`

## Global Constraints

- 用户可见字符串禁止 pomodoro；样式只走 styles.css 的 at- 前缀类，无内联样式
- placeholder 文案不变：`What pulled you away? (optional)`；hint 文案固定：`Esc = count only`
- 骨架一次建好原则不变：输入框与监听不在 render 重建路径里；noteArmed 复位逻辑原样
- 按键行为零改动：Enter/Esc/IME 守卫（noteKeyAction）、disarm、render 门控原样
- 数据契约、引擎、presence、版本号零改动；vitest 的 env.TZ 钉与 .npmrc 不许删
- 合并前 `npm test`（含 DST 门禁）+ `npm run build` 全绿

## Review Focus

1. 默认侧栏宽度下 placeholder 仍截断 → 断言 input.clientWidth ≥ canvas measureText(placeholder)（Task 1 脚本钉死）
2. 窄面板下 hint 截断或把按钮挤出溢出 → 220px 叶宽下 row.scrollWidth ≤ clientWidth（Task 1 脚本）
3. 两行结构破坏每秒重渲染下的输入保留 → 打字停 10s 值不变（Task 1 脚本）
4. 重构后 Esc/空回车/有字回车/IME 组合态行为回归 → 脚本复放键序列断言框开合与落盘（Task 1 脚本）
5. 展开中 phase 离开 focus 框不收 → 脚本 abandon 后断言 row 无 at-note-open（Task 1 脚本）

---

### Task 1: 两行骨架 + CSS + hint，CDP 断言 RED→GREEN

**Files:**
- Modify: `src/ui/timerView.ts`（buildSkeleton 的 noteRowEl 段，约 222-238 行）
- Modify: `styles.css`（at-note-row / at-note-input / at-note-btn 段）
- Create: `/tmp/at-gui/quicknote-layout.mjs`（CDP 断言脚本，测试产物不入仓库）

**Interfaces:**
- Consumes: 现有 noteRowEl/noteInputEl/noteArmed/disarmNote/onNoteKeydown/render 门控
- Produces: DOM 结构 `.at-note-row > .at-note-line-input > input.at-note-input` 与 `.at-note-row > .at-note-line-actions > (button.at-note-btn ×2 + span.at-note-hint)`；类名与文案按 Global Constraints 固定

- [ ] **Step 1: 写 CDP 断言脚本（失败测试）**

`/tmp/at-gui/quicknote-layout.mjs`，evalfile 形式，断言清单（返回 JSON，任一 false 即 RED）：

```js
// 前置：ribbon 开面板 → Start → 点 Interrupted +1 展开框
// A 截断：input.clientWidth >= Math.round(ctx.measureText(input.placeholder).width)
//   （ctx.font 取 getComputedStyle(input) 的 fontSize+fontFamily）
// B hint：span.at-note-hint 存在、textContent === 'Esc = count only'、offsetParent 非 null、
//   自身 scrollWidth <= clientWidth（不截断）
// C 两行：input 与 hint 的 getBoundingClientRect().top 差 > 10px（确不在同一行）
// D 输入保留：input.value = 'layout probe'，sleep 10500，值不变且 row 仍 open
// E 行为复放：Esc → row 关；再点 Interrupted → 开；空 Enter → 关；
//   再点 → 开；value='x' + composing Enter(isComposing:true) → 仍开且值不变；
//   plain Enter → 关；Abandon → phase Ready 且 row 无 at-note-open
// F 窄面板：临时把面板所在 workspace-leaf style.width='220px'（测试操纵，结束还原），
//   row.scrollWidth <= row.clientWidth；actions 行允许换行但 hint 不截断
```

- [ ] **Step 2: 现状 RED**

装当前构建于隔离 vault（/tmp/at-quicknote-vault，插件目录换本工作树产物），经用户同意带 9222 端口重启 Obsidian 并开该 vault；跑脚本
Expected: A=false（162px < 约 208px）、B=false（hint 不存在）；其余行为项 true

- [ ] **Step 3: 实现骨架两行结构**

buildSkeleton：noteRowEl 内先建 `div.at-note-line-input` 容纳现有 input（监听不变），再建 `div.at-note-line-actions` 容纳现有两按钮（noteBtn 闭包改挂到 actions 容器）+ `span.at-note-hint`（text 固定 `Esc = count only`）。其余逻辑零改动

- [ ] **Step 4: 实现 CSS**

styles.css：`.at-note-row.at-note-open` 改 `flex-direction: column; align-items: stretch; gap: 6px`；`.at-note-line-input { width: 100% }`、input width:100%；`.at-note-line-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; align-items: center }`；`.at-note-hint { color: var(--text-muted); font-size: 0.75rem; flex-shrink: 0 }`（极窄时整 span 换行到按钮下方，不截字）

- [ ] **Step 5: 构建 + 装 vault + GREEN**

`npm run build`；cp main.js styles.css 入隔离 vault 插件目录；CDP 重载（重启或 reload 命令）后跑脚本
Expected: A–F 全 true

- [ ] **Step 6: 回归门禁**

Run: `npm test && npm run lint && npm run build`
Expected: 653+2 全绿；lint 0 errors（既有 2 warnings 在未改动文件）；build 绿

- [ ] **Step 7: 请用户普通重启 Obsidian 关端口**

- [ ] **Step 8: Commit**

```bash
git add src/ui/timerView.ts styles.css
git commit -m "fix(panel): two-line quick-note row — full placeholder visible, persistent Esc skip hint"
```