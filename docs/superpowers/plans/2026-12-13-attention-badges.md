# 注意力徽章 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 笔记标题旁显示累计专注时长徽章、任务行尾显示累计 🍎 数，两视图覆盖、活体刷新、只读不扰编辑

**Architecture:** 纯聚合模型（buildBadgeModel）+ BadgeRegistry 复用 apple-stats 弄脏链路；三路渲染：实时预览行尾 CM6 widget、标题两视图统一 `.inline-title::after` + CSS 变量、阅读视图任务 post-processor 首渲 + WeakMap section 映射的 DOM 巡检刷新

**Tech Stack:** TypeScript、CodeMirror 6（@codemirror/state/view，Obsidian 运行时提供）、Obsidian Plugin API、vitest、esbuild

**Spec:** `docs/superpowers/specs/2026-12-13-attention-badges-design.md`

## Global Constraints

- 品牌（仓库 CLAUDE.md 最高优先）：一切用户可见字符串禁 pomodoro；本功能文案全英文
- 口径：只计 `isOwnDoneFocus(r, settings.author)`（src/records/stats.ts 共享谓词）；去重由 RecordIndex 提供
- vitest 钉 `TZ=Asia/Shanghai`（vitest.config.ts 不许删）；合入前 `TZ=UTC npm test` 复跑
- 样式进 styles.css，类名前缀 `at-badge-`；body 开关类 `at-badges-on`；标题 CSS 变量 `--at-badge-content`；深浅主题用 Obsidian CSS 变量
- minAppVersion 与 versions.json 不动；devDependencies 仅加 `@codemirror/state` `^6` 与 `@codemirror/view` `^6`
- `npm run lint` 0 error，warning 不超基线 2 条（均在 src/settings.ts）
- v1 无点击交互（仅 hover tooltip）；嵌入块与 hover popover 无徽章；零记录不显示
- DOM 契约（`.inline-title`、`li.task-list-item[data-line]`、getSectionInfo）缺失时静默降级不报错
- 不打 tag、不发 release；合入 main 即止（合并规程见用户级 CLAUDE.md）
- debounce 500ms（与 StatsBlockRegistry 同值）

## Review Focus

1. 标题挂着徽章时编辑标题并提交改名 → 文件名必须不变（contenteditable 陷阱，spike 实锤子 span 会污染）；Task 4 的 `::after` 机制 + Task 7 改名回归步骤钉死
2. 代码围栏内的假任务行 → 两视图都无徽章；Task 1 collectBadgeTasks 单测 + Task 7 GUI 步骤钉死
3. 嵌入块任务行与宿主文件同偏移的带 id 任务行 → 嵌入任务无徽章、宿主计数正确（错数字比没有更糟）；Task 5 sourcePath 跳过 + Task 7 嵌入夹具步骤钉死
4. 记录被删/日志清空/开关关闭 → 陈旧徽章处处消失（含 CSS 变量与 title 属性）；Task 1 零 entry 单测 + Task 4/5 upsert-remove + Task 7 GUI 步骤钉死
5. 锚点行尾真打字、undo、光标移动 → 文档与光标复原、装饰跟随、块引用可见性不变；Task 7 GUI 步骤钉死（spike 已验 precedent）

---

### Task 1: 纯聚合模型与文案（src/records/badges.ts）

**Files:**
- Create: `src/records/badges.ts`
- Test: `tests/badges.test.ts`

**Interfaces:**
- Consumes: `isOwnDoneFocus`（stats.ts）、`formatHeatmapTotal`（heatmap.ts）、`collectTaskLines`（anchor/taskLine.ts）、`SessionRecord`（types.ts）
- Produces:
  - `interface TaskBadge { count: number; minutes: number }`
  - `interface NoteBadge { minutes: number; count: number; tasks: Map<string, TaskBadge> }`
  - `type BadgeModel = Map<string, NoteBadge>`（key = 含 .md 的 vault 路径）
  - `buildBadgeModel(records: SessionRecord[], ownAuthor: string): BadgeModel`
  - `noteBadgeText(b: NoteBadge): string` / `noteBadgeTooltip(b: NoteBadge): string`
  - `taskBadgeText(t: TaskBadge): string` / `taskBadgeTooltip(t: TaskBadge): string`
  - `interface BadgeTaskLine { lineNo: number; blockId: string; badge: TaskBadge }`
  - `collectBadgeTasks(lines: string[], model: BadgeModel, path: string): BadgeTaskLine[]`

