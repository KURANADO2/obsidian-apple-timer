# 统计图表排序（Stats chart ordering）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 设置里拖拽/↑↓ 排定 5 种图的顺序，持久化到 statsOrder 并立即重排 apple-stats.md 的块；开关重开插回顺序位置。

**Architecture:** 纯逻辑扩展 statsNote.ts（净化/槽位重排/定位插入/数组移动，零 obsidian import，TDD）；设置层 5 个开关行改自定义 render（手柄+开关+↑↓，开关仍走 setControlValue 钩子）；main 胶水加 reorderStatsNote 并让插入带顺序。

**Tech Stack:** TypeScript、vitest（obsidian-stub 顶替）、Obsidian Setting API、HTML5 DnD（桌面）+ 按钮（全平台）

**Spec:** `docs/superpowers/specs/2026-12-21-stats-ordering-design.md`

## Global Constraints

- 用户可见字符串禁 pomodoro；内部标识符避开 pomo；纯逻辑模块零 obsidian import
- 重排/插入不得改动用户文字与用户改过的块参数（逐字保留）；同 view 只第一个块参与
- 三语 README 同步；链接绝对 URL；`.npmrc` 与 vitest TZ 钉子不动；不 push
- 措辞冻结契约（tests/settingsDefinitions.test.ts）：行 name/desc 文案不变，控制行计数随 render 化更新

## Review Focus

1. 块间用户文字与改过的参数在重排后逐字保全（Task 1 测试）
2. 同 view 重复块只移动第一个，其余原地（Task 1 测试）
3. 重开开关插回顺序位置而非末尾；无受管块才追加（Task 2 测试）
4. 坏/旧 data.json 的 statsOrder（缺失/未知 view/重复/非数组）净化不崩（Task 1 测试）
5. 笔记缺失时重排静默 no-op；失败 Notice 但顺序已保存（Task 4 GUI）
6. ↑↓ 边界禁用；拖拽取消无残态（Task 5 GUI）

---

### Task 1: 纯逻辑——净化、槽位重排、数组移动

**Files:**
- Modify: `src/records/statsNote.ts`
- Test: `tests/statsNote.test.ts`

**Interfaces:**
- Consumes: 既有 `findStatsBlocks`（内部）、`StatsViewName`
- Produces:
  - `export const DEFAULT_STATS_ORDER: readonly StatsViewName[]`（= ['heatmap','orchard','week','calibration','interruptions']）
  - `export function normalizeStatsOrder(raw: unknown): StatsViewName[]`
  - `export function reorderStatsBlocks(text: string, order: readonly StatsViewName[]): string`
  - `export function moveStatsView(order: readonly StatsViewName[], view: StatsViewName, toIndex: number): StatsViewName[]`

- [ ] **Step 1: 写失败测试**（追加 describe；block/heatmapBlock 助手已在文件内）

