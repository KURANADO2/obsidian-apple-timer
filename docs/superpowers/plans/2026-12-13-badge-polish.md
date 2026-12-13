# 徽章二期微调 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 六条用户反馈微调：任务徽章独立开关、×N/重复苹果双形态、正常字号、子行芯片间距局部压缩、休息态直接启动专注、三语 README 同步

**Architecture:** 纯文案/判定函数 TDD（badges.ts / format.ts）→ 设置三件（总开关既有 + showTaskApples + taskAppleStyle）→ 渲染三路消费 style 与开关（CM widget / 阅读 span / 注册表 gate）→ 子行识别类 + scoped CSS → main 层隐式 skipBreak

**Tech Stack:** TypeScript、CodeMirror 6、Obsidian Plugin API、vitest、esbuild

**Spec:** `docs/superpowers/specs/2026-12-13-badge-polish-design.md`

## Global Constraints

- 品牌（仓库 CLAUDE.md）：用户可见字符串禁 pomodoro；新文案全英文
- 记录行/子行格式契约不动（tests/recordFormat.test.ts round-trip 与 legacy 用例原样通过）
- vitest 钉 `TZ=Asia/Shanghai` 不许删；合入前 `TZ=UTC npm test` 复跑
- `npm run lint` 0 error、warning ≤ 基线 2（src/settings.ts）
- minAppVersion 与 versions.json 不动
- 纯逻辑（形态文案、子行判定）零 obsidian import 走 TDD
- 不打 tag 不发 release；合入 main 即止、不 push

## Review Focus

1. repeat 形态大计数（如 60 颗）→ 换行不溢出不裁切；multiplier 保持单行（Task 1 文案长度断言 + Task 6 GUI 宽行截图）
2. 任务开关关、总开关开 → 标题徽章保留、任务徽章两视图全消；反之总开关关全消（Task 6 GUI 步骤钉死）
3. 休息**进行中**（非仅待开始）右键启动专注 → 隐式 skip 成功且不写 break 记录；专注运行/暂停仍拒绝（Task 6 GUI 步骤 + 引擎既有 skipBreak 无记录单测守着）
4. 子行识别类只命中苹果子行：记录行（`- 🍎 (title::…`）、普通任务、围栏内假子行都不加类 → log 文件芯片间距保持原样（Task 1 判定单测 + Task 6 GUI 对照）
5. 设置保存切换形态/开关 → 已挂载徽章不重载即换形态/消失（Task 6 GUI 步骤钉死）

---

### Task 1: 纯文案双形态与子行判定

**Files:**
- Modify: `src/records/badges.ts`（taskBadgeText + 导出 TaskAppleStyle）
- Modify: `src/records/format.ts`（新增 isAppleChildLine）
- Test: `tests/badges.test.ts`（改既有 taskBadgeText 用例 + 新增）、`tests/recordFormat.test.ts`（新增判定用例）

**Interfaces:**
- Produces:
  - `export type TaskAppleStyle = 'multiplier' | 'repeat'`（badges.ts）
  - `taskBadgeText(t: TaskBadge, style?: TaskAppleStyle): string`（缺省 multiplier）
  - `isAppleChildLine(line: string): boolean`（format.ts）

- [ ] **Step 1: 写失败测试**