- [ ] **Step 1: 写失败测试**（tests/badges.test.ts，vitest）

```ts
import { describe, expect, it } from 'vitest'
import { buildBadgeModel, collectBadgeTasks, noteBadgeText, noteBadgeTooltip, taskBadgeText, taskBadgeTooltip } from '../src/records/badges'
import type { SessionRecord } from '../src/types'

const row = (over: Partial<SessionRecord> = {}): SessionRecord => ({
	kind: 'focus', title: '', startMs: 0, endMs: 0, durationMinutes: 25,
	status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '', ...over,
})

it('sums note-level and task-level anchors into the note total', () => {
	const m = buildBadgeModel([
		row({ taskPath: 'A.md', durationMinutes: 25 }),
		row({ taskPath: 'A.md', taskBlockId: 'apple-x', durationMinutes: 25 }),
		row({ taskPath: 'A.md', taskBlockId: 'apple-x', durationMinutes: 10 }),
	], 'me')
	expect(m.get('A.md')).toEqual({ minutes: 60, count: 3, tasks: new Map([['apple-x', { count: 2, minutes: 35 }]]) })
})

it('excludes peer, abandoned and break rows', () => {
	const m = buildBadgeModel([
		row({ taskPath: 'A.md', author: 'someone-else' }),
		row({ taskPath: 'A.md', status: 'abandoned' }),
		row({ taskPath: 'A.md', kind: 'break' }),
	], 'me')
	expect(m.size).toBe(0)
})
```

其余用例（同名风格逐个 it）：legacy `pomo-3zxx84` 进 tasks；taskPath null 忽略；文案精确值 `noteBadgeText(minutes 200) === '🍎 3h 20m'`、minutes 45 → `'🍎 45m'`、minutes 0 且 count 1 → `'🍎 0m'`、`taskBadgeText({count:3,minutes:75}) === '🍎 3'`、`noteBadgeTooltip({count:8,minutes:200,…}) === '8 focus sessions · 3h 20m'`、`taskBadgeTooltip({count:3,minutes:75}) === '3 sessions · 75m'`；collectBadgeTasks：``` 围栏内假任务行排除、无 blockId 行排除、model 无计数 id 排除、正常行返回 `{lineNo, blockId, badge}`

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/badges.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 badges.ts**

签名见 Interfaces。buildBadgeModel 单遍 records：谓词过滤 → taskPath 非 null → 累加 note 总量与 tasks map。collectBadgeTasks = `collectTaskLines(lines)` 过滤 `parsed.blockId !== null` 且 `model.get(path)?.tasks.get(blockId)` 命中。文案函数按 Step 1 精确字符串拼（formatHeatmapTotal 复用，不重写格式）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/badges.test.ts`
Expected: PASS 全绿

- [ ] **Step 5: Commit**

```bash
git add src/records/badges.ts tests/badges.test.ts
git commit -m "feat(badges): pure aggregation model and badge copy"
```

### Task 2: RecordIndex single-flight 加固

**Files:**
- Modify: `src/records/index.ts`（getAllRecords）
- Test: `tests/recordIndex.test.ts`（追加用例，复用既有 fake VaultIO）

**Interfaces:**
- Consumes: 既有 `RecordIndex(io, getSettings)` 与 fake IO
- Produces: `getAllRecords()` 形状不变；并发调用共享同一 in-flight promise

- [ ] **Step 1: 写失败测试**

```ts
it('shares one in-flight promise across concurrent callers', async () => {
  // fake io.list 包装计数 listCalls
  const [a, b] = await Promise.all([index.getAllRecords(), index.getAllRecords()])
  expect(listCalls).toBe(1)
  expect(a).toEqual(b)
})
// 另：串行两次调用仍各读一次（in-flight 结束后清空，mtime 缓存语义不变）
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/recordIndex.test.ts`
Expected: 新用例 FAIL（listCalls === 2）

