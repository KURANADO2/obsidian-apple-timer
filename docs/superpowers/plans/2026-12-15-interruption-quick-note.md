# 中断速记一期（采集 + 落盘）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把「Interrupted +1」升级为可留文字、可分类（internal/external）的中断清单，随记录行以缩进子行落盘，重启不丢，共享不出门。

**Architecture:** 引擎新增一次性速记槽位（点击记时刻、提交消耗），清单随快照持久化；格式层新增子行格式化与解析（记录行本身零改动）；store 把记录行 + 子行拼成一次 append；面板速记框进一次建好的骨架。统计视图是二期，不在本计划。

**Tech Stack:** TypeScript、vitest（obsidian 包由 tests/obsidian-stub.ts 经 alias 顶替）、esbuild、Obsidian API（仅胶水层）。

**Spec:** `docs/superpowers/specs/2026-12-15-interruption-quick-note-design.md`

## Global Constraints

- 一切用户可见字符串禁止 pomodoro；新内部标识符避开 pomo/pomodoro（品牌规则）
- 记录行格式零改动；字段空格分隔；子行只追加，且与记录行拼成**一次** append（防同伴复制写入插队）
- `at::` 用本地 `HH:mm` 字符串，刻意不是完整日期格式（子行挂在有日期的记录行下）
- 纯逻辑（src/timer、src/format、src/records 的 format、src/ui/viewHelpers）零 obsidian import，vitest TDD；obsidian 胶水层手动/GUI 验证
- `.npmrc` 的 `legacy-peer-deps=true` 与 vitest.config.ts 的 `env.TZ = 'Asia/Shanghai'` 不许删
- 合并前 `TZ=UTC npm test` 复跑 + `npm run build` 全绿
- 本计划不发版：不动 manifest/package/versions 版本号；不加设置项；不改命令 ID；presence wire 协议零改动
- 样式只走 styles.css 的 `at-` 前缀类，无内联样式（obsidianmd lint）
- README 所有链接用绝对 URL（插件目录规则）

## Review Focus

1. 两个面板同时展开速记框、先后提交同一次点击 → 只落一条速记（Task 1 一次性槽位测试钉死）
2. 跨午夜时段：23:50 开始的 focus 里 00:05 的中断，重建时刻必须落到次日而非早于 start（Task 2 午夜测试）
3. 手改账本：形似记录行但日期非法的行之后，子行不得误挂到更早的记录（Task 2 断链测试）
4. enableLogging 关闭时带速记的时段 → 零文件写入，计数照旧（Task 3 logging-off 测试）
5. 速记文字含 `::` 或半角括号 → sanitize 拆除，dataview 字段不被截断（Task 2 sanitize 单测 + Task 5 活体验证）

---

### Task 1: 类型与引擎——速记状态机

**Files:**
- Modify: `src/types.ts`（InterruptionNote 新接口；SessionRecord、TimerSnapshot 各加可选字段；TimerEventType 加成员）
- Modify: `src/timer/engine.ts`（私有状态、registerInterruption、新方法 noteInterruption、三处清空、getSnapshot/loadSnapshot/buildRecord/restore）
- Test: `tests/engine.test.ts`（新 describe）、`tests/restore.test.ts`（handleRestart 带清单用例）

**Interfaces:**
- Consumes: 现有 `TimerEngine`、`TimerSnapshot`、`SessionRecord`、`RestartResolution`
- Produces:
  - `interface InterruptionNote { text: string; type: 'internal' | 'external' | null; atMs: number }`（src/types.ts 导出）
  - `SessionRecord.interruptionNotes?: InterruptionNote[]`、`TimerSnapshot.interruptionNotes?: InterruptionNote[]`（空清单时字段缺省，沿用 sessionTotalMs 先例）
  - `TimerEventType` 新成员 `'interruption-noted'`
  - `engine.noteInterruption(text: string, type: 'internal' | 'external' | null): void`——仅 focus 且有一次性待填槽位时生效；text 做 trim；非法调用静默 no-op

- [ ] **Step 1: 写失败测试（engine.test.ts 追加 describe）**

沿用文件现有 `engineWith()` / `config()` / `t` / `types()` 助手。新 describe `'interruption quick-note'`：