```ts
// tests/badges.test.ts：既有 'formats the task badge text as an apple count' 改为：
it('formats multiplier style with a times sign', () => {
	expect(taskBadgeText({ count: 3, minutes: 75 })).toBe('🍎×3')
	expect(taskBadgeText({ count: 3, minutes: 75 }, 'multiplier')).toBe('🍎×3')
})
it('formats repeat style as one apple per session', () => {
	expect(taskBadgeText({ count: 3, minutes: 75 }, 'repeat')).toBe('🍎🍎🍎')
	expect(taskBadgeText({ count: 60, minutes: 1500 }, 'repeat')).toBe('🍎'.repeat(60))
})
// tests/recordFormat.test.ts 新增：
it('recognizes apple child lines only', () => {
	expect(isAppleChildLine('\t- [🍎:: 0m] (from:: 2026-12-13 10:53) - (to:: 2026-12-13 10:54)')).toBe(true)
	expect(isAppleChildLine('- [🍎:: 25m] (from:: x) - (to:: y)')).toBe(true)
	expect(isAppleChildLine('- 🍎 (title:: s) (start:: x) (end:: y) (dur:: 25) (status:: done) (kind:: focus)')).toBe(false)
	expect(isAppleChildLine('- [ ] task ^apple-abc123')).toBe(false)
	expect(isAppleChildLine('- [x] done ^apple-abc123')).toBe(false)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/badges.test.ts tests/recordFormat.test.ts`
Expected: FAIL（multiplier 断言收到旧 `🍎 3`；isAppleChildLine 不存在）

- [ ] **Step 3: 实现**

badges.ts：`export type TaskAppleStyle = 'multiplier' | 'repeat'`；taskBadgeText 按 style 分支（repeat = `'🍎'.repeat(t.count)`）。format.ts：`export function isAppleChildLine(line: string): boolean { return /^\s*-\s+\[🍎::/.test(line) }`

- [ ] **Step 4: 跑测试确认通过（含两文件既有用例）**

Run: `npx vitest run tests/badges.test.ts tests/recordFormat.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/records/badges.ts src/records/format.ts tests/badges.test.ts tests/recordFormat.test.ts
git commit -m "feat(badges): multiplier/repeat apple styles and child-line predicate"
```

### Task 2: 设置三件（接口 + 默认 + UI）

**Files:**
- Modify: `src/settings.ts`（Settings 接口、DEFAULT_SETTINGS、Appearance 组 toggle + dropdown）
- Test: `tests/settings.test.ts`（defaults 断言补两键）

**Interfaces:**
- Consumes: Task 1 `TaskAppleStyle`
- Produces: `Settings.showTaskApples: boolean`（默认 true）、`Settings.taskAppleStyle: TaskAppleStyle`（默认 'multiplier'）

- [ ] **Step 1: 写失败测试**