- [ ] **Step 3: 实现**

`private inflight: Promise<IndexedRecord[]> | null = null`；getAllRecords 开头 `if (this.inflight) return this.inflight`；主体包进 async _closure_ 赋值给 inflight，`finally { this.inflight = null }`。其余逻辑不动

- [ ] **Step 4: 跑测试确认通过（含既有全部用例）**

Run: `npx vitest run tests/recordIndex.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/records/index.ts tests/recordIndex.test.ts
git commit -m "feat(records): single-flight getAllRecords for concurrent consumers"
```

### Task 3: CM 编辑器扩展（src/ui/badgeEditor.ts）+ devDeps

**Files:**
- Create: `src/ui/badgeEditor.ts`
- Modify: `package.json`（devDependencies 加 @codemirror/state ^6、@codemirror/view ^6）

**Interfaces:**
- Consumes: Task 1 `BadgeModel` / `collectBadgeTasks` / `taskBadgeText` / `taskBadgeTooltip`；obsidian `editorInfoField`
- Produces:
  - `badgeRefreshEffect: StateEffect<BadgeModel | null>`（`StateEffect.define`）
  - `badgeModelField: StateField<BadgeModel | null>`（缺省 null，遇 effect 更新）
  - `interface BadgeViewRegistry { add(view: EditorView): void; remove(view: EditorView): void }`
  - `badgeEditorExtension(views: BadgeViewRegistry): Extension`（= [badgeModelField, ViewPlugin]）

- [ ] **Step 1: 安装 devDeps**

Run: `npm install -D @codemirror/state@^6 @codemirror/view@^6`
Expected: package.json 出现两条 ^6；esbuild externals 已含这两包（不改 esbuild.config.mjs）

- [ ] **Step 2: 实现 badgeEditor.ts**

ViewPlugin.fromClass：构造时 `views.add(view)`、destroy 时 `views.remove(view)`；decorations 构建条件 = docChanged || viewportChanged || 模型变化（`u.startState.field(badgeModelField) !== u.state.field(badgeModelField)`）。构建算法：`path = view.state.field(editorInfoField).file?.path`；model 或 path 缺 → 空集；`lines = view.state.doc.toJSON()`；`collectBadgeTasks(lines, model, path)` 结果按可见行号过滤（visibleRanges 每段 `doc.lineAt(from).number .. lineAt(to).number`，lineNo 为 0-based 需 +1 比对）；命中行在 `doc.line(lineNo + 1).to` 加 `Decoration.widget({ widget, side: 1 })`；RangeSetBuilder 按 from 排序后 add。WidgetType 子类：toDOM 建 span class `at-badge-task`、textContent = taskBadgeText、title 属性 = taskBadgeTooltip；`ignoreEvent() = true`；`eq` 按文本+tooltip 比较。obsidian import 仅限 editorInfoField（胶水层，不进单测）

- [ ] **Step 3: 类型与构建门禁**

Run: `npm run build`
Expected: tsc 与 esbuild 均通过

- [ ] **Step 4: Commit**

```bash
git add src/ui/badgeEditor.ts package.json package-lock.json
git commit -m "feat(badges): CodeMirror end-of-line widget extension"
```

### Task 4: BadgeRegistry 与标题侧（src/ui/badgeRegistry.ts + styles.css）

**Files:**
- Create: `src/ui/badgeRegistry.ts`
- Modify: `styles.css`（追加两条规则）

**Interfaces:**
- Consumes: Task 1 模型与文案；Task 2 RecordIndex；Task 3 `badgeRefreshEffect` / `BadgeViewRegistry`
- Produces:
  - `interface BadgeRegistryDeps { app: App; index: RecordIndex; getSettings: () => Settings }`
  - `class BadgeRegistry implements BadgeViewRegistry`：`constructor(deps)`、`markDirty()`、`add(view)`、`remove(view)`、`currentModel(): BadgeModel | null`、`scheduleTitlePass()`、`dispose()`
  - 内部：lastModel 缓存、views Set、500ms debounce、body 类维护、titlePass（reading pass 由 Task 5 接入 flush/dispose）