```ts
test('noteInterruption attaches text/type and the CLICK instant, emits interruption-noted', () => {
	const { engine, events } = engineWith()
	engine.startFocus({})
	t += 3 * MIN
	engine.registerInterruption()
	const clickAt = t
	t += 40_000 // 打字耗时：速记记的是点击时刻，不是提交时刻
	engine.noteInterruption('Slack 找我', 'external')
	expect(engine.getSnapshot().interruptionNotes).toEqual([
		{ text: 'Slack 找我', type: 'external', atMs: clickAt },
	])
	expect(types(events)).toEqual(['focus-started', 'interruption', 'interruption-noted'])
})

test('second submit without a new click is a no-op (two panels race)', () => {
	const { engine } = engineWith()
	engine.startFocus({})
	engine.registerInterruption()
	engine.noteInterruption('first', 'internal')
	engine.noteInterruption('second', 'external')
	expect(engine.getSnapshot().interruptionNotes).toHaveLength(1)
	expect(engine.getSnapshot().interruptions).toBe(1)
})

test('noteInterruption outside focus is a silent no-op', () => {
	const { engine, events } = engineWith()
	engine.noteInterruption('x', null)
	expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
	expect(types(events)).toEqual([])
})

test('text is trimmed; empty text keeps the type; null type is allowed', () => {
	const { engine } = engineWith()
	engine.startFocus({})
	engine.registerInterruption()
	engine.noteInterruption('  想起快递  ', 'internal')
	engine.registerInterruption()
	engine.noteInterruption('', 'external')
	engine.registerInterruption()
	engine.noteInterruption('no type', null)
	const notes = engine.getSnapshot().interruptionNotes!
	expect(notes.map((n) => [n.text, n.type])).toEqual([
		['想起快递', 'internal'], ['', 'external'], ['no type', null],
	])
})

test('startFocus clears notes from the previous session', () => {
	const { engine } = engineWith()
	engine.startFocus({})
	engine.registerInterruption()
	engine.noteInterruption('x', null)
	engine.abandon()
	engine.startFocus({})
	expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
})

test('completeFocus clears notes before the break snapshot', () => {
	const { engine } = engineWith()
	engine.startFocus({})
	engine.registerInterruption()
	engine.noteInterruption('x', null)
	t += 25 * MIN
	engine.tick()
	expect(engine.getSnapshot().phase).toBe('shortBreak')
	expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
})

test('done and abandoned records carry the notes; break records never do', () => {
	const { engine, events } = engineWith()
	engine.startFocus({})
	engine.registerInterruption()
	engine.noteInterruption('x', 'external')
	engine.abandon()
	engine.startFocus({})
	engine.registerInterruption()
	engine.noteInterruption('y', null)
	t += 25 * MIN
	engine.tick()
	t += 5 * MIN
	engine.tick()
	const abandoned = events.find((e) => e.type === 'focus-abandoned')!.record!
	const done = events.find((e) => e.type === 'focus-completed')!.record!
	const breakRec = events.find((e) => e.type === 'break-completed')!.record!
	expect(abandoned.interruptionNotes).toEqual([{ text: 'x', type: 'external', atMs: abandoned.startMs }])
	expect(done.interruptionNotes).toEqual([{ text: 'y', type: null, atMs: done.startMs }])
	expect(breakRec.interruptionNotes).toBeUndefined()
})

test('snapshot omits the field when empty; restore keeps notes; unsubmitted click survives as count only', () => {
	const { engine } = engineWith()
	engine.startFocus({})
	expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
	engine.registerInterruption()
	engine.noteInterruption('x', 'internal')
	engine.registerInterruption() // 第二次点击未提交
	engine.pause()
	const snap = engine.getSnapshot()
	expect(snap.interruptions).toBe(2)
	expect(snap.interruptionNotes).toHaveLength(1)
	const restored = TimerEngine.restore(snap, config(), t)
	expect(restored.engine.getSnapshot().interruptionNotes).toEqual(snap.interruptionNotes)
	expect(restored.engine.getSnapshot().interruptions).toBe(2)
})

test('expired-focus ruling record carries the snapshot notes', () => {
	const notes = [{ text: 'x', type: 'external' as const, atMs: t }]
	const snap: TimerSnapshot = {
		phase: 'focus', running: true, endsAtMs: t - 1000, remainingMs: null,
		startedAtMs: t - 26 * MIN, cycleIndex: 0, cycleFallen: 0,
		title: '', anchor: null, interruptions: 1, interruptionNotes: notes,
	}
	const { resolution } = TimerEngine.restore(snap, config(), t)
	expect(resolution.action).toBe('prompt-expired-focus')
	if (resolution.action === 'prompt-expired-focus') {
		expect(resolution.record.interruptionNotes).toEqual(notes)
	}
})

test('legacy snapshot without the field restores with no notes', () => {
	const snap: TimerSnapshot = {
		phase: 'focus', running: false, endsAtMs: null, remainingMs: 10 * MIN,
		startedAtMs: t - 15 * MIN, cycleIndex: 0, cycleFallen: 0,
		title: '', anchor: null, interruptions: 2,
	}
	const { engine } = TimerEngine.restore(snap, config(), t)
	expect(engine.getSnapshot().interruptions).toBe(2)
	expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
})
```

