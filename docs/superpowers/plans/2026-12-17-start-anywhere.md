# 让专注随处可启动（start-anywhere）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** URI 一键拉起专注＋引擎事件对外广播＋面板任务速选扩为全库模糊搜索

**Architecture:** 三个零 obsidian import 的纯逻辑模块（URI 参数解析、广播映射、全库任务收集）走 vitest TDD；胶水全部落在 main.ts 与 taskPicker.ts 的既有接缝上（协议处理器注册、engine.on 纯订阅者、面板 pickTaskAnchor 接线），不动引擎、不动记录格式模块

**Tech Stack:** TypeScript、Obsidian Plugin API（registerObsidianProtocolHandler / workspace.trigger / metadataCache.listItems / cachedRead）、vitest

**Spec:** `docs/superpowers/specs/2026-12-17-start-anywhere-design.md`

## Global Constraints

- 一切用户可见字符串禁止 pomodoro（Notice、placeholder、README 正文；品牌规则 CLAUDE.md）
- 纯逻辑模块（src/uri.ts、src/broadcast.ts、src/anchor/vaultTasks.ts）零 obsidian import，vitest TDD
- 记录行格式契约零改动：不碰 src/records/format.ts；title 换行/控制字符在 URI 解析层压平
- 事件名 = `apple-timer:${TimerEventType}` 字面量，仅排除 `tick`；载荷 = TimerEvent 对象原样
- URI 非 idle（focus 运行/暂停、break 待开始/运行）一律忽略＋Notice，不打断当前时段
- URI 不带 minutes 继承面板一次性预设（不调 editPendingDuration）；带 minutes 才覆盖，钳制用 `clampDurationMs(ms, 'focus', settings.secondsMode)`
- 本次不新增命令、不新增设置项、不 bump manifest 版本号
- README 链接一律绝对 URL；三语（README.md / README-CN.md / README-JP.md）同步
- 工作树是新的，先 `npm ci`（仓库 .npmrc 已钉 legacy-peer-deps=true，不要删）
- 中文叙述全角标点、段末不落句号；代码与标识符内部半角

## Review Focus

1. URI 在专注/暂停/休息中到达 → 忽略＋Notice，当前时段分毫不动（Task 4 的 CDP 验证钉住）
2. 选中的任务在正编辑且有未保存改动的笔记里 → 读写走活编辑器，绝不 vault.modify 冲掉用户输入（Task 6 的脏缓冲用例钉住）
3. `title=a%0Ab` 这类多行 title → 压平成单行，记录行契约不破（Task 1 测试钉住）
4. `tick` 心跳永不广播，订阅者不被秒级事件轰炸（Task 2 测试＋Task 5 CDP 钉住）
5. 全库零未勾选任务、或笔记只含自定义状态 `[/]` → Notice 提示而非崩溃/误报（Task 3 测试＋Task 6 CDP 钉住）

---

### Task 1: URI 参数解析（纯逻辑）

**Files:**
- Create: `src/uri.ts`
- Test: `tests/uri.test.ts`

**Interfaces:**
- Consumes: 无（首个任务；先跑 `npm ci` 装依赖）
- Produces: `parseStartParams(params: Record<string, string>): { minutes: number | null; title: string }`——Task 4 消费

- [ ] **Step 1: 装依赖（新工作树无 node_modules）**

Run: `npm ci`
Expected: 成功退出（.npmrc 的 legacy-peer-deps 生效，无 ERESOLVE）

- [ ] **Step 2: 写失败测试**