```typescript
it('normalizeStatsOrder filters unknown, dedupes, appends missing in default order', () => {
	expect(normalizeStatsOrder(['week', 'banana', 'week', 'heatmap']))
		.toEqual(['week', 'heatmap', 'orchard', 'calibration', 'interruptions'])
	expect(normalizeStatsOrder(null)).toEqual([...DEFAULT_STATS_ORDER])
	expect(normalizeStatsOrder('heatmap')).toEqual([...DEFAULT_STATS_ORDER])
})
it('reorder swaps block contents into slots, user text and edited params verbatim', () => {
	const text = '# Apple stats\n\n' + heatmapBlock + '\n\nmy note between\n\n'
		+ '```apple-stats\nview: orchard\nyear: 2025\n```\n'
	expect(reorderStatsBlocks(text, ['orchard', 'heatmap', 'week', 'calibration', 'interruptions']))
		.toBe('# Apple stats\n\n```apple-stats\nview: orchard\nyear: 2025\n```\n\nmy note between\n\n' + heatmapBlock + '\n')
})
it('reorder handles different-length blocks and moves only the first duplicate', () => {
	const dup = '```apple-stats\nview: heatmap\nrange: 30d\n```'
	const text = block('heatmap') + '\n\n' + dup + '\n\n' + block('orchard') + '\n'
	const out = reorderStatsBlocks(text, ['orchard', 'heatmap', 'week', 'calibration', 'interruptions'])
	expect(out).toBe(block('orchard') + '\n\n' + dup + '\n\n' + block('heatmap') + '\n')
})
it('reorder is a verbatim no-op for 0 or 1 managed blocks', () => {
	const one = '# t\n\n' + block('week') + '\n'
	expect(reorderStatsBlocks(one, [...DEFAULT_STATS_ORDER])).toBe(one)
	expect(reorderStatsBlocks('# t\n', [...DEFAULT_STATS_ORDER])).toBe('# t\n')
})
it('reorder ignores wrapped documentation examples', () => {
	const text = '~~~markdown\n' + block('heatmap') + '\n~~~\n\n' + block('orchard') + '\n'
	expect(reorderStatsBlocks(text, ['orchard', 'heatmap', 'week', 'calibration', 'interruptions'])).toBe(text)
})
it('moveStatsView returns a new array, clamps boundaries', () => {
	const o = [...DEFAULT_STATS_ORDER]
	expect(moveStatsView(o, 'heatmap', 4)).toEqual(['orchard', 'week', 'calibration', 'interruptions', 'heatmap'])
	expect(moveStatsView(o, 'heatmap', -1)[0]).toBe('heatmap')
	expect(moveStatsView(o, 'interruptions', 99)[4]).toBe('interruptions')
	expect(o).toEqual([...DEFAULT_STATS_ORDER]) // 原数组不变
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: FAIL（新函数未定义）

- [ ] **Step 3: 实现**

重排算法（测试定不下的部分）：取笔记中受管 view 各自第一个活块为槽位（按行序）；desired = 在场 view 按 order 索引排序；先拷贝各块原始行，再逐行重建——遇槽位起点整段发射 desired 对应块的原始行并跳到槽位终点，其余行逐字发射。normalize：非数组 → 默认；过滤非已知 view、去重（保首次），按 DEFAULT_STATS_ORDER 补齐缺失。moveStatsView：拷贝数组、splice 移出、toIndex 钳制到 [0, len-1] 插入

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/records/statsNote.ts tests/statsNote.test.ts
git commit -m "feat(stats): pure order normalize, slot-swap reorder, array move"
```

### Task 2: 纯逻辑——顺序感知插入

**Files:**
- Modify: `src/records/statsNote.ts`（insertStatsBlock 增可选第三参）
- Test: `tests/statsNote.test.ts`

**Interfaces:**
- Consumes: Task 1 的 DEFAULT_STATS_ORDER；既有扫描器
- Produces: `insertStatsBlock(text: string, view: StatsViewName, order?: readonly StatsViewName[]): string`（无 order 保持追加末尾）

- [ ] **Step 1: 写失败测试**

```typescript
const ORD = [...DEFAULT_STATS_ORDER]
it('inserts at the ordered position between existing managed blocks', () => {
	const text = '# t\n\n' + block('orchard') + '\n\n' + block('interruptions') + '\n'
	expect(insertStatsBlock(text, 'week', ORD))
		.toBe('# t\n\n' + block('orchard') + '\n\n' + block('week') + '\n\n' + block('interruptions') + '\n')
})
it('inserts before the first later block when no earlier block exists', () => {
	const text = '# t\n\n' + block('orchard') + '\n'
	expect(insertStatsBlock(text, 'heatmap', ORD))
		.toBe('# t\n\n' + heatmapBlock + '\n\n' + block('orchard') + '\n')
})
it('inserts after the last earlier block when no later block exists', () => {
	const text = '# t\n\n' + block('orchard') + '\n'
	expect(insertStatsBlock(text, 'interruptions', ORD))
		.toBe('# t\n\n' + block('orchard') + '\n\n' + block('interruptions') + '\n')
})
it('appends at end when no managed blocks exist; legacy two-arg call unchanged', () => {
	expect(insertStatsBlock('# t\n', 'week', ORD)).toBe('# t\n\n' + block('week') + '\n')
	expect(insertStatsBlock('# t\n\n' + block('orchard') + '\n', 'week')).toBe('# t\n\n' + block('orchard') + '\n\n' + block('week') + '\n')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: FAIL（第三参被忽略，位置断言失败）

- [ ] **Step 3: 实现**

定位规则：受管块 = 在场 view 各自第一个活块。earlier = order 索引小于新 view 的在场块，取索引最大者 → 插在其闭栏之后；无 earlier 则取 later 中索引最小者 → 插在其开栏之前；都没有 → 追加末尾。插入保持与相邻内容/块之间恰一个空行（接缝已有空行则复用，不叠加）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/records/statsNote.ts tests/statsNote.test.ts
git commit -m "feat(stats): order-aware block insertion position"
```

### Task 3: 设置层——statsOrder 字段、render 行、重排入口

