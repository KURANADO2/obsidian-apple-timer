# 2.2 收尾一句话（wrap-up note）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** focus 完成后面板内联问一句「推进了什么？」，可选答一句，以 `\t- (note:: 句子)` 子行挂到账本记录行下

**Architecture:** 格式/解析/存储走纯逻辑 TDD（零 obsidian import）；待答状态放 main 插件层（双面板共享、不持久化）；面板新组件照 createNoteComponent 骨架常驻先例；写入分 append（记录仍在文件末尾）与定位插入（已被压到下面）两条路径，既有行逐字节不动

**Tech Stack:** TypeScript, vitest（obsidian 包经 tests/obsidian-stub.ts alias 顶替）, Obsidian Plugin API, dataview（活体验证）

**Spec:** `docs/superpowers/specs/2026-12-17-wrap-up-note-design.md`（已获用户确认，含 §3 拍板决策与 §11 AI 拍板项）

## Global Constraints

1. 一切用户可见字符串禁止 pomodoro（品牌「苹果钟 / Apple Timer」）；新内部标识符避开 pomo/pomodoro
2. 记录行格式是对外契约：记录行本身零改动；任务子行（formatTaskChildLine/insertTaskChildLine）零改动；presence recordToWire 零改动
3. 纯逻辑层（src/records/format.ts、src/records/store.ts、src/ui/viewHelpers.ts、src/ui/panel/* 组件）零 obsidian import；main.ts/timerView.ts/settings.ts 是胶水层
4. 旧数据解析结果逐字节兼容（legacy 用例守着）
5. `.npmrc` 的 legacy-peer-deps=true 与 vitest.config.ts 的 env.TZ='Asia/Shanghai' 不许删
6. 门禁：`npm test` 全绿（含 tests/dst）＋ `TZ=UTC npm test` 复跑同绿 ＋ `npm run lint` 0 errors ＋ `npm run build` 绿
7. 输入框展开时**不自动 focus()**（用户拍板，spec §3.3）
8. 永远不 git push；合并入 main 按用户级约定（主仓 pull → merge → 门禁复跑）
9. 子行文字经 sanitizeTitle 清洗（`::` → `: `，半角括号 → 全角，trim）

## Review Focus

1. **focus 完成瞬间用户正在编辑器打字** → 键盘输入绝不能流进注记输入框（不抢焦点）；Task 5 测试钉死
2. **同伴复制/休息记录在提交前插到文件后面** → 注记必须挂到正确记录、既有行逐字节不动；Task 2 插入路径测试钉死
3. **中文 IME 组合态回车** → 候选确认绝不能触发提交（错提交在 append-only 账本里永久）；Task 5 IME 测试钉死
4. **手写重复/空/畸形注记子行** → 解析不崩不误挂：首条生效、空跳过、at:: 优先、孤儿忽略、断链；Task 1 测试钉死
5. **提交时记录行已被手改/文件已删** → 返回 false → Notice 告知，不静默吞不崩；Task 2 测试 + Task 7 GUI 钉死

---

### Task 1: 格式契约——note 字段、子行格式化、解析挂载

**Files:**
- Modify: `src/types.ts`（SessionRecord，~line 48-60）
- Modify: `src/records/format.ts`（parseRecordLines ~line 87-130；新函数放 formatInterruptionChildLines 附近）
- Test: `tests/recordFormat.test.ts`

**Interfaces:**
- Consumes: 现有 `sanitizeTitle(title: string): string`（format.ts:52）、`parseRecordLines(content: string): SessionRecord[]`、`formatRecordLine(r)`、`formatInterruptionChildLines(r)`
- Produces:
  - `SessionRecord.note?: string`（无注记时缺省，legacy 形状不变）
  - `formatNoteChildLine(note: string): string | null`——返回 `\t- (note:: ${sanitizeTitle(note)})`；清洗后为空返回 null
  - parseRecordLines 把注记子行挂到最近一条成功解析记录的 `note` 字段

- [ ] **Step 1: 写失败测试**（tests/recordFormat.test.ts 追加 describe('wrap-up note child line')）

```typescript
// 格式化
test('formatNoteChildLine wraps sanitized text', () => {
	expect(formatNoteChildLine('初稿完成')).toBe('\t- (note:: 初稿完成)')
})
test('formatNoteChildLine sanitizes :: and parens like titles', () => {
	// sanitizeTitle: '::' → ': ', so an original space after :: yields a double space
	expect(formatNoteChildLine('a:: b (c)')).toBe('\t- (note:: a:  b （c）)')
})
test('formatNoteChildLine returns null for empty/whitespace text', () => {
	expect(formatNoteChildLine('')).toBeNull()
	expect(formatNoteChildLine('   ')).toBeNull()
})
// 解析挂载（record 行用现有测试同款字面量，start/end 带 +08:00）
test('note child attaches to the preceding record', () => {
	const content = `${recordLine}\n\t- (note:: 初稿完成)`
	expect(parseRecordLines(content)[0].note).toBe('初稿完成')
})
test('note and interruption children coexist under one record', () => {
	const content = `${recordLine}\n\t- (distraction:: 回消息) (type:: external) (at:: 09:12)\n\t- (note:: 初稿完成)`
	const r = parseRecordLines(content)[0]
	expect(r.interruptionNotes).toHaveLength(1)
	expect(r.note).toBe('初稿完成')
})
test('a line carrying both note:: and at:: is an interruption child (at:: wins)', () => {
	const content = `${recordLine}\n\t- (note:: x) (at:: 09:12)`
	const r = parseRecordLines(content)[0]
	expect(r.note).toBeUndefined()
	expect(r.interruptionNotes).toHaveLength(1)
})
test('first note child wins; later duplicates ignored', () => {
	const content = `${recordLine}\n\t- (note:: 第一句)\n\t- (note:: 第二句)`
	expect(parseRecordLines(content)[0].note).toBe('第一句')
})
test('empty handwritten note child is skipped', () => {
	const content = `${recordLine}\n\t- (note:: )\n\t- (note:: 真句子)`
	expect(parseRecordLines(content)[0].note).toBe('真句子')
})
test('orphan note child before any record is ignored', () => {
	expect(parseRecordLines('\t- (note:: 孤儿)')[0]).toBeUndefined()
})
test('record-shaped line that fails to parse breaks the note chain', () => {
	const content = `${recordLine}\n- 🍎 (start:: 非法日期) (end:: x) (dur:: 25) (status:: done)\n\t- (note:: 误挂?)`
	const rs = parseRecordLines(content)
	expect(rs).toHaveLength(1)
	expect(rs[0].note).toBeUndefined()
})
test('legacy content without note children has no note field', () => {
	// 与现有 legacy 用例同款内容，断言 note 缺省
	expect(parseRecordLines(recordLine)[0].note).toBeUndefined()
})
test('round-trip: record + interruption children + note child', () => {
	const r = { ...baseRecord, interruptionNotes: [{ text: '回消息', type: 'external' as const, atMs: baseRecord.startMs + 12 * 60000 }], note: '初稿完成' }
	const lines = [formatRecordLine(r), ...formatInterruptionChildLines(r), formatNoteChildLine(r.note!)!]
	const parsed = parseRecordLines(lines.join('\n'))[0]
	expect(parsed.note).toBe('初稿完成')
	expect(parsed.interruptionNotes).toHaveLength(1)
})
```

（`recordLine`/`baseRecord` 复用该文件现有测试的记录字面量构造方式；若文件已有 helper 直接用，没有则在 describe 内用 formatRecordLine 构造一条 start/end 带 +08:00 的 done focus 记录行）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/recordFormat.test.ts -t 'wrap-up'`
Expected: FAIL（formatNoteChildLine 未定义 / note 字段不存在）

- [ ] **Step 3: 实现**

1. src/types.ts SessionRecord 加 `/** 收尾进度注记（wrap-up note）；无注记时缺省 */ note?: string`（interruptionNotes 同款可选字段先例）
2. format.ts 加：

```typescript
export function formatNoteChildLine(note: string): string | null {
	const text = sanitizeTitle(note)
	return text === '' ? null : `\t- (note:: ${text})`
}
```

3. format.ts 加 attachNoteChild（attachInterruptionChild 旁边，同款守卫风格）：

```typescript
function attachNoteChild(line: string, last: SessionRecord | null): void {
	if (!last || !/^[ \t]+- /.test(line)) return
	if (/\(at:: /.test(line)) return // at:: 优先：中断子行走现有路径
	const text = /\(note:: ([^)]*)\)/.exec(line)?.[1]
	if (text === undefined || text.trim() === '') return
	if (last.note !== undefined) return // 首条生效
	last.note = text
}
```

4. parseRecordLines 的非记录分支：`attachInterruptionChild(trimmed, lastRecord)` 之后加 `attachNoteChild(trimmed, lastRecord)`（现有行不动）

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/recordFormat.test.ts && npm test`
Expected: 全 PASS（legacy 逐字节用例不许动断言）

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/records/format.ts tests/recordFormat.test.ts
git commit -m "feat(records): wrap-up note child line format + parse (design 2026-12-17 §5)"
```

---

### Task 2: 存储——writeWrapUpNote 双路径写入

**Files:**
- Modify: `src/records/store.ts`（RecordStore 类，write 方法之后）
- Test: `tests/store.test.ts`（复用现有 FakeIO/rec helper）

**Interfaces:**
- Consumes: Task 1 的 `formatNoteChildLine`；现有 `rotationFilePath(folder, rotation, startMs)`、`formatDateTimeOffset(ms)`（src/format/time.ts）、`VaultIO`（read/append/modify）
- Produces: `RecordStore.writeWrapUpNote(r: SessionRecord, note: string): Promise<boolean>`——true=已写或已存在（幂等）；false=未写（logging off/空文字/记录找不到）；IO 错误向上抛

- [ ] **Step 1: 写失败测试**（tests/store.test.ts 追加 describe('writeWrapUpNote')）

```typescript
// 文件内容用 formatRecordLine(rec()) 构造真实记录行；FakeIO.files 预置
test('append path: record is the last record line → pure append', async () => {
	io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n`)
	expect(await store.writeWrapUpNote(r, '初稿完成')).toBe(true)
	expect(io.files.get(path)!.endsWith('\t- (note:: 初稿完成)\n')).toBe(true)
	expect(io.calls.filter((c) => c.startsWith('modify'))).toHaveLength(0)
})
test('insert path: a break record after ours → modify, existing lines byte-identical', async () => {
	const before = `${header}\n\n${formatRecordLine(r)}\n${formatRecordLine(breakRec)}\n`
	io.files.set(path, before)
	expect(await store.writeWrapUpNote(r, '初稿完成')).toBe(true)
	const after = io.files.get(path)!
	expect(after).toContain(`${formatRecordLine(r)}\n\t- (note:: 初稿完成)\n${formatRecordLine(breakRec)}`)
	expect(io.calls.some((c) => c.startsWith('modify'))).toBe(true)
	// 既有行逐字节不动：把新行删掉后应与原文一致
	expect(after.replace('\t- (note:: 初稿完成)\n', '')).toBe(before)
})
test('insert path: peer record interleaved (different author)', async () => {
	// 同上，breakRec 换成 author 不同的 focus 记录
})
test('note lands after existing interruption children and user bullets', async () => {
	const before = `${header}\n\n${formatRecordLine(r)}\n\t- (distraction:: 回消息) (at:: 09:12)\n\t- 用户自己的子弹\n${formatRecordLine(breakRec)}\n`
	// 断言 note 插在「用户自己的子弹」之后、breakRec 之前
})
test('record not found → false, no writes', async () => {
	io.files.set(path, `${header}\n\n`)
	expect(await store.writeWrapUpNote(r, 'x')).toBe(false)
})
test('file missing → false', async () => {
	expect(await store.writeWrapUpNote(r, 'x')).toBe(false)
})
test('idempotent: note child already present → true, zero write calls', async () => {
	io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n\t- (note:: 旧句子)\n`)
	expect(await store.writeWrapUpNote(r, '新句子')).toBe(true)
	// read 允许发生；append/modify 必须为零
	expect(io.calls.filter((c) => c.startsWith('append') || c.startsWith('modify'))).toHaveLength(0)
	expect(io.files.get(path)).toContain('旧句子')
})
test('logging off → false, zero calls', async () => {
	settings.enableLogging = false
	expect(await store.writeWrapUpNote(r, 'x')).toBe(false)
	expect(io.calls).toHaveLength(0)
})
test('empty/whitespace note → false, zero calls', async () => {
	expect(await store.writeWrapUpNote(r, '   ')).toBe(false)
})
test('daily rotation: note goes to the record START day file, not today', async () => {
	// r.startMs = 2026-12-01 23:50，rotation='daily'，文件 Apple/2026-12-01.md 预置记录
	// 断言写入落在 2026-12-01.md
})
test('trailing blank lines after child block → insert path (note glued to record)', async () => {
	io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n\n\n`)
	await store.writeWrapUpNote(r, 'x')
	expect(io.files.get(path)).toBe(`${header}\n\n${formatRecordLine(r)}\n\t- (note:: x)\n\n\n`)
})
test('file without trailing newline → append prepends newline, no concatenation', async () => {
	io.files.set(path, `${header}\n\n${formatRecordLine(r)}`) // 无末尾 \n
	await store.writeWrapUpNote(r, 'x')
	expect(io.files.get(path)!.endsWith(`${formatRecordLine(r)}\n\t- (note:: x)\n`)).toBe(true)
})
test('author mismatch on same start/end → false', async () => {
	io.files.set(path, `${header}\n\n${formatRecordLine({ ...r, author: '别人' })}\n`)
	expect(await store.writeWrapUpNote({ ...r, author: '我' }, 'x')).toBe(false)
})
test('IO error propagates', async () => {
	io.files.set(path, `${header}\n\n${formatRecordLine(r)}\n`)
	io.appendError = new Error('disk full')
	await expect(store.writeWrapUpNote(r, 'x')).rejects.toThrow('disk full')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/store.test.ts -t 'writeWrapUpNote'`
Expected: FAIL（方法未定义）

- [ ] **Step 3: 实现 writeWrapUpNote**（算法由测试钉死，以下为实现骨架）

```typescript
async writeWrapUpNote(r: SessionRecord, note: string): Promise<boolean> {
	const s = this.getSettings()
	if (!s.enableLogging) return false
	const line = formatNoteChildLine(note)
	if (line === null) return false
	const filePath = rotationFilePath(s.recordFolder, s.rotation, r.startMs)
	const content = await this.io.read(filePath)
	if (content === null) return false
	const lines = content.split('\n')
	const startLit = `(start:: ${formatDateTimeOffset(r.startMs)})`
	const endLit = `(end:: ${formatDateTimeOffset(r.endMs)})`
	const i = lines.findIndex((l) =>
		l.startsWith('- 🍎') && l.includes(startLit) && l.includes(endLit)
		&& (r.author !== '' ? l.includes(`(author:: ${r.author})`) : !l.includes('(author:: ')))
	if (i < 0) return false
	// 连续子行块：后续所有缩进子弹（含用户自己的嵌套子弹），空行/散文/下一记录终止
	let j = i
	while (j + 1 < lines.length && /^[ \t]+- /.test(lines[j + 1])) j++
	for (let k = i + 1; k <= j; k++) if (lines[k].includes('(note:: ')) return true // 幂等
	const tail = lines.slice(j + 1)
	if (tail.length <= 1 && tail.every((l) => l === '')) {
		// append 路径：记录是最后一条记录且其后无多余空行
		await this.io.append(filePath, `${content.endsWith('\n') ? '' : '\n'}${line}\n`)
	} else {
		// 插入路径：只插新行，既有行逐字节不动
		await this.io.modify(filePath, (c) => {
			const ls = c.split('\n')
			ls.splice(j + 1, 0, line)
			return ls.join('\n')
		})
	}
	return true
}
```

注意：modify 回调里用闭包的 j（read 与 modify 之间文件理论上可能变；与 insertTaskChildLine 同款信任窗口，不另加锁）。import 补 formatNoteChildLine、formatDateTimeOffset。

- [ ] **Step 4: 跑测试确认通过＋全量回归**

Run: `npx vitest run tests/store.test.ts && npm test`
Expected: 全 PASS

- [ ] **Step 5: Commit**

```bash
git add src/records/store.ts tests/store.test.ts
git commit -m "feat(records): writeWrapUpNote append/insert dual path with idempotent guard"
```

---

### Task 3: 设置——askWrapUpNote 开关

**Files:**
- Modify: `src/settings.ts`（Settings 接口 ~line 51 附近、DEFAULT_SETTINGS ~line 103、resetToDefaults 行为字段、设置页 toggle ~line 333 writeTaskChildLine 附近）
- Test: `tests/settings.test.ts`

**Interfaces:**
- Produces: `Settings.askWrapUpNote: boolean`（默认 true）；Task 4 读它决定是否置 pending

- [ ] **Step 1: 写失败测试**

```typescript
// tests/settings.test.ts 现有 'defaults match spec section 9' 内追加：
expect(DEFAULT_SETTINGS.askWrapUpNote).toBe(true)
// 'behavior fields return to defaults' 内追加：改 false 后 resetToDefaults 回 true
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settings.test.ts`
Expected: FAIL（字段不存在）

- [ ] **Step 3: 实现**

1. Settings 接口加 `askWrapUpNote: boolean`（writeTaskChildLine 旁）
2. DEFAULT_SETTINGS 加 `askWrapUpNote: true`
3. resetToDefaults 的行为字段列表加 askWrapUpNote（照 writeTaskChildLine 同款处理）
4. 设置页 toggle（writeTaskChildLine 附近）：name `'Ask what moved forward'`，desc `'After a focus session completes, offer an optional one-line progress note in the panel'`，onChange 照现有 toggle 模式写 `this.s.askWrapUpNote = value` + saveSettings

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/settings.test.ts && npm run build`
Expected: PASS + build 绿

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts tests/settings.test.ts
git commit -m "feat(settings): askWrapUpNote toggle, default on"
```

---

### Task 4: main 接线——待答状态与提交/跳过

**Files:**
- Modify: `src/main.ts`（handleEngineEvent ~line 787；registerView ~line 295；新方法放 handleEngineEvent 附近）

**Interfaces:**
- Consumes: Task 2 `store.writeWrapUpNote(r, note)`；Task 3 `s.askWrapUpNote`；现有 `refreshUI()`（main.ts:856）、`Notice`、`statsBlocks.markDirty()`、`badges.markDirty()`
- Produces（Task 5 经 TimerViewCtx 消费）：
  - `getWrapUpPending: () => boolean`（= `this.pendingWrapUp !== null`）
  - `submitWrapUp: (text: string) => void`（内部 async，IO 错误 Notice）
  - `dismissWrapUp: () => void`

胶水层无单测（项目约定），验证靠 build + Task 7 GUI。

- [ ] **Step 1: 实现状态与接线**

1. 字段：`private pendingWrapUp: SessionRecord | null = null`（不持久化，data.json/snapshot 零改动）
2. handleEngineEvent：
   - `focus-completed` 分支：`await this.store.write(record)` 成功后（try 内 markDirty 之后）加 `if (s.askWrapUpNote && s.enableLogging) this.pendingWrapUp = record`
   - 新增 `case 'focus-started': this.pendingWrapUp = null; break`（存活窗口结束）
   - focus-abandoned/break-* 分支不动（abandoned 不问；break-skipped 不清 pending——窗口开到下一个 focus 开始）
3. 新方法：

```typescript
private async submitWrapUp(text: string): Promise<void> {
	const r = this.pendingWrapUp
	if (r === null) return
	try {
		const ok = await this.store.writeWrapUpNote(r, text)
		if (ok) {
			this.statsBlocks.markDirty()
			this.badges.markDirty()
		} else {
			new Notice('Apple Timer: the record is no longer in the log — note not saved')
		}
		this.pendingWrapUp = null
		this.refreshUI()
	} catch (e) {
		new Notice(`Apple Timer: failed to save note — ${errMsg(e)}`)
		// pending 保留，用户可重试
	}
}

private dismissWrapUp(): void {
	this.pendingWrapUp = null
	this.refreshUI()
}
```

4. timerView.ts 的 TimerViewCtx 接口加三个可选成员（getPresence 同款模式，接口先行，消费在 Task 5）：`getWrapUpPending?: () => boolean`、`submitWrapUp?: (text: string) => void`、`dismissWrapUp?: () => void`；registerView 的 ctx 字面量提供：`getWrapUpPending: () => this.pendingWrapUp !== null`、`submitWrapUp: (text) => { void this.submitWrapUp(text) }`、`dismissWrapUp: () => this.dismissWrapUp()`
5. handleRestart 补记路径**不置** pending（spec §7.1.5）

- [ ] **Step 2: 验证编译**

Run: `npm run build`
Expected: 绿（新 ctx 成员皆可选，现有消费方不受影响）

- [ ] **Step 3: Commit**

```bash
git add src/main.ts src/ui/timerView.ts
git commit -m "feat(main): pendingWrapUp state, submit/dismiss wiring (design §7.1)"
```

---

### Task 5: 面板——wrap-up 组件、状态切片、样式

**Files:**
- Modify: `src/ui/panel/types.ts`（PanelState 结构切片 + PanelCtx 动作）
- Modify: `src/ui/panel/structure.ts`（createWrapUpComponent，createNoteComponent 之后）
- Modify: `src/ui/timerView.ts`（buildPanelState ~line 333-360、makePanelCtx、骨架挂载 ~line 254-259、dispose）
- Modify: `styles.css`（.at-note-row 块 ~line 224-270 之后）
- Test: `tests/panelWrapUpDom.test.ts`（新建，用 tests/panelDomStub.ts 的 makePanelEl）

**Interfaces:**
- Consumes: Task 4 的 TimerViewCtx 三成员（getWrapUpPending/submitWrapUp/dismissWrapUp，皆可选）；现有 `noteKeyAction(e, text): 'ignore' | 'submit' | 'skip'`（src/ui/viewHelpers.ts:147，IME 守卫已含）；`PanelComponent` 契约（mount/dispose/onStructure）
- Produces:
  - `PanelState.wrapUpPending: boolean`
  - `PanelCtx.submitWrapUp?(text: string): void`、`PanelCtx.dismissWrapUp?(): void`
  - `createWrapUpComponent(): PanelComponent`

- [ ] **Step 1: 写失败测试**（tests/panelWrapUpDom.test.ts）

```typescript
// ctx 桩：{ engine: 最小桩, getSettings: () => DEFAULT_SETTINGS, interaction: 最小桩,
//          submitWrapUp: vi.fn(), dismissWrapUp: vi.fn() }
// state 桩：makePanelEl 配套的最小 PanelState（照 panelDomStub/panelWiring 现有构造），
//           覆盖 wrapUpPending 与 phase
test('row hidden at mount; opens on wrapUpPending in break phase', () => {
	// mount → row 无 at-wrapup-open；onStructure({ wrapUpPending: true, phase: 'shortBreak' }) → 有
})
test('closes and clears input when pending drops', () => {
	// 开 → input.value = '半句' → onStructure({ wrapUpPending: false }) → 类移除且 value === ''
})
test('defensive hide during focus phase even if pending', () => {
	// onStructure({ wrapUpPending: true, phase: 'focus' }) → 无 open 类
})
test('input value survives repeated structure dispatches while open', () => {
	// 开 → value = '打字中' → 再 dispatch 同状态 → value 不变
})
test('Enter with text submits; empty Enter and Esc dismiss', () => {
	// input keydown { key: 'Enter', isComposing: false, keyCode: 13 } value='句子' → submitWrapUp('句子')
	// value='' Enter → dismissWrapUp；Escape → dismissWrapUp
})
test('IME composition keys never act', () => {
	// { key: 'Enter', isComposing: true, keyCode: 229 } → 两个回调都不调
})
test('Save button submits, Skip button dismisses', () => {
	// 找到按钮（attrs/text）触发 click listener
})
test('never auto-focuses the input', () => {
	// input el 上挂 focus: vi.fn()；mount + 展开 dispatch 后 expect(focus).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/panelWrapUpDom.test.ts`
Expected: FAIL（createWrapUpComponent 未定义）

- [ ] **Step 3: 实现**

1. types.ts：PanelState 结构切片加 `wrapUpPending: boolean`；PanelCtx 加 `submitWrapUp?(text: string): void` 与 `dismissWrapUp?(): void`
2. structure.ts createWrapUpComponent（照 createNoteComponent 骨架，但**无 interaction 武装层**——开关完全由 s.wrapUpPending 驱动）：
   - mount：`rowEl = host.createDiv({ cls: 'at-wrapup-row' })`；input 行（cls at-wrapup-line-input）+ input（cls at-wrapup-input，type text，placeholder `'What moved forward? (optional)'`）；动作行（cls at-wrapup-line-actions）+ Save/Skip 按钮（cls at-wrapup-btn）+ hint span（cls at-wrapup-hint，text `'Esc = skip'`）
   - keydown：`noteKeyAction(e, inputEl.value)`；submit → `ctx.submitWrapUp?.(inputEl.value)` + 清 value；skip → `ctx.dismissWrapUp?.()` + 清 value；ignore 不动作（IME 守卫在 noteKeyAction 内）
   - Save click → 同 submit；Skip click → 同 dismiss；按钮 title/aria-label：`'Save progress note'` / `'Skip the note'`
   - onStructure(s)：`const open = s.wrapUpPending && s.phase !== 'focus'`；`rowEl.toggleClass('at-wrapup-open', open)`；`if (!open && inputEl) inputEl.value = ''`（窗口关闭丢弃未提交文字）
   - **任何路径都不调 input.focus()**
   - dispose：照 note 组件清引用
3. timerView.ts：
   - buildPanelState 返回对象加 `wrapUpPending: this.ctx.getWrapUpPending?.() ?? false`
   - makePanelCtx 加 `submitWrapUp: this.ctx.submitWrapUp`、`dismissWrapUp: this.ctx.dismissWrapUp`（照现有成员透传）
   - 骨架：noteComponent.mount 之后 `this.wrapUpComponent = createWrapUpComponent(); this.wrapUpComponent.mount(this.rootEl, this.makePanelCtx())`（apples 之前）；字段声明 + teardownPanel dispose 照 noteComponent 同款
   - （TimerViewCtx 接口成员已在 Task 4 加好，此处只消费）
4. styles.css：复制 .at-note-row 块改名（at-wrapup-row / at-wrapup-open / at-wrapup-line-input / at-wrapup-input / at-wrapup-line-actions / at-wrapup-hint / at-wrapup-btn / :hover），视觉与速记框一致

- [ ] **Step 4: 跑测试确认通过＋全量回归＋build**

Run: `npx vitest run tests/panelWrapUpDom.test.ts && npm test && npm run build`
Expected: 全 PASS + build 绿（PanelState 新必填字段会迫使所有现有 state 桩补字段——照编译错误逐个补 `wrapUpPending: false`，不许改断言）

- [ ] **Step 5: Commit**

```bash
git add src/ui/panel/types.ts src/ui/panel/structure.ts src/ui/timerView.ts styles.css tests/panelWrapUpDom.test.ts
git commit -m "feat(panel): wrap-up note component, no auto-focus, main-driven pending slice"
```

---

### Task 6: 三语 README 契约同步

**Files:**
- Modify: `README.md`（Data format 节 ~line 81 中断子行段之后；功能节）
- Modify: `README-CN.md`、`README-JP.md`（对应节）

**Interfaces:**
- Consumes: Task 1 的子行格式（对外契约样例必须与 formatNoteChildLine 输出一致）

- [ ] **Step 1: 三语 Data format 节各加一段**（中断子行段之后，同款排版）

英文样例（CN/JP 翻译叙述，代码块样例文字可本地化）：

```markdown
	- (note:: Finished the first draft, still need to verify the numbers)
```

叙述要点（三语各自表达）：
1. focus 完成后面板可选问一句「推进了什么」，答一句就作为缩进子行挂到记录行下（记录行本身不变）
2. 跳过（Esc/空回车/Skip）不产生子行；一条记录至多一条
3. 文字与标题同款清洗（:: 与半角括号被处理）
4. 只存本地：同伴共享永不携带注记
5. dataview 可查：FLATTEN file.lists 后 note 字段可用

- [ ] **Step 2: 功能节各加一句**（中断速记功能条目附近）：时段结束可选一句进度注记，账本从时间账升级成进度日记

- [ ] **Step 3: 验证**

Run: `grep -c 'note::' README.md README-CN.md README-JP.md`
Expected: 三个文件都 ≥1；检查新增内容无相对链接（全局约束：README 链接一律绝对 URL）

- [ ] **Step 4: Commit**

```bash
git add README.md README-CN.md README-JP.md
git commit -m "docs: wrap-up note child line in trilingual Data format sections"
```

---

### Task 7: 门禁全跑＋GUI/CDP＋dataview 活体验证

**Files:** 无新改动（验证任务；发现 bug 回到对应 Task 修复后重跑）

- [ ] **Step 1: 全量门禁**

Run: `npm test && TZ=UTC npm test && npm run lint && npm run build`
Expected: 全绿，lint 0 errors

- [ ] **Step 2: GUI/CDP 验证**（工具链 /tmp/at-gui/cdp.mjs，接口 `node cdp.mjs list | eval '<js>' --target <substr> | shot <png> --target <substr>`；Obsidian --remote-debugging-port=9222，测试 vault 装本工作树 build 产物）

逐项验收（spec §10）：
1. focus 完成 → 注记行自动展开，**编辑器焦点不被抢**（在编辑器打字验证 keystrokes 不流进输入框）
2. 点击输入框后打字，跨每秒重渲染不丢字
3. Save → 账本文件出现 `\t- (note:: …)`（append 路径：休息等待期提交）
4. 插入路径：autoStartFocus off，等 break 完成（break 记录落盘）后再提交 → note 插在 focus 记录下、break 记录前，既有行不动
5. Skip/Esc/空回车 → 无子行
6. 自动休息/自动专注不被挡；下一个 focus 开始 → 行收起、未提交文字丢弃
7. 双面板（popout）：任一面提交/跳过，两面同步收起；窗口内重开面板提示仍在
8. 设置关掉 askWrapUpNote → 不弹
9. 记录行被手改后提交 → Notice 告知，不崩

- [ ] **Step 3: dataview 活体验证**（格式改动前置义务）

1. 阅读视图：note 子行渲染为 chip（Dataview Date + Time Format 已按 README 配置）
2. dataviewjs FLATTEN file.lists 查询 note 字段可取值
3. 现有记录行查询（热力图/果园同款）不受影响

- [ ] **Step 4: 请用户以普通方式重启 Obsidian 关闭 9222 端口**（必须，不可跳过）

- [ ] **Step 5: 验证结论记录**（无代码改动则不 commit；有修复则回对应 Task 的 commit 模式）

---

### Task 8: 合入 main＋销单

**Files:** 登记簿 `~/.claude/followups/obsidian-apple-timer.md`

- [ ] **Step 1: 主仓合并**（用户级约定顺序，在主仓库工作目录执行）

```bash
git pull origin main
git merge worktree-wrap-up-note
# 冲突 AI 当场解决；主目录若有其他会话未提交改动阻碍合并 → 停下向用户说明，禁止删除/回滚/覆盖
```

- [ ] **Step 2: 合并结果门禁复跑**

Run: `npm test && TZ=UTC npm test && npm run lint && npm run build`
Expected: 全绿

- [ ] **Step 3: ExitWorktree（remove）清理工作树**

- [ ] **Step 4: 登记簿销单**：`~/.claude/followups/obsidian-apple-timer.md` 中「路线图下一项：2.2 收尾一句话」条目状态改 `[done]`；本会话若产生新的「建议另起单」结论必须先追加 `[open]` 条目

- [ ] **Step 5: 确认未 push**（永远不 push；合并停在本地）