```typescript
import { describe, expect, test } from 'vitest'
import { parseStartParams } from '../src/uri'

describe('parseStartParams', () => {
	test('valid integer minutes', () => {
		expect(parseStartParams({ minutes: '45' })).toEqual({ minutes: 45, title: '' })
	})
	test.each(['0', '-3', '45.5', 'abc', ''])('invalid minutes %j → null', (v) => {
		expect(parseStartParams({ minutes: v }).minutes).toBeNull()
	})
	test('missing minutes → null', () => {
		expect(parseStartParams({}).minutes).toBeNull()
	})
	test('huge value passes through — clamping is the glue layer job', () => {
		expect(parseStartParams({ minutes: '99999' }).minutes).toBe(99999)
	})
	test('title trimmed', () => {
		expect(parseStartParams({ title: '  写周报  ' }).title).toBe('写周报')
	})
	test('title newlines and control chars flattened to single spaces', () => {
		expect(parseStartParams({ title: 'a\n\nb\tc\u0000d' }).title).toBe('a b c d')
	})
	test('missing title → empty string', () => {
		expect(parseStartParams({ minutes: '25' }).title).toBe('')
	})
})
```

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/uri.test.ts`
Expected: FAIL（Cannot find module '../src/uri'）

- [ ] **Step 4: 实现**

`src/uri.ts` 导出 `parseStartParams`，签名见 Interfaces。规则：minutes 仅 `/^\d+$/` 且数值 > 0 才接受，否则 null；title 先 `replace(/[\u0000-\u001f\u007f]+/g, ' ')` 再 trim（连续控制字符压成一个空格）。文件头注释注明「零 obsidian import，URI 入口的边界净化层（spec §5.1）」

- [ ] **Step 5: 跑测试确认通过**

Run: `npx vitest run tests/uri.test.ts`
Expected: PASS（7 例）

- [ ] **Step 6: Commit**

```bash
git add src/uri.ts tests/uri.test.ts
git commit -m "feat(uri): pure start-param parsing with title control-char flattening"
```

---

### Task 2: 广播映射（纯逻辑）

**Files:**
- Create: `src/broadcast.ts`
- Test: `tests/broadcast.test.ts`

**Interfaces:**
- Consumes: `TimerEventType`（src/types.ts 既有，12 个字面量）
- Produces: `shouldBroadcast(type: TimerEventType): boolean`、`broadcastName(type: TimerEventType): string`——Task 5 消费

- [ ] **Step 1: 写失败测试**

```typescript
import { describe, expect, test } from 'vitest'
import { broadcastName, shouldBroadcast } from '../src/broadcast'
import type { TimerEventType } from '../src/types'

const ALL: TimerEventType[] = [
	'focus-started', 'focus-completed', 'focus-abandoned',
	'break-started', 'break-completed', 'break-skipped',
	'paused', 'resumed', 'interruption', 'interruption-noted', 'duration-edited',
]

describe('shouldBroadcast', () => {
	test.each(ALL)('%s → true', (t) => {
		expect(shouldBroadcast(t)).toBe(true)
	})
	test('tick is never broadcast (per-second heartbeat, not a state change)', () => {
		expect(shouldBroadcast('tick')).toBe(false)
	})
})