**Files:**
- Modify: `src/settings.ts`（Settings/DEFAULT_SETTINGS/SettingsHost/Stats 组）
- Modify: `tests/obsidian-stub.ts`（ButtonComponent 存 clickCb）
- Test: `tests/settingsDefinitions.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `DEFAULT_STATS_ORDER` / `normalizeStatsOrder` / `moveStatsView`；既有 `STATS_TOGGLE_VIEWS` 反查（view→key：`Object.entries` 反转或常量映射）
- Produces:
  - `Settings.statsOrder: StatsViewName[]`（默认 [...DEFAULT_STATS_ORDER]）
  - `SettingsHost.reorderStatsNote?(order: StatsViewName[]): Promise<void>`
  - `AppleTimerSettingTab.moveStatsView(view: StatsViewName, toIndex: number): Promise<void>`（写数组 → save → host.reorderStatsNote → update）

- [ ] **Step 1: 写失败测试**（settingsDefinitions.test.ts 追加 + 契约计数更新）

```typescript
test('Stats rows render in statsOrder with grip, toggle and up/down buttons', () => {
	const { tab, host } = makeTab()
	host.settings.statsOrder = ['week', 'heatmap', 'orchard', 'calibration', 'interruptions']
	const stats = tab.getSettingDefinitions().find((d: any) => d.heading === 'Stats') as any
	const rows = stats.items.filter((d: any) => d.name !== 'Stats note folder')
	expect(rows.map((d: any) => d.name)).toEqual(['Week orchard', 'Heatmap', 'Year orchard', 'Estimate calibration', 'Interruptions'])
	const setting = new Setting({} as any)
	rows[0].render(setting, {} as any)
	expect(setting.components.some((c: any) => c instanceof ToggleComponent)).toBe(true)
	expect(setting.components.filter((c: any) => c instanceof ButtonComponent)).toHaveLength(2)
})
test('up/down buttons move the view, save, sync note order and rebuild', async () => {
	const { tab, host, saveSpy } = makeTab()
	const reorderSpy = vi.fn(async () => {})
	;(host as any).reorderStatsNote = reorderSpy
	const stats = tab.getSettingDefinitions().find((d: any) => d.heading === 'Stats') as any
	const heatRow = stats.items.find((d: any) => d.name === 'Heatmap')
	const setting = new Setting({} as any)
	heatRow.render(setting, {} as any)
	const buttons = setting.components.filter((c: any) => c instanceof ButtonComponent) as any[]
	await buttons[1].clickCb() // down: heatmap idx0 → 1
	expect(host.settings.statsOrder[1]).toBe('heatmap')
	expect(reorderSpy).toHaveBeenCalledWith(host.settings.statsOrder)
	expect(saveSpy).toHaveBeenCalled()
})
test('stats toggle in render row still routes through setControlValue sync hook', async () => {
	const { tab, host } = makeTab()
	const syncSpy = vi.fn(async () => {})
	;(host as any).syncStatsNote = syncSpy
	const stats = tab.getSettingDefinitions().find((d: any) => d.heading === 'Stats') as any
	const setting = new Setting({} as any)
	stats.items.find((d: any) => d.name === 'Heatmap').render(setting, {} as any)
	const toggle = setting.components.find((c: any) => c instanceof ToggleComponent) as any
	await toggle.changeCb(true)
	expect(syncSpy).toHaveBeenCalledWith('heatmap', true)
})
```

契约更新：`controlDefs(empty.tab)` 38→33（5 行 render 化）；fullRows 44/45 不变；冻结表 name/desc 不变；「25 control rows in the first six sections」不受影响（Stats 不在那六组）。stub：ButtonComponent 增 `clickCb: ((evt?: MouseEvent) => any) | null = null`，onClick 存 cb

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settingsDefinitions.test.ts`
Expected: FAIL（render 行不存在/计数不符）

- [ ] **Step 3: 实现设置层**