注意：`atMs: abandoned.startMs` 这类断言依赖「点击发生在 startFocus 当刻（t 未推进）」，与测试 setup 一致；实现若有时区/取值偏差，测试会暴露。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/engine.test.ts`
Expected: FAIL——`noteInterruption is not a function`、`interruptionNotes` undefined 等

- [ ] **Step 3: 实现类型与引擎**

src/types.ts：按 Interfaces 块加 `InterruptionNote`、两个可选字段、`'interruption-noted'` 事件成员。

src/timer/engine.ts：
1. 私有状态 `interruptionNotes: InterruptionNote[] = []` 与 `pendingNoteAtMs: number | null = null`
2. `registerInterruption()`：现有逻辑后加 `this.pendingNoteAtMs = this.now()`
3. `noteInterruption(text, type)`：`phase !== 'focus' || pendingNoteAtMs === null` 时 return；push `{ text: text.trim(), type, atMs: this.pendingNoteAtMs }`；`pendingNoteAtMs = null`；`emit('interruption-noted')`
4. `startFocus` / `resetToIdle`：在 interruptions 归零同处清空两状态；`completeFocus` 在 buildRecord 之后、改 phase 之前清空（评审风险 1）
5. `getSnapshot`：`...(this.interruptionNotes.length > 0 ? { interruptionNotes: this.interruptionNotes.map((n) => ({ ...n })) } : {})`
6. `loadSnapshot`：`this.interruptionNotes = (snap.interruptionNotes ?? []).map((n) => ({ ...n }))`；pendingNoteAtMs 不恢复（未提交输入重启丢弃）
7. `buildRecord`：`interruptionNotes` 非空时带副本，空时不带字段；restore 的 expired-focus 记录字面量同样从 `snap.interruptionNotes` 带（缺省不带）；completeBreak 记录不加字段

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/engine.test.ts`
Expected: PASS（含既有用例——快照形状断言 `toEqual` 对空清单缺省字段必须仍过）

- [ ] **Step 5: restore.test.ts 补 handleRestart 带清单用例**

在现有 `handleRestart` describe 内追加（沿用 `expiredRecord` / `fakeDeps`）：

```ts
test('expired-focus ruling preserves interruption notes', async () => {
	const { written, deps } = fakeDeps('done')
	const record = {
		...expiredRecord,
		interruptionNotes: [{ text: 'Slack', type: 'external' as const, atMs: expiredRecord.startMs + 60_000 }],
	}
	await handleRestart({ action: 'prompt-expired-focus', record }, deps)
	expect(written).toEqual([{ ...record, status: 'done' }])
})
```

Run: `npx vitest run tests/restore.test.ts`
Expected: PASS（handleRestart 用展开复制记录，天然带上；此用例钉死契约防回归）

- [ ] **Step 6: Commit**

```bash
git add src/types.ts src/timer/engine.ts tests/engine.test.ts tests/restore.test.ts
git commit -m "feat(engine): interruption quick-note state machine with one-shot submit slot"
```

---

### Task 2: 格式层——子行写入、解析与三语 README