describe('broadcastName', () => {
	test('prefixes the engine event name verbatim', () => {
		expect(broadcastName('focus-completed')).toBe('apple-timer:focus-completed')
		expect(broadcastName('duration-edited')).toBe('apple-timer:duration-edited')
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/broadcast.test.ts`
Expected: FAIL（Cannot find module '../src/broadcast'）

- [ ] **Step 3: 实现**

`src/broadcast.ts`：`shouldBroadcast` 即 `type !== 'tick'`；`broadcastName` 即模板串 `apple-timer:${type}`。文件头注释注明事件名是对外契约、改名会破坏订阅者（spec §3.4）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/broadcast.test.ts`
Expected: PASS（13 例）

- [ ] **Step 5: Commit**

```bash
git add src/broadcast.ts tests/broadcast.test.ts
git commit -m "feat(broadcast): pure event-name mapping, tick excluded"
```

---

### Task 3: 全库任务收集（纯逻辑）

**Files:**
- Create: `src/anchor/vaultTasks.ts`
- Test: `tests/vaultTasks.test.ts`

**Interfaces:**
- Consumes: `collectTaskLines(lines: string[]): CollectedTaskLine[]`、`ParsedTaskLine`（src/anchor/taskLine.ts 既有，已跳代码围栏、只认标准 checkbox）
- Produces: `interface VaultTaskItem { path: string; lineNo: number; parsed: ParsedTaskLine }`、`buildVaultTaskItems(files: { path: string; content: string }[]): VaultTaskItem[]`——Task 6 消费

- [ ] **Step 1: 写失败测试**

```typescript
import { describe, expect, test } from 'vitest'
import { buildVaultTaskItems } from '../src/anchor/vaultTasks'

describe('buildVaultTaskItems', () => {
	test('merges open tasks across files, keeping path and line number', () => {
		const items = buildVaultTaskItems([
			{ path: 'A.md', content: '- [ ] alpha\n- [x] done\n- [ ] beta' },
			{ path: 'B.md', content: 'text\n- [ ] gamma' },
		])
		expect(items.map((i) => [i.path, i.lineNo, i.parsed.text])).toEqual([
			['A.md', 0, 'alpha'], ['A.md', 2, 'beta'], ['B.md', 1, 'gamma'],
		])
	})
	test('checked [x] and [X] are excluded', () => {
		expect(buildVaultTaskItems([{ path: 'A.md', content: '- [x] a\n- [X] b' }])).toEqual([])
	})
	test('task lines inside code fences are excluded', () => {
		expect(buildVaultTaskItems([{ path: 'A.md', content: '```\n- [ ] fake\n```\n- [ ] real' }])
			.map((i) => i.parsed.text)).toEqual(['real'])
	})
	test('custom checkbox states are not parsed (shared parser only knows standard ones)', () => {
		expect(buildVaultTaskItems([{ path: 'A.md', content: '- [/] half\n- [-] cancelled' }])).toEqual([])
	})
	test('empty input → empty list', () => {
		expect(buildVaultTaskItems([])).toEqual([])
		expect(buildVaultTaskItems([{ path: 'A.md', content: 'no tasks here' }])).toEqual([])
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/vaultTasks.test.ts`
Expected: FAIL（Cannot find module）

- [ ] **Step 3: 实现**

`src/anchor/vaultTasks.ts`：逐文件 `collectTaskLines(content.split('\n'))`，过滤 `!parsed.checked`，映射成 `{ path, lineNo, parsed }`，按文件序＋行序拼接。零 obsidian import

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/vaultTasks.test.ts`
Expected: PASS（5 例）

- [ ] **Step 5: Commit**

```bash
git add src/anchor/vaultTasks.ts tests/vaultTasks.test.ts
git commit -m "feat(anchor): pure vault-wide open-task collection"
```

---

### Task 4: URI 胶水接线（main.ts）

**Files:**
- Modify: `src/main.ts`（onload 内 addCommand 块之后注册处理器；新增私有方法 handleUriStart）

**Interfaces:**
- Consumes: Task 1 的 `parseStartParams`；既有 `clampDurationMs(ms, 'focus', secondsMode)`（src/timer/duration.ts）、`anchorFromActiveFile(app)`（src/anchor/editor.ts）、`this.sound.unlock()`、`this.engine.editPendingDuration(ms)` / `startFocus({ title, anchor })`
- Produces: 协议入口 `obsidian://apple-timer?minutes=45&title=…`；私有方法 `handleUriStart(params: Record<string, string>): void`（CDP 验证直接调它）

- [ ] **Step 1: 接线**

onload 里（addCommand 块之后）：

```typescript
this.registerObsidianProtocolHandler('apple-timer', (params) => this.handleUriStart(params))
```

私有方法（行为矩阵照 spec §5.1，非 idle 一律拒绝；minutes 为 null 时**不调** editPendingDuration，引擎自然消费面板预设）：

```typescript
private handleUriStart(params: Record<string, string>): void {
	if (this.engine.getSnapshot().phase !== 'idle') {
		new Notice('Apple Timer: already in a session')
		return
	}
	const { minutes, title } = parseStartParams(params)
	this.sound.unlock()
	if (minutes !== null) {
		this.engine.editPendingDuration(clampDurationMs(minutes * 60_000, 'focus', this.settings.secondsMode))
	}
	this.engine.startFocus({ title, anchor: anchorFromActiveFile(this.app) })
}
```

补 import：`parseStartParams`、`clampDurationMs`（Notice、anchorFromActiveFile 已在 main.ts 引入则不重复）

- [ ] **Step 2: 编译验证**

Run: `npm run build`
Expected: tsc 与 esbuild 均成功

- [ ] **Step 3: CDP 验证（Review Focus 1）**

Obsidian 以 `--remote-debugging-port=9222` 启动，/tmp/at-gui/cdp.mjs 工具链。页面上下文执行：

```javascript
const p = app.plugins.plugins['apple-timer']
// idle 启动：minutes=1 → focus 运行，sessionTotalMs=60000
p.handleUriStart({ minutes: '1', title: 'uri test' })
// 断言 engine.getSnapshot().phase === 'focus'、title === 'uri test'
// 非 idle 拒绝：再发一次 → phase/endsAtMs 不变，出现 Notice
p.handleUriStart({ minutes: '99' })
// 断言 snapshot 与上次完全一致
// 收尾：abandon 清场
```

Expected: idle 启动成功；非 idle 调用后快照逐字段不变
手动项（记入验证清单，不阻塞合并）：iOS 快捷指令真机拉起；URI 启动后完成提示音可能哑（音频解锁降级，spec §3.3，非 bug）

- [ ] **Step 4: Commit**

```bash
git add src/main.ts
git commit -m "feat(uri): obsidian://apple-timer start entry, non-idle rejected"
```

---

### Task 5: 广播胶水接线（main.ts）

**Files:**
- Modify: `src/main.ts`（onload 内 presence 订阅者之后，约 284-286 行）

**Interfaces:**
- Consumes: Task 2 的 `shouldBroadcast` / `broadcastName`；既有 `this.engine.on(cb)`、`this.app.workspace.trigger(name, ...data)`
- Produces: 对外事件 `apple-timer:<TimerEventType>`（tick 除外），载荷 = TimerEvent 原样 `{ type, snapshot, record? }`

- [ ] **Step 1: 接线**

onload 里 presence 纯订阅者之后加同款独立订阅者（不塞进 handleEngineEvent 异步漏斗）：

```typescript
this.engine.on((event) => {
	if (shouldBroadcast(event.type)) {
		this.app.workspace.trigger(broadcastName(event.type), event)
	}
})
```

补 import：`shouldBroadcast`、`broadcastName`（'./broadcast'）

- [ ] **Step 2: 编译验证**

Run: `npm run build`
Expected: 成功

- [ ] **Step 3: CDP 验证（Review Focus 4）**

```javascript
let completed = null, ticks = 0
app.workspace.on('apple-timer:focus-completed', (e) => { completed = e })
app.workspace.on('apple-timer:tick', () => { ticks++ })
const p = app.plugins.plugins['apple-timer']
p.engine.editPendingDuration(3000)   // 引擎只守卫正有限值，3 秒合法
p.engine.startFocus({ title: 'broadcast test' })
// 等 4 秒后断言：completed.record.status === 'done'、completed.record.title === 'broadcast test'、ticks === 0
```

Expected: 订阅者收到与日志同形的 record；tick 计数恒 0

- [ ] **Step 4: Commit**

```bash
git add src/main.ts
git commit -m "feat(broadcast): mirror engine events to workspace, tick excluded"
```

---

### Task 6: 全库速选胶水（taskPicker.ts 改写＋面板接线）

**Files:**
- Modify: `src/ui/taskPicker.ts`（TaskSuggestModal 条目类型换 VaultTaskItem＋renderSuggestion；pickTaskAnchorViaModal 与 resolveMarkdownView 删除，换 pickTaskAnchorVaultWide）
- Modify: `src/main.ts:39,308`（import 与面板接线换新函数）
- Modify: `tests/editor.test.ts:79-83`（picker 条目字面量补 path 字段）

**Interfaces:**
- Consumes: Task 3 的 `VaultTaskItem` / `buildVaultTaskItems`；既有 `ensureBlockId` / `newBlockId`（taskLine.ts）、`appendBlockIdViaVault(vault, path, lineNo, blockId): Promise<boolean>`、`anchorFromTask(path, parsed, blockId: string | null)`（editor.ts）、`settings.autoBlockId`
- Produces: `pickTaskAnchorVaultWide(app: App, settings: Settings): Promise<Anchor | null>`——面板 ctx.pickTaskAnchor 唯一实现；TaskSuggestModal 类名保留（tests/editor.test.ts 引用其 prototype）

- [ ] **Step 1: 更新既有测试的条目形状**

tests/editor.test.ts 第 79 行条目字面量补 `path: 'X.md'`（getItemText 行为断言不变；vitest 不做类型检查，此步保持绿，类型一致性由 Step 4 的 tsc 把关）

- [ ] **Step 2: 改写 taskPicker.ts**

1. `TaskSuggestModal` 泛型与构造参数换 `VaultTaskItem[]`；`getItemText` 不变（stripTaskEstimate）；**防御性选择拦截原样保留**（selectSuggestion / onChooseSuggestion / onClose 三处，1.15.1 实测教训注释在册）；新增 `renderSuggestion(match: FuzzyMatch<VaultTaskItem>, el: HTMLElement)`：主行任务文本，副行文件路径小字（el.createDiv 两层，路径行加模态内联样式或既有 css 类）
2. 新函数 `pickTaskAnchorVaultWide`，流程照 spec §5.3：
   - `app.workspace.iterateAllLeaves` 建 path → editor 映射（`leaf.view instanceof MarkdownView && leaf.view.file`，同文件多开取第一个）
   - `vault.getMarkdownFiles()` 过滤 `metadataCache.getFileCache(f)?.listItems?.some(li => li.task === ' ')`（只认标准未勾选，与纯解析层口径一致）
   - `Promise.all` 取内容：开着编辑器的读 `editor.getValue()`（活缓冲），其余 `vault.cachedRead(f)`
   - `buildVaultTaskItems` 合并；零条目 → `new Notice('Apple Timer: no open tasks in the vault')`，resolve null
   - 选中：已有 blockId 直接用；无且 autoBlockId 时——文件开着走 `ensureBlockId(editor.getLine(lineNo), () => newBlockId())`＋`editor.setLine`（ensured.blockId 为空串则视为 null），没开走 `appendBlockIdViaVault`（失败降级 blockId = null）；最后 `anchorFromTask(item.path, item.parsed, blockId)`
3. 删除 `pickTaskAnchorViaModal` 与 `resolveMarkdownView`（grep 确认无其他调用方，含 tests）

- [ ] **Step 3: main.ts 换接线**

import 与 308 行换 `pickTaskAnchorVaultWide(this.app, this.settings)`

- [ ] **Step 4: 测试与编译**

Run: `npx vitest run tests/editor.test.ts tests/vaultTasks.test.ts && npm run build`
Expected: 全 PASS＋编译成功

- [ ] **Step 5: CDP 验证（Review Focus 2、5）**

1. 全库速选：面板 Pick task 打开搜索框，断言条目含**未打开**笔记的任务；选中后 grep 该笔记磁盘内容确认 ` ^apple-` 块引用落盘、锚点正确
2. 脏缓冲：在某笔记编辑器里新加一行 `- [ ] dirty test`（不保存落盘），速选选中它 → 断言走编辑器路径（块引用出现在活缓冲、磁盘无 vault.modify 痕迹、其余未保存内容原样）
3. 空库场景：临时 vault 无任何未勾选任务 → Notice 出现、不崩溃

- [ ] **Step 6: Commit**

```bash
git add src/ui/taskPicker.ts src/main.ts tests/editor.test.ts
git commit -m "feat(picker): vault-wide fuzzy task search with live-editor dirty-buffer path"
```

---

### Task 7: 三语 README「Automation」节

**Files:**
- Modify: `README.md`、`README-CN.md`、`README-JP.md`

**Interfaces:**
- Consumes: Task 4/5/6 的既成行为（URI 格式、事件名全集、速选行为）
- Produces: 用户文档；无代码接口

- [ ] **Step 1: 三语各加「Automation」节（位置：Data format 节之后），内容契约**

1. URI：`obsidian://apple-timer?minutes=45&title=…`，两参数可选；minutes 缺省继承面板预设时长；非 idle 一律拒绝；音频解锁降级说明（URI 启动无点击手势，完成提示音可能哑）
2. 事件：11 个事件名全列（`apple-timer:focus-started` … `apple-timer:duration-edited`，tick 不广播），载荷 `{ type, snapshot, record? }`，record 仅完成/放弃类携带
3. 订阅示例（dataviewjs 与 Templater 各一，代码块三语共用）：

```javascript
app.workspace.on('apple-timer:focus-completed', (e) => {
	console.log(e.record.title, e.record.durationMinutes)
})
```

4. 全库速选一句说明：Pick task 现搜全库未勾选任务，条目带文件路径
5. 链接一律绝对 URL；README-CN 中文叙述全角标点、段末不落句号；正文禁止 pomodoro（首句市场关键词例外维持现状不动）

- [ ] **Step 2: 自检**

Run: `grep -in pomodoro README.md README-CN.md README-JP.md`
Expected: 仅首句市场关键词与免责声明既有命中，新增节零命中

- [ ] **Step 3: Commit**

```bash
git add README.md README-CN.md README-JP.md
git commit -m "docs: Automation section — URI entry, event broadcast, vault-wide picker"
```

---

### Task 8: 全量验证与收尾

**Files:**
- 无新改动（验证任务；发现问题回到对应 Task 修复后重跑）

**Interfaces:**
- Consumes: 全部前序任务的产出
- Produces: 可合并的分支

- [ ] **Step 1: 全量测试＋构建＋lint**

Run: `npm test && npm run build && npm run lint`
Expected: vitest 全绿（含 DST 第二跑）、tsc/esbuild 成功、lint 无新增报错
注意：登记簿在册「TZ=UTC 门禁实为同 TZ 复跑」，不得据此宣称跨时区已验证；本次无新增时区相关断言，DST 跑照旧即可

- [ ] **Step 2: CDP 回归清单（汇总前序验证项）**

URI idle 启动／非 idle 拒绝／广播 record 接收／tick 静默／全库速选未打开笔记／脏缓冲保护／空库 Notice——逐项重跑确认无回归

- [ ] **Step 3: 提醒用户以普通方式重启 Obsidian 关闭调试端口**

- [ ] **Step 4: 收尾合并（用户级约定）**

主仓库工作目录 `git pull origin main` → `git merge worktree-start-anywhere` → 冲突当场解决 → 主目录再跑 `npm test && npm run build` → ExitWorktree（remove）。**不 push**