- [ ] **Step 1: 实现 badgeRegistry.ts**

flush 顺序：`records = await index.getAllRecords()` → `buildBadgeModel(records, getSettings().author)` → lastModel = model → syncBodyClass()（`document.body.classList.toggle('at-badges-on', getSettings().showAttentionBadges)`）→ 每个活 view `dispatch({ effects: badgeRefreshEffect.of(model) })` → titlePass()。add(view) 登记并立即 dispatch lastModel（新编辑器不等下一轮弄脏）；remove 移除。markDirty 仿 StatsBlockRegistry（clearTimeout + setTimeout 500）。scheduleTitlePass = 300ms 延迟 titlePass（阅读视图标题挂载滞后，spike 实测）。titlePass：`app.workspace.getLeavesOfType('markdown')` 过滤 `leaf.getRoot() === app.workspace.rootSplit` 且 view instanceof MarkdownView；`it = view.containerEl.querySelector('.inline-title')`；enabled 且 `lastModel?.get(view.file.path)` 命中 → `it.style.setProperty('--at-badge-content', JSON.stringify(noteBadgeText(entry)))` + `setAttribute('title', noteBadgeTooltip(entry))`；否则 removeProperty + removeAttribute('title')。dispose：清 timer、移除 body 类、遍历 leaf 清 CSS 变量/title 属性、向活 view dispatch null（reading 徽章清理由 Task 5 接入）

- [ ] **Step 2: styles.css 追加**

```css
body.at-badges-on .inline-title::after {
	content: var(--at-badge-content, "");
	color: var(--text-accent);
	font-size: 0.6em;
	margin-left: 0.6em;
	vertical-align: middle;
}
.at-badge-task {
	color: var(--text-muted);
	font-size: 0.75em;
	margin-left: 0.5em;
	white-space: nowrap;
}
```

- [ ] **Step 3: 门禁**

Run: `npm run build && npm run lint`
Expected: 通过；lint 0 error、warning ≤ 2（style.setProperty 为动态值，不触 no-static-styles-assignment；若触发改用 setCssProps 并复跑）

- [ ] **Step 4: Commit**

```bash
git add src/ui/badgeRegistry.ts styles.css
git commit -m "feat(badges): registry orchestration and rename-safe title badge"
```

### Task 5: 阅读视图侧（src/ui/badgeReading.ts）

**Files:**
- Create: `src/ui/badgeReading.ts`

**Interfaces:**
- Consumes: Task 1 模型/文案、`parseTaskLine`（taskLine.ts）；obsidian `App` / `MarkdownPostProcessorContext` / `MarkdownView`
- Produces:
  - `annotateReadingSection(el: HTMLElement, ctx: MarkdownPostProcessorContext, app: App, model: BadgeModel | null, enabled: boolean): void`
  - `readingPass(app: App, model: BadgeModel | null, enabled: boolean): Promise<void>`
  - `removeReadingBadges(root: ParentNode): void`
  - 模块级 `WeakMap<Element, { lineStart: number; sourcePath: string }>` section 映射（不导出）

- [ ] **Step 1: 实现 badgeReading.ts**

共享 upsert helper `setTaskBadge(li, badge: TaskBadge | null)`：查 `:scope > .at-badge-task`；null → remove；否则建/更新 span（class `at-badge-task`、text = taskBadgeText、title = taskBadgeTooltip），有 `:scope > ul` 插其前否则 append。annotateReadingSection：`sec = ctx.getSectionInfo(el)`，缺 → return；定位宿主 leaf（getLeavesOfType('markdown') 中 `view.containerEl.contains(el)` 者）取 file.path，`ctx.sourcePath !== file.path` → 直接 return（嵌入块跳过，不记映射）；记 WeakMap(el, {lineStart: sec.lineStart, sourcePath: ctx.sourcePath})；`lines = sec.text.split('\n')`（**全文**，spike 实测）；el 内每个 `li.task-list-item`：`src = lines[sec.lineStart + Number(li.dataset.line)]`，NaN/undefined → 跳过；parseTaskLine → blockId → `model?.get(file.path)?.tasks.get(blockId)` → setTaskBadge（enabled false 传 null）。readingPass：preview 模式 rootSplit markdown leaf 逐个 `vault.cachedRead(file)` 拆行；leaf 内每个 `.markdown-preview-section` 查 WeakMap（缺或 sourcePath ≠ file.path → 跳过），同法复算 upsert；enabled false 时对该 leaf `removeReadingBadges`。data-line 缺失等 DOM 契约缺口一律静默跳过