**Files:**
- Modify: `src/format/time.ts`（新助手 formatTimeOfDay）
- Modify: `src/records/format.ts`（formatInterruptionChildLines；parseRecordLines 扩展）
- Modify: `README.md` / `README-CN.md` / `README-JP.md`（Data format 节）
- Test: `tests/time.test.ts`、`tests/recordFormat.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `InterruptionNote`、`SessionRecord.interruptionNotes?`；现有 `sanitizeTitle`
- Produces:
  - `formatTimeOfDay(ms: number): string`——本地 `HH:mm`（src/format/time.ts 导出）
  - `formatInterruptionChildLines(r: SessionRecord): string[]`——每条速记一行，前导一个 tab；无速记返回 `[]`（src/records/format.ts 导出）
  - `parseRecordLines` 返回的记录在有其子行时带 `interruptionNotes`（无子行时字段缺省，legacy 逐字节不变）

子行文法（字段顺序固定，缺省省略，空格分隔）：

```
\t- (distraction:: <sanitize 后文字>) (type:: internal|external) (at:: HH:mm)
```

- [ ] **Step 1: 写失败测试（time.test.ts）**

```ts
describe('formatTimeOfDay', () => {
	test('formats local HH:mm with zero padding', () => {
		expect(formatTimeOfDay(new Date(2026, 11, 1, 14, 2).getTime())).toBe('14:02')
		expect(formatTimeOfDay(new Date(2026, 11, 1, 0, 5).getTime())).toBe('00:05')
	})
})
```

- [ ] **Step 2: 写失败测试（recordFormat.test.ts 追加两个 describe）**

沿用现有 `rec()` / `start` / `end` 助手：

```ts
describe('formatInterruptionChildLines', () => {
	const at = new Date(2026, 11, 1, 10, 5).getTime()
	test('full note → tab child, three space-separated fields in fixed order', () => {
		const r = rec({ interruptions: 1, interruptionNotes: [{ text: 'Slack 找我', type: 'external', atMs: at }] })
		expect(formatInterruptionChildLines(r)).toEqual([
			'\t- (distraction:: Slack 找我) (type:: external) (at:: 10:05)',
		])
	})
	test('empty text omits distraction; null type omits type; at always present', () => {
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text: '', type: 'external', atMs: at }] })))
			.toEqual(['\t- (type:: external) (at:: 10:05)'])
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text: 'x', type: null, atMs: at }] })))
			.toEqual(['\t- (distraction:: x) (at:: 10:05)'])
	})
	test('text is sanitized (:: and parens defused) like titles', () => {
		const r = rec({ interruptionNotes: [{ text: 'Fix::(edge)', type: null, atMs: at }] })
		expect(formatInterruptionChildLines(r)).toEqual(['\t- (distraction:: Fix: （edge）) (at:: 10:05)'])
	})
	test('no notes / undefined → empty array', () => {
		expect(formatInterruptionChildLines(rec())).toEqual([])
		expect(formatInterruptionChildLines(rec({ interruptionNotes: [] }))).toEqual([])
	})
})