1. Settings + DEFAULT_SETTINGS 加 statsOrder；SettingsHost 加 reorderStatsNote?
2. Stats 组：folder textDef 不变；5 行按 `this.s.statsOrder` 生成 render 行（name/desc 用既有文案常量表 view→{name,desc,key}）
3. renderStatsRow(setting, view, idx)：setName/setDesc；controlEl 先插手柄 span（文本 '⠿'，cls 'at-stats-grip'）；addToggle setValue(this.s[key]).onChange(v => this.setControlValue(key, v))；两个 addButton setIcon('arrow-up'/'arrow-down')，边界 setDisabled，onClick → this.moveStatsView(view, idx∓1)
4. DnD（守卫 `typeof setting.settingEl?.addEventListener === 'function'`）：settingEl.draggable = true；dragstart 存 view 到 dataTransfer + 加 cls；dragover preventDefault + 目标 cls；drop 取 view → moveStatsView(view, 目标 idx)；dragend 清 cls
5. moveStatsView：`this.s.statsOrder = moveStatsView(this.s.statsOrder, view, toIndex)` → await save → await host.reorderStatsNote?.(this.s.statsOrder) → this.update()

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/settingsDefinitions.test.ts tests/settingsControls.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts tests/obsidian-stub.ts tests/settingsDefinitions.test.ts
git commit -m "feat(settings): draggable stats rows with up/down buttons and order sync"
```

### Task 4: main 胶水——重排笔记、顺序插入、加载净化

**Files:**
- Modify: `src/main.ts`（reorderStatsNote 新方法；syncStatsNote 插入带 order；onload 净化）

**Interfaces:**
- Consumes: Task 1/2 的 `reorderStatsBlocks` / `normalizeStatsOrder` / `insertStatsBlock(text, view, order)`；Task 3 的 `SettingsHost.reorderStatsNote` 签名
- Produces: `AppleTimerPlugin.reorderStatsNote(order: StatsViewName[]): Promise<void>`

- [ ] **Step 1: 实现胶水**（obsidian 胶水无单测，走 Task 5 GUI）

```typescript
async reorderStatsNote(order: StatsViewName[]): Promise<void> {
	try {
		const path = statsNotePath(this.settings.statsNoteFolder)
		const file = this.app.vault.getAbstractFileByPath(path)
		if (file instanceof TFile) {
			await this.app.vault.process(file, (text) => reorderStatsBlocks(text, order))
		}
	} catch (e) {
		new Notice(`Apple Timer: couldn't reorder the stats note — ${e instanceof Error ? e.message : String(e)}`)
	}
}
```

syncStatsNote 两处 insertStatsBlock 调用补第三参 `this.settings.statsOrder`；onload 的 Record 重拷贝区后加 `this.settings.statsOrder = normalizeStatsOrder(this.settings.statsOrder)`（返回新数组，同时解决共享引用与净化）

- [ ] **Step 2: 全量测试 + 构建 + lint**

Run: `npm test && npm run build && npm run lint`
Expected: 全绿零错误

- [ ] **Step 3: Commit**

```bash
git add src/main.ts
git commit -m "feat(stats): reorder glue, order-aware sync, load-time normalize"
```

### Task 5: 样式、三语 README、GUI 验证收尾

**Files:**
- Modify: `styles.css`（手柄/按钮/dragover 指示）
- Modify: `README.md` / `README-CN.md` / `README-JP.md`（Stats note 小节补排序段）
- Modify: `docs/manual-gui-checklist.md`

- [ ] **Step 1: CSS**

`.at-stats-grip`（cursor: grab、text-faint、margin-right）、`.at-stats-row-over`（上边框 2px 交互色指示）、拖拽中行半透明类；↑↓ 按钮沿用 Obsidian 默认 clickable-icon 样式

- [ ] **Step 2: 三语 README Stats note 小节各补一段**

要点：设置里拖拽手柄或 ↑↓ 排序（移动端用按钮）；顺序存设置随设备同步；笔记块序立即跟随；重开的图插回顺序位置；块间用户文字不受影响。中文全角标点、段末不落句号

- [ ] **Step 3: GUI 活体验证**（CDP；dev-vault 链接临时重指工作树、验后还原；Obsidian 需带 9222 端口，重启前先征得用户同意）

清单：↑↓ 按钮点击 → 设置行序与笔记块序同步变化、块间用户文字与改过参数保全；拖拽（CDP Input.dispatchDragEvent 或真实鼠标事件）同效；关再开 Week → 插回顺序位置；笔记删除时排序静默 no-op；边界按钮禁用；拖拽取消无残态；坏 statsOrder（手改 data.json 塞未知 view）加载净化

- [ ] **Step 4: 收尾门禁**

Run: `npm test && npm run build && npm run lint`
Expected: 全绿；三语各 grep 排序关键词与 pomodoro 自查

- [ ] **Step 5: Commit**

```bash
git add styles.css README.md README-CN.md README-JP.md docs/manual-gui-checklist.md
git commit -m "docs: trilingual README, styles and GUI checklist for stats ordering"
```