- [ ] **Step 2: 门禁**

Run: `npm run build && npm run lint`
Expected: 通过

- [ ] **Step 3: 接线回 BadgeRegistry**

flush 在 CM dispatch 之后、titlePass 之前插入 `await readingPass(app, model, enabled)`；dispose 插入 `removeReadingBadges`（遍历 rootSplit markdown leaf 的 containerEl）；复跑门禁

- [ ] **Step 4: Commit**

```bash
git add src/ui/badgeReading.ts src/ui/badgeRegistry.ts
git commit -m "feat(badges): reading-view annotation with section-source scoping"
```

### Task 6: 设置开关与 main.ts 接线

**Files:**
- Modify: `src/settings.ts`（Settings 接口 + DEFAULT_SETTINGS + Appearance & author 组一个 toggle）
- Modify: `src/main.ts`（构造/注册/弄脏点/卸载）

**Interfaces:**
- Consumes: Task 4 BadgeRegistry、Task 3 badgeEditorExtension、Task 5 annotateReadingSection
- Produces: `Settings.showAttentionBadges: boolean`（默认 true）；插件生命周期内徽章全链路活体

- [ ] **Step 1: settings.ts 加开关**

接口加 `showAttentionBadges: boolean`（Appearance / multi-user reserve 段）；DEFAULT_SETTINGS true；设置页 Appearance & author 组加 toggle：name `Show attention badges`、desc `Cumulative focus time beside note titles and apple counts at task line ends`，onChange 走既有 save() 路径（仿同组邻居写法）

- [ ] **Step 2: main.ts 接线**

onload（statsBlocks 构造之后）：`this.badges = new BadgeRegistry({ app: this.app, index: this.recordIndex, getSettings: () => this.settings })`；`this.registerEditorExtension(badgeEditorExtension(this.badges))`；`this.registerMarkdownPostProcessor((el, ctx) => annotateReadingSection(el, ctx, this.app, this.badges.currentModel(), this.settings.showAttentionBadges))`；registerEvent `active-leaf-change` 与 `layout-change` → `this.badges.scheduleTitlePass()`；既有 `onLayoutReady` 回调内追加 `this.badges.markDirty()`（首渲）。弄脏点同址追加 `this.badges.markDirty()`：handleEngineEvent 两处写记录成功、finishStartup 写记录成功、vault create/modify/delete/rename 四事件（inRecordFolder 内）、saveSettings。**跨日心跳不接**（spec §6.5.2）。onunload 追加 `this.badges?.dispose()`

- [ ] **Step 3: 全量门禁**

Run: `npm test && npm run build && npm run lint`
Expected: 既有测试全绿（settings 快照类用例若断言 DEFAULT_SETTINGS 全键需同步补键）、build/lint 通过

- [ ] **Step 4: Commit**

```bash
git add src/settings.ts src/main.ts
git commit -m "feat(badges): settings toggle and plugin wiring"
```

### Task 7: GUI 活体验证（dev-vault + CDP）

**Files:**
- Create: `/tmp/at-gui/recount.mjs`（独立对账脚本，仓库外）
- 临时夹具（dev-vault，验证后删）：`Badge Embed Host.md`、`Badge Embed Source.md`、`Badge Bulk Test.md`
- Modify: 无仓库文件（symlink 临时改向，验证后还原）