describe('parseRecordLines: interruption children', () => {
	test('children attach to the preceding record with reconstructed atMs', () => {
		const content = formatRecordLine(rec({ interruptions: 2 })) + '\n'
			+ '\t- (distraction:: Slack) (type:: external) (at:: 10:05)\n'
			+ '\t- (type:: internal) (at:: 10:17)\n'
		const [r] = parseRecordLines(content)
		expect(r.interruptionNotes).toEqual([
			{ text: 'Slack', type: 'external', atMs: new Date(2026, 11, 1, 10, 5).getTime() },
			{ text: '', type: 'internal', atMs: new Date(2026, 11, 1, 10, 17).getTime() },
		])
	})
	test('round-trip: format → parse preserves notes', () => {
		const r = rec({
			interruptions: 2,
			interruptionNotes: [
				{ text: 'Slack 找我', type: 'external', atMs: new Date(2026, 11, 1, 10, 5).getTime() },
				{ text: '想起快递', type: null, atMs: new Date(2026, 11, 1, 10, 17).getTime() },
			],
		})
		const content = `${formatRecordLine(r)}\n${formatInterruptionChildLines(r).join('\n')}\n`
		expect(parseRecordLines(content)).toEqual([r])
	})
	test('midnight: at earlier than start rolls to the next day', () => {
		const lateStart = new Date(2026, 11, 1, 23, 50).getTime()
		const r = rec({ startMs: lateStart, endMs: lateStart + 25 * 60_000, interruptions: 1 })
		const content = `${formatRecordLine(r)}\n\t- (distraction:: x) (at:: 00:05)\n`
		expect(parseRecordLines(content)[0].interruptionNotes![0].atMs)
			.toBe(new Date(2026, 11, 2, 0, 5).getTime())
	})
	test('record-shaped line with invalid date breaks the chain — later children ignored', () => {
		const content = formatRecordLine(rec()) + '\n'
			+ '- 🍎 (start:: garbage) (end:: garbage) (dur:: 25) (status:: done)\n'
			+ '\t- (distraction:: orphan) (at:: 10:05)\n'
		const records = parseRecordLines(content)
		expect(records).toHaveLength(1)
		expect(records[0].interruptionNotes).toBeUndefined()
	})
	test('legacy content without children parses with no notes field', () => {
		const [r] = parseRecordLines(formatRecordLine(rec()))
		expect(r.interruptionNotes).toBeUndefined()
	})
	test('user nested bullets without at:: are skipped; orphan children ignored', () => {
		const content = '\t- (distraction:: orphan) (at:: 10:05)\n'
			+ formatRecordLine(rec()) + '\n'
			+ '\t- my own nested note\n'
		const [r] = parseRecordLines(content)
		expect(r.interruptionNotes).toBeUndefined()
	})
})
```

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/time.test.ts tests/recordFormat.test.ts`
Expected: FAIL——`formatTimeOfDay`/`formatInterruptionChildLines` 未导出，解析断言 undefined

- [ ] **Step 4: 实现 formatTimeOfDay**

src/format/time.ts：`export function formatTimeOfDay(ms: number): string`，用现有 `pad` 拼本地 `getHours():getMinutes()`。

- [ ] **Step 5: 实现 formatInterruptionChildLines**

src/records/format.ts：遍历 `r.interruptionNotes ?? []`；每条按文法拼段——text 非空才加 `(distraction:: ${sanitizeTitle(text)})`，type 非 null 才加 `(type:: …)`，`(at:: ${formatTimeOfDay(atMs)})` 必写；段间单空格，前导 `\t- `。

- [ ] **Step 6: 扩展 parseRecordLines**

逐行循环内维护 `lastRecord: SessionRecord | null`：
1. 记录行解析成功 → push 并置 lastRecord
2. 形似记录行（`/^- (🍎|🍏)/`）但正则不匹配或日期非法 → `lastRecord = null`（断链，评审风险 3）
3. 子行：`/^[ \t]+- /` 且含 `/\(at:: (\d{2}:\d{2})\)/`，且 lastRecord 非 null → 提取 `distraction`（`/\(distraction:: ([^)]*)\)/`，缺省 ''）、`type`（`/\(type:: (internal|external)\)/`，缺省 null）、at；atMs 重建：取 lastRecord.startMs 的本地年月日 + at 时分，若早于 startMs 加 86_400_000；懒初始化 `lastRecord.interruptionNotes ??= []` 后 push
4. 其余行照旧跳过，不断链

- [ ] **Step 7: 跑测试确认通过**

Run: `npx vitest run tests/time.test.ts tests/recordFormat.test.ts`
Expected: PASS（含全部既有 legacy/round-trip 用例）

- [ ] **Step 8: 三语 README 的 Data format 节同步**

三个文件各加：子行样例（紧跟记录行示例之后，用本计划文法节的真实样例）、字段说明（distraction 可缺省 / type 取值 internal·external 可缺省 / at 为本地 HH:mm 字符串、计数与子行数可不等）。措辞与各语言现有风格一致；不出现 pomodoro（既有市场关键词例外处不动）；链接一律绝对 URL。

- [ ] **Step 9: Commit**

```bash
git add src/format/time.ts src/records/format.ts tests/time.test.ts tests/recordFormat.test.ts README.md README-CN.md README-JP.md
git commit -m "feat(records): interruption child lines — format, parse, trilingual README"
```

---

### Task 3: Store——记录行 + 子行一次 append