tests/settings.test.ts 的 DEFAULT_SETTINGS 断言对象补 `showTaskApples: true, taskAppleStyle: 'multiplier'`（toMatchObject 或等值断言按既有风格）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settings.test.ts`
Expected: FAIL（缺键）

- [ ] **Step 3: 实现**

接口在 showAttentionBadges 旁加两键（注释标 design 2026-12-13 polish）；DEFAULT true/'multiplier'；Appearance 组 showAttentionBadges toggle 之后加：toggle `Show apple counts on task lines` / desc `Cumulative completed-session apples at the end of anchored task lines`；dropdown `Task apple style` / desc `How the task apple count is drawn`，options `{ multiplier: 'Multiplier (🍎×3)', repeat: 'Repeated apples (🍎🍎)' }`，onChange 走既有 save()

- [ ] **Step 4: 跑测试确认通过 + 全量**

Run: `npx vitest run tests/settings.test.ts && npm test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts tests/settings.test.ts
git commit -m "feat(badges): task-apple toggle and style settings"
```

### Task 3: 渲染消费 style 与任务开关 + 字号

**Files:**
- Modify: `src/ui/badgeEditor.ts`（BadgeWidget 加 style、extension 加 getSettings、build gate）
- Modify: `src/ui/badgeReading.ts`（setTaskBadge/readingPass 加 style 参）
- Modify: `src/ui/badgeRegistry.ts`（flush/add 的 effective gate 含 showTaskApples；readingPass 传 style）
- Modify: `src/main.ts`（badgeEditorExtension 调用传 getSettings）
- Modify: `styles.css`（.at-badge-task font-size 1em；新增 .at-badge-repeat）

**Interfaces:**
- Consumes: Task 1 taskBadgeText/TaskAppleStyle；Task 2 两设置键
- Produces: `badgeEditorExtension(views: BadgeViewRegistry, getSettings: () => Settings): Extension`；`readingPass(app, model, enabled, style: TaskAppleStyle)`；widget/span 类 `at-badge-task` + repeat 时追加 `at-badge-repeat`

- [ ] **Step 1: 实现 badgeEditor.ts**

BadgeWidget 构造加 style 参；toDOM cls = repeat ? 'at-badge-task at-badge-repeat' : 'at-badge-task'；text = taskBadgeText(badge, style)；eq 比较加 style。build()：`const s = getSettings()`；`if (!s.showAttentionBadges || !s.showTaskApples) return builder.finish()`（空集）；hits 映射带 s.taskAppleStyle。extension 签名加 getSettings 并闭包传入

- [ ] **Step 2: 实现 badgeReading.ts / badgeRegistry.ts / main.ts / styles.css**

setTaskBadge(li, badge, style)：span className 同 widget 规则、textContent = taskBadgeText(badge, style)；readingPass 签名加 style 并透传（enabled 语义不变=任务徽章总 gate）。registry：flush 与 add 的 effective = `master && showTaskApples ? model : null`；readingPass 调用传 `this.enabled() && getSettings().showTaskApples` 与 style；titlePass 仍只看 master。main：`badgeEditorExtension(this.badges, () => this.settings)`。styles.css：`.at-badge-task { font-size: 1em; … }`（0.75em→1em，其余不动）；新增 `.at-badge-repeat { white-space: normal; }`

- [ ] **Step 3: 门禁**

Run: `npm run build && npm run lint && npm test`
Expected: 全过；lint 0 error / warning ≤ 2

- [ ] **Step 4: Commit**

```bash
git add src/ui/badgeEditor.ts src/ui/badgeReading.ts src/ui/badgeRegistry.ts src/main.ts styles.css
git commit -m "feat(badges): render apple style and task toggle, normal badge size"
```

### Task 4: 子行识别类与 scoped 芯片 padding

**Files:**
- Modify: `src/ui/badgeReading.ts`（readingPass 内按源行给 li 加/移除 at-child-line）
- Modify: `src/ui/badgeEditor.ts`（build 对可见行加 Decoration.line）
- Modify: `styles.css`（scoped padding 覆盖）

**Interfaces:**
- Consumes: Task 1 isAppleChildLine；Task 3 的 build/readingPass 结构
- Produces: DOM 类 `at-child-line`（两视图）；CSS 仅该类下压 dataview 芯片 padding

- [ ] **Step 1: 实现阅读侧 tagging**

readingPass 的 wrapper 循环内（annotateItems 之外或之内追加一遍）：`wrapper.querySelectorAll<HTMLElement>('li')` 逐个取 `data-line` → `lines[ls + dl]` → isAppleChildLine ? classList.add('at-child-line') : classList.remove('at-child-line')（幂等；data-line 缺失跳过）

- [ ] **Step 2: 实现 CM 侧行装饰**

build() 可见行循环内：isAppleChildLine(line.text) → `builder.add(line.from, line.from, Decoration.line({ class: 'at-child-line' }))`；与既有 widget add 保持 from 升序（line.from < line.to，同行先 line 后 widget）

- [ ] **Step 3: styles.css 追加**

```css
.at-child-line .dataview.inline-field-key,
.at-child-line .dataview.inline-field-value,
.at-child-line .dataview.inline-field-standalone-value {
	padding-left: 2px;
	padding-right: 2px;
}
```

- [ ] **Step 4: 门禁**

Run: `npm run build && npm run lint && npm test`
Expected: 全过

- [ ] **Step 5: Commit**

```bash
git add src/ui/badgeReading.ts src/ui/badgeEditor.ts styles.css
git commit -m "feat(badges): tag apple child lines and compress dataview chip padding"
```

### Task 5: 休息态直接启动专注

**Files:**
- Modify: `src/main.ts`（startTaskSession 门禁与 Notice 措辞）

**Interfaces:**
- Consumes: 既有 `engine.skipBreak()`（归 idle、不写记录）、`engine.getSnapshot()`
- Produces: 休息态（shortBreak/longBreak，无论 running）右键/`start-task` 命令直接启动专注；专注态拒绝文案准确

- [ ] **Step 1: 实现**

startTaskSession 开头门禁改：`const phase = this.engine.getSnapshot().phase`；`if (phase === 'shortBreak' || phase === 'longBreak') this.engine.skipBreak()`；`else if (phase !== 'idle') { new Notice('Apple Timer: a focus session is already running — finish or abandon it first'); return }`。其余逻辑不动（toggle 命令休息态语义保持）

- [ ] **Step 2: 门禁**

Run: `npm run build && npm run lint && npm test`
Expected: 全过（引擎单测不变）

- [ ] **Step 3: Commit**

```bash
git add src/main.ts
git commit -m "feat(timer): starting a task focus implicitly skips a pending or running break"
```

### Task 6: GUI 活体验证

**Files:**
- 临时：symlink 改向 worktree、验证后还原；临时夹具笔记（宽 repeat 行、子行对照）验证后删
- 证据：/tmp/at-gui/polish-*.png

**Interfaces:**
- Consumes: Task 1–5 全部；/tmp/at-gui/cdp.mjs（eval/evalfile/shot/front；**先 AXRaise dev-vault 窗口**防遮挡 rAF 节流）
- Produces: 验证证据，无代码产物

- [ ] **Step 1: 准备**

worktree `npm run build`；symlink 指 worktree；CDP 重载插件；确认引擎 idle（**用户若在跑会话则停下问用户，不得碰其引擎**）

- [ ] **Step 2: 形态与开关清单**

默认 multiplier 截图（任务行 `🍎×1`）；设置切 repeat → 不重载即变 `🍎`；临时夹具写 60 颗 repeat 行 → 换行不溢出截图；showTaskApples 关 → 任务徽章两视图消、标题徽章留；总开关关 → 全消；恢复默认

- [ ] **Step 3: 字号与子行间距**

任务徽章 computed font-size = 任务文字 font-size（1em 继承）；子行芯片 computed padding-left/right = 2px（两视图）；**log 文件（Apple/2026-12.md）阅读视图芯片 padding 仍 8px**（识别类未误伤）；截图对照

- [ ] **Step 4: 休息态启动**

5 秒会话（focusMinutes=5/60）完成 → 休息待开始：右键任务 start-task → 直接开始（无 Notice）、phase=focus、log 无 break 行；再完成一次 → 休息**进行中**（start break 后）右键 start-task → 同样直接开始；专注运行中右键 → 拒绝 Notice 新文案；恢复 focusMinutes=25；清理本次写入行与子行

- [ ] **Step 5: 清理还原**

删临时夹具；symlink 还原主仓；重载插件；用户夹具逐字节核对；**请用户普通方式重启 Obsidian 关端口**（若端口本次未开则免）

- [ ] **Step 6: Commit（如有验证期修复）**

```bash
git add -A src styles.css tests
git commit -m "fix(badges): polish GUI verification findings"
```

### Task 7: 三语 README 与总门禁

**Files:**
- Modify: `README.md`、`README-CN.md`、`README-JP.md`

- [ ] **Step 1: 三语同步**

设置表加两行（Show apple counts on task lines / Task apple style，默认 on / multiplier）；Attention badges 节补一句双形态与独立开关；Usage 或 Session discipline 处补「休息待开始或进行中时直接启动新专注会隐式跳过休息（不写记录）」；中文全角标点、段末不落句号

- [ ] **Step 2: 总门禁**

Run: `npm test && TZ=UTC npm test && npm run build && npm run lint`
Expected: 全绿、0 error、warning ≤ 2

- [ ] **Step 3: Commit**

```bash
git add README.md README-CN.md README-JP.md
git commit -m "docs: badge polish settings and break-skip behavior in three READMEs"
```