**Interfaces:**
- Consumes: Task 1–6 全部产物；/tmp/at-gui/cdp.mjs（eval/evalfile/shot/key/inserttext；CDP_TARGET 默认 dev-vault）
- Produces: 验证证据（截图 /tmp/at-gui/badge-*.png + 对账输出），无代码产物

- [ ] **Step 1: 准备现场**

worktree 内 `npm run build`；`ln -sfn <worktree 根> dev-vault/.obsidian/plugins/apple-timer`（原指向主仓根，记住原值）；Obsidian 已带 9222 端口运行（spike 遗留）则 CDP `disablePlugin('apple-timer') → enablePlugin('apple-timer')` 重载新产物；**每次查 DOM 前先 shot 强制产帧**（遮挡窗口 rAF 节流陷阱）

- [ ] **Step 2: 独立对账脚本**

recount.mjs：自行正则解析 dev-vault/Apple/*.md 记录行（不复用插件代码），复刻跨文件去重（键 startMs|endMs|kind|author、路径序保留首个）与 isOwnDoneFocus 口径（author 取 dev-vault data.json 的 settings.author），按 (taskPath, taskBlockId) 聚合 count/minutes、按 taskPath 聚合笔记总量；输出 JSON。与两视图徽章 DOM 文本逐一比对（标题 `🍎 {total}`、任务 `🍎 {count}`），Tasks Test.md 的 cook 行预期 🍎 1（0m 会话）、标题预期 🍎 0m

- [ ] **Step 3: 行为清单（CDP 逐项）**

围栏假任务无徽章（两视图）；无记录任务无装饰；行尾 inserttext 真打字光标正确 + undo 复原 + 块引用可见性 A/B（disable/enable 插件对照）；嵌入夹具：Host 第 N 行嵌 Source、Host 同偏移 N 有带 id 任务行 → 嵌入任务两视图无徽章、宿主任务计数正确；分屏双 leaf 同时刷新；secondsMode 完成一次 5 秒会话后徽章 +1（活体刷新）；删除该记录行后徽章回落（陈旧清除）；开关关闭 → 徽章/CSS 变量/title 属性/body 类全消、重开恢复；编辑标题提交改名 → 文件名不变（改名安全回归）；1200 行 Badge Bulk Test 打字无感知卡顿

- [ ] **Step 4: 主题截图**

浅（moonstone）深（obsidian）各截两视图：badge-01-live-light.png、badge-02-read-light.png、badge-03-live-dark.png、badge-04-read-dark.png；截完还原 moonstone

- [ ] **Step 5: 清理与还原**

删三个临时夹具；symlink 还原指向主仓根；CDP 重载 apple-timer（回到主仓产物）；确认 dev-vault 用户夹具（Tasks Test.md、Stats Block Test.md、Apple/ 含用户 12-11 三行）逐字节未动；**请用户以普通方式重启 Obsidian 关闭 9222 调试端口**（spec §7.6）

- [ ] **Step 6: Commit（如有验证期修复）**

```bash
git add -A src tests styles.css
git commit -m "fix(badges): GUI verification findings"
```

### Task 8: 三语 README 与总门禁

**Files:**
- Modify: `README.md`、`README-CN.md`、`README-ZH.md`（以仓库实际三语文件名为准）

**Interfaces:**
- Consumes: Task 1–7 完成态
- Produces: 文档与门禁证据；随后按用户级规程合入 main（pull → merge → 验证 → 不 push），合入后登记簿对应条目销 [done]

- [ ] **Step 1: 三语各加「Attention badges」节**

内容：两画面说明、口径（只计自己完成的专注、与热力图同谓词）、开关名、已知限制（无锚点盲区、嵌入块与 hover 弹窗无徽章、笔记改名依赖自动更新链接设置）；链接一律绝对 URL（目录渲染规则）；中文叙述全角标点、段末不落句号

- [ ] **Step 2: 总门禁**

Run: `npm test && TZ=UTC npm test && npm run build && npm run lint`
Expected: 全绿；lint 0 error、warning ≤ 2

- [ ] **Step 3: Commit**

```bash
git add README*.md
git commit -m "docs: document attention badges in three READMEs"
```