**Files:**
- Modify: `src/records/store.ts`（write 的记录行 append 段）
- Test: `tests/store.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `formatInterruptionChildLines(r): string[]`
- Produces: `RecordStore.write(r)` 行为——enableLogging 且 `r.interruptionNotes` 非空时，记录行与全部子行拼成一次 append；其余路径字节不变

- [ ] **Step 1: 写失败测试（store.test.ts 追加 describe）**

沿用现有 `FakeIO` / `rec()` / `storeWith()`：

```ts
describe('write: interruption child lines', () => {
	const notes = [{ text: 'Slack', type: 'external' as const, atMs: new Date(2026, 11, 1, 10, 5).getTime() }]
	const child = '\t- (distraction:: Slack) (type:: external) (at:: 10:05)'

	test('existing file: record line + children in ONE append, children right after', async () => {
		io.dirs.add('Apple')
		io.files.set('Apple/2026-12.md', '# Apple Timer Log 2026-12\n\n')
		const r = rec({ interruptions: 1, interruptionNotes: notes })
		await storeWith().write(r)
		expect(io.calls.filter((c) => c.startsWith('append:'))).toHaveLength(1)
		expect(io.files.get('Apple/2026-12.md')).toBe(
			`# Apple Timer Log 2026-12\n\n${formatRecordLine(r)}\n${child}\n`
		)
	})

	test('new file: header append + one record append carrying children', async () => {
		const r = rec({ interruptions: 1, interruptionNotes: notes })
		await storeWith().write(r)
		expect(io.calls.filter((c) => c.startsWith('append:'))).toHaveLength(2)
		expect(io.files.get('Apple/2026-12.md')).toBe(
			`# Apple Timer Log 2026-12\n\n${formatRecordLine(r)}\n${child}\n`
		)
	})

	test('abandoned records carry children too', async () => {
		io.dirs.add('Apple')
		io.files.set('Apple/2026-12.md', '')
		const r = rec({ status: 'abandoned', interruptions: 1, interruptionNotes: notes })
		await storeWith().write(r)
		expect(io.files.get('Apple/2026-12.md')).toContain(child)
	})

	test('logging off → zero IO calls even with notes', async () => {
		await storeWith({ enableLogging: false }).write(rec({ interruptions: 1, interruptionNotes: notes }))
		expect(io.calls).toEqual([])
	})

	test('no notes → content byte-identical to the pre-feature write', async () => {
		io.dirs.add('Apple')
		io.files.set('Apple/2026-12.md', '')
		await storeWith().write(rec())
		expect(io.files.get('Apple/2026-12.md')).toBe(`${formatRecordLine(rec())}\n`)
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/store.test.ts`
Expected: FAIL——子行缺失 / append 次数断言失败

- [ ] **Step 3: 实现 write 的单次 append**

src/records/store.ts write()：把现有 `await this.io.append(filePath, \`${formatRecordLine(r)}\n\`)` 改为先拼 `let text = formatRecordLine(r) + '\n'`，再 `for (const line of formatInterruptionChildLines(r)) text += line + '\n'`，最后一次 append。任务子行分支不动。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/store.test.ts`
Expected: PASS（含既有全部用例——无速记路径字节不变）

- [ ] **Step 5: Commit**

```bash
git add src/records/store.ts tests/store.test.ts
git commit -m "feat(store): append record line and interruption children atomically"
```

---

### Task 4: 面板——速记框（obsidian 胶水层）

**Files:**
- Modify: `src/ui/timerView.ts`（buildSkeleton、renderButtons 的中断按钮 onClick、render、新私有方法与状态）
- Modify: `styles.css`（at-note- 前缀类）

**Interfaces:**
- Consumes: Task 1 的 `engine.registerInterruption()`、`engine.noteInterruption(text, type)`、`getSnapshot().phase`；现有骨架/render 模式
- Produces: 面板交互（无新导出接口）；文案与类名如下固定

固定文案（英文，与现有面板一致）：placeholder `What pulled you away? (optional)`；按钮 `Internal` / `External`；tooltip 分别 `I remembered something` / `Someone interrupted me`。类名：`at-note-row` / `at-note-input` / `at-note-btn`。

- [ ] **Step 1: 骨架与状态**

buildSkeleton 在 buttonsEl 之后创建 `noteRowEl`（div.at-note-row，初始隐藏）：内含 input.at-note-input（type=text，placeholder 如上）与两个 button.at-note-btn（文案/tooltip 如上）。新私有状态 `noteArmed = false`；骨架重建时复位（与 clockEditing 同处，防 popout 复用悬挂）。输入框与按钮的监听在骨架里一次挂好。

- [ ] **Step 2: 交互接线**

1. renderButtons 的中断按钮 onClick：`engine.registerInterruption()` 后 `noteArmed = true`、清空 input、显示 row、聚焦 input（用 activeDocument 判焦点，与标题输入框同款处理）
2. Internal/External 点击：`engine.noteInterruption(input.value, 'internal' | 'external')` → 收起（noteArmed=false、清空、隐藏）
3. input keydown：Enter——trim 后非空则 `noteInterruption(value, null)`，空则跳过；Esc——跳过；两者都收起。失焦不提交不收起
4. render()：`phase !== 'focus'` 且 noteArmed → 强制收起清空；row 可见性 = `noteArmed && phase === 'focus'`

- [ ] **Step 3: 样式**

styles.css 加 at-note-row（隐藏态 display:none、展开态布局）、at-note-input、at-note-btn，风格与现有 at-btn/at-title 一致；无内联样式。

- [ ] **Step 4: 构建验证**

Run: `npm run build`
Expected: tsc 与 esbuild 均无错误

- [ ] **Step 5: GUI 手动/自动化验证清单**

在测试 vault（Obsidian 调试端口，见 Task 5 工具链）逐项过：
1. focus 中点 Interrupted +1 → 计数 +1、速记框展开且聚焦
2. 打字停留 10 秒以上（跨多次每秒重渲染）→ 输入不丢
3. Esc → 框收起，计数保留；再点再展开
4. 输入文字点 External → 框收起；abandon 后日志出现记录行 + 一条 `(distraction:: …) (type:: external) (at:: …)` 子行
5. 空输入点 Internal → 子行只有 `(type:: internal) (at:: …)`
6. 有字直接回车 → 子行无 type 字段
7. 打字中途时段结束/abandon → 框消失，计数与已提交速记正常落盘
8. 打开两个面板窗口，同一次点击先后提交 → 日志只有一条子行

- [ ] **Step 6: Commit**

```bash
git add src/ui/timerView.ts styles.css
git commit -m "feat(panel): optional quick-note row on Interrupted +1"
```

---

### Task 5: dataview 活体验证与最终门禁

**Files:**
- 无新增源码（验证中发现缺陷则修对应文件并补测试）
- Test: 全量既有测试

**Interfaces:**
- Consumes: Task 1–4 全部产物；GUI 工具链 `/tmp/at-gui/cdp.mjs`（项目约定：Obsidian --remote-debugging-port=9222 + 原生 CDP）
- Produces: 格式契约的活体验证结论；全绿门禁

- [ ] **Step 1: 准备调试实例**

确认 `/tmp/at-gui/cdp.mjs` 存在；不在则按项目约定重建（Obsidian 以 `--remote-debugging-port=9222` 启动测试 vault，CDP 连接）。插件用 `npm run build` 产物装入测试 vault。

- [ ] **Step 2: dataview 活体验证（格式改动前置义务）**

1. 用面板造一条带 2 条速记（含中文文字、一条未分类）的 abandoned 记录
2. 阅读视图打开日志：子行渲染为 chips，键名隐藏（圆括号字段），无乱样式
3. 新建 dataviewjs 块：`dv.page(...).file.lists` FLATTEN 后能取到子行的 distraction/type/at 字段值
4. README 现有 DQL 样例查询照常返回记录行，子行不混入（无 kind 字段）
5. 速记文字含 `::` 与半角括号的场景：sanitize 后字段完整、chip 不截断

- [ ] **Step 3: 最终门禁**

Run: `TZ=UTC npm test && npm run lint && npm run build`
Expected: 测试全绿；lint 无新增错误（既有 11 条 warning 属已登记待办，不修）；build 成功

- [ ] **Step 4: 请用户以普通方式重启 Obsidian**

关闭调试端口（项目约定：用完必须让用户普通重启）。明确告知用户这一步。

- [ ] **Step 5: 验证中发现的缺陷修复后 Commit（无缺陷则跳过）**

```bash
git add -A -- src tests styles.css README.md README-CN.md README-JP.md
git commit -m "fix: address dataview live-verification findings"
```