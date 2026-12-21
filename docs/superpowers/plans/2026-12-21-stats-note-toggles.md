# 统计笔记开关（Stats note toggles）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 设置里每种 apple-stats 图一个开关，打开即在专属统计笔记（默认 `Apple/apple-stats.md`）里插入对应代码块，关闭即删掉该块。

**Architecture:** 纯逻辑模块负责 markdown 里块的识别/增删（零 obsidian import，TDD）；设置层走现有声明式控制（ControlKey 标量直通 + `setControlValue` 按键副作用，先例 `systemNotification`）；main.ts 胶水负责 vault 读写与首建打开。不动记录格式与现有渲染层。

**Tech Stack:** TypeScript、vitest（obsidian 由 tests/obsidian-stub.ts 顶替）、Obsidian Plugin API（vault.process / createFolder / create）

**Spec:** `docs/superpowers/specs/2026-12-21-stats-note-toggles-design.md`

## Global Constraints

- 一切用户可见字符串禁止出现 pomodoro；内部标识符避开 pomo/pomodoro 命名（项目 CLAUDE.md 品牌规则）
- 纯逻辑模块（src/records/statsNote.ts）零 obsidian import；obsidian 胶水走手动/GUI 验证
- 不改记录行格式、不动 `parseStatsBlockParams` 与渲染层；`.npmrc` 与 vitest 的 `env.TZ = 'Asia/Shanghai'` 钉子不删
- 三语 README（README.md / README-CN.md / README-JP.md）同步；链接一律绝对 URL
- 插件永不删除用户文件；每次开关只增删对应 view 的一个块，其余内容不碰
- 提交只挑本任务文件；不 push

## Review Focus

1. README 式文档示例（````markdown 外层围栏里包着 ```apple-stats）不是活块——增删都不得碰它（Task 1/2 测试钉住）
2. 空块（无 `view:` 行）语义上是 heatmap——heatmap 开关的插入幂等与删除都要命中它（Task 1/2 测试）
3. 用户改过参数的块：拨别的开关不得冲掉改动；同 view 多块只删第一个（Task 1/2 测试）
4. 统计笔记落在记录目录内不得产生幻影记录（Task 4 recordIndex 测试）
5. 关闭开关时笔记不存在 → 静默 no-op，不建文件不报错；目录非法 → Notice 提示但开关状态照常保存（Task 4 手动验证）

---

### Task 1: 纯模块——围栏扫描与插入

**Files:**
- Create: `src/records/statsNote.ts`
- Test: `tests/statsNote.test.ts`

**Interfaces:**
- Consumes: `parseStatsBlockParams(source: string): StatsBlockParams`（src/records/heatmap.ts，已有，view 字段含默认 heatmap 语义）
- Produces:
  - `export type StatsViewName = 'heatmap' | 'orchard' | 'week' | 'calibration' | 'interruptions'`
  - `export const STATS_NOTE_HEADING = '# Apple stats'`
  - `export function insertStatsBlock(text: string, view: StatsViewName): string`

- [ ] **Step 1: 写失败测试**（tests/statsNote.test.ts，describe 'insertStatsBlock'）

```typescript
import { describe, expect, it } from 'vitest'
import { insertStatsBlock, STATS_NOTE_HEADING } from '../src/records/statsNote'

const block = (view: string) => '```apple-stats\nview: ' + view + '\n```'

it('appends the block after a heading, one blank line apart', () => {
	expect(insertStatsBlock(STATS_NOTE_HEADING + '\n', 'heatmap'))
		.toBe('# Apple stats\n\n' + block('heatmap') + '\n')
})
it('is idempotent when a block of the same view exists, even with edited params', () => {
	const text = '# Apple stats\n\n```apple-stats\nview: heatmap\nrange: 30d\n```\n'
	expect(insertStatsBlock(text, 'heatmap')).toBe(text)
})
it('treats an empty apple-stats block as heatmap (no duplicate insert)', () => {
	const text = '```apple-stats\n```\n'
	expect(insertStatsBlock(text, 'heatmap')).toBe(text)
})
it('keeps user text and other-view blocks untouched', () => {
	const text = '# My page\n\nmy notes\n\n' + block('orchard') + '\n'
	expect(insertStatsBlock(text, 'week'))
		.toBe(text + '\n' + block('week') + '\n')
})
it('ignores an apple-stats example wrapped in a longer markdown fence', () => {
	const text = '````markdown\n' + block('heatmap') + '\n````\n'
	expect(insertStatsBlock(text, 'heatmap'))
		.toBe(text + '\n' + block('heatmap') + '\n')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 src/records/statsNote.ts**

围栏扫描算法（签名与测试定不下的部分）：逐行扫，维护 `openLen`（0 = 围栏外）。遇 `/^(`{3,})(.*)$/` 的行：围栏外 → 开栏记长度，info 恰为 `apple-stats` 时记录块起点；围栏内 → 仅当反引号数 ≥ openLen 且 info 为空才闭栏（CommonMark 规则，内层短围栏是字面内容），闭栏时收块。块内容交 `parseStatsBlockParams` 取 view。插入：已有同 view 块 → 原样返回；否则规范化结尾换行、必要时补一个空行，追加 '```apple-stats\nview: <view>\n```\n'。行拆分用 `/\r?\n/`、拼接用 `\n`（vault 笔记为 LF，builder 裁量已定）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: PASS（5 例）

- [ ] **Step 5: Commit**

```bash
git add src/records/statsNote.ts tests/statsNote.test.ts
git commit -m "feat(stats): pure apple-stats block scanner and idempotent insert"
```

### Task 2: 纯模块——删除与路径

**Files:**
- Modify: `src/records/statsNote.ts`
- Test: `tests/statsNote.test.ts`

**Interfaces:**
- Consumes: Task 1 的扫描器与 `insertStatsBlock`
- Produces:
  - `export function removeStatsBlock(text: string, view: StatsViewName): string`
  - `export function statsNotePath(folder: string): string`

- [ ] **Step 1: 写失败测试**（追加 describe）

```typescript
import { removeStatsBlock, statsNotePath } from '../src/records/statsNote'

it('removes the matching block and restores the original text (round-trip)', () => {
	const base = '# Apple stats\n'
	expect(removeStatsBlock(insertStatsBlock(base, 'heatmap'), 'heatmap')).toBe(base)
})
it('removes only the first block when the same view appears twice', () => {
	const text = block('heatmap') + '\n\nuser line\n\n' + block('heatmap') + '\n'
	expect(removeStatsBlock(text, 'heatmap')).toBe('user line\n\n' + block('heatmap') + '\n')
})
it('leaves other blocks and user text intact, one blank line between survivors', () => {
	const text = '# Apple stats\n\n' + block('heatmap') + '\n\n' + block('orchard') + '\n'
	expect(removeStatsBlock(text, 'heatmap')).toBe('# Apple stats\n\n' + block('orchard') + '\n')
})
it('is a no-op when no block matches', () => {
	const text = '# Apple stats\n\n' + block('orchard') + '\n'
	expect(removeStatsBlock(text, 'heatmap')).toBe(text)
})
it('removes an empty apple-stats block as heatmap', () => {
	expect(removeStatsBlock('```apple-stats\n```\n', 'heatmap')).toBe('')
})
it('never touches a wrapped documentation example', () => {
	const text = '````markdown\n' + block('heatmap') + '\n````\n'
	expect(removeStatsBlock(text, 'heatmap')).toBe(text)
})
it('statsNotePath joins, trims and defaults', () => {
	expect(statsNotePath('Apple')).toBe('Apple/apple-stats.md')
	expect(statsNotePath(' Apple/ ')).toBe('Apple/apple-stats.md')
	expect(statsNotePath('')).toBe('apple-stats.md')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: FAIL（removeStatsBlock / statsNotePath 未定义）

- [ ] **Step 3: 实现**

删除：定位首个同 view 块，删其行；接缝处若出现连续两个空行收成一个；文件首尾残留的空行收掉、结尾恰留一个换行（使 round-trip 精确还原）。无匹配原样返回。`statsNotePath`：trim + 去尾部 `/`，空串 → `apple-stats.md`，否则 `${folder}/apple-stats.md`

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/statsNote.test.ts`
Expected: PASS（累计 12 例）

- [ ] **Step 5: Commit**

```bash
git add src/records/statsNote.ts tests/statsNote.test.ts
git commit -m "feat(stats): surgical block removal and stats note path helper"
```

### Task 3: 设置层——字段、Stats 分组与副作用钩子

**Files:**
- Modify: `src/settings.ts`（Settings 接口 ~L32-100、DEFAULT_SETTINGS ~L104、SettingsHost ~L162、setControlValue ~L196、getSettingDefinitions 的 Logging 组后 ~L306）
- Modify: `src/settings/controlValues.ts`（ControlKey 联合 ~L23-30）
- Test: `tests/settingsControls.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `StatsViewName`
- Produces:
  - Settings 新字段：`statsNoteFolder: string`（默认 `'Apple'`）、`statsHeatmap` / `statsOrchard` / `statsWeek` / `statsCalibration` / `statsInterruptions: boolean`（默认全 `false`）
  - `export const STATS_TOGGLE_VIEWS: Partial<Record<ControlKey, StatsViewName>>`（controlValues.ts，5 个开关键 → view 的映射）
  - `SettingsHost.syncStatsNote?(view: StatsViewName, enabled: boolean): Promise<void>`

- [ ] **Step 1: 写失败测试**（tests/settingsControls.test.ts 追加）

```typescript
it('round-trips the six stats keys through read/writeControlValue', () => {
	const s = { ...DEFAULT_SETTINGS }
	writeControlValue(s, 'statsNoteFolder', 'Charts')
	writeControlValue(s, 'statsHeatmap', true)
	expect(readControlValue(s, 'statsNoteFolder')).toBe('Charts')
	expect(readControlValue(s, 'statsHeatmap')).toBe(true)
	expect(readControlValue(s, 'statsOrchard')).toBe(false)
})
it('STATS_TOGGLE_VIEWS maps exactly the five toggle keys to views', () => {
	expect(STATS_TOGGLE_VIEWS).toEqual({
		statsHeatmap: 'heatmap', statsOrchard: 'orchard', statsWeek: 'week',
		statsCalibration: 'calibration', statsInterruptions: 'interruptions',
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settingsControls.test.ts`
Expected: FAIL（键不存在）

- [ ] **Step 3: 实现设置层**

1. Settings 接口与 DEFAULT_SETTINGS 加 6 字段（main.ts L276 的 Object.assign 合并让旧 data.json 自动取默认值，无需迁移）
2. ControlKey 联合加 6 键——全是标量，read/writeControlValue 走 default 直通，无需新分支
3. controlValues.ts 加 `STATS_TOGGLE_VIEWS` 映射（import type StatsViewName）
4. SettingsHost 加可选方法 `syncStatsNote?`；setControlValue 在 `await this.save()` 之后加：

```typescript
const statsView = STATS_TOGGLE_VIEWS[key as ControlKey]
if (statsView) await this.host.syncStatsNote?.(statsView, value === true)
```

5. getSettingDefinitions 在 Logging 组后插 Stats 组（文案为最终 copy，禁 pomodoro）：

```typescript
{
	type: 'group',
	heading: 'Stats',
	items: [
		this.textDef('Stats note folder',
			'Vault folder for the stats note (apple-stats.md). The toggles below add or remove each chart\'s block in that note',
			'statsNoteFolder', 'Apple'),
		this.toggleDef('Heatmap', 'GitHub-style heatmap of your completed focus sessions', 'statsHeatmap'),
		this.toggleDef('Year orchard', 'An apple tree growing your whole year of sessions', 'statsOrchard'),
		this.toggleDef('Week orchard', 'Seven day-trees for the current week', 'statsWeek'),
		this.toggleDef('Estimate calibration', 'How your estimates compare with actual sessions', 'statsCalibration'),
		this.toggleDef('Interruptions', 'Reasons, hours and split of your interruption notes', 'statsInterruptions'),
	],
},
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/settingsControls.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/settings/controlValues.ts tests/settingsControls.test.ts
git commit -m "feat(settings): Stats group with per-chart toggles and sync hook"
```

### Task 4: main.ts 胶水——建笔记、增删块、首建打开

**Files:**
- Modify: `src/main.ts`（AppleTimerPlugin 类内新增方法，import 区补 statsNote 模块）
- Test: `tests/recordIndex.test.ts`（追加幻影记录用例）

**Interfaces:**
- Consumes: Task 1/2 的 `insertStatsBlock` / `removeStatsBlock` / `statsNotePath` / `STATS_NOTE_HEADING` / `StatsViewName`；Task 3 的 `SettingsHost.syncStatsNote` 签名
- Produces: `AppleTimerPlugin.syncStatsNote(view: StatsViewName, enabled: boolean): Promise<void>`（满足 SettingsHost）

- [ ] **Step 1: 写失败测试**（tests/recordIndex.test.ts 追加，沿用该文件既有的索引构造方式）

用例：目录里放一篇内容为 `'# Apple stats\n\n```apple-stats\nview: heatmap\n```\n'` 的笔记 → 索引记录数为 0（统计笔记不产生幻影记录）

- [ ] **Step 2: 跑测试确认结果**

Run: `npx vitest run tests/recordIndex.test.ts`
Expected: 若解析层本就忽略代码块则直接 PASS（此步是验证而非驱动）；若 FAIL 则说明解析层误读，停下来向用户报告，不得擅改记录解析层

- [ ] **Step 3: 实现 syncStatsNote 胶水**

逻辑（obsidian 胶水，无单测，走 Step 5 手动验证）：

```typescript
async syncStatsNote(view: StatsViewName, enabled: boolean): Promise<void> {
	try {
		const path = statsNotePath(this.settings.statsNoteFolder)
		const existing = this.app.vault.getAbstractFileByPath(path)
		if (!enabled) {
			if (existing instanceof TFile) {
				await this.app.vault.process(existing, (text) => removeStatsBlock(text, view))
			}
			return // 笔记不存在：静默 no-op
		}
		if (existing instanceof TFile) {
			await this.app.vault.process(existing, (text) => insertStatsBlock(text, view))
			return
		}
		// 首建：确保目录 → 建笔记（H1 + 本块）→ 打开
		const folder = path.slice(0, path.lastIndexOf('/'))
		if (folder !== '' && this.app.vault.getAbstractFileByPath(folder) === null) {
			await this.app.vault.createFolder(folder)
		}
		const file = await this.app.vault.create(path, insertStatsBlock(STATS_NOTE_HEADING + '\n', view))
		await this.app.workspace.getLeaf(false).openFile(file)
	} catch (e) {
		new Notice(`Apple Timer: couldn't update the stats note — ${e instanceof Error ? e.message : String(e)}`)
	}
}
```

注意：createFolder 对已存在目录会抛错，上面已先查；并发竞态抛错落 Notice 可接受。嵌套目录（如 `A/B`）createFolder 会一并建父级，Obsidian API 行为如此，无需递归

- [ ] **Step 4: 全量测试 + 构建**

Run: `npm test && npm run build`
Expected: 全绿

- [ ] **Step 5: GUI 手动验证**（dev-vault 插件目录是指向主仓根的符号链接，工作树验证须临时重指到本工作树、验完还原；CDP 工具链 /tmp/at-gui/cdp.mjs，切预览用 toggle-preview 命令）

清单：开 Heatmap → 笔记自动创建并打开、图渲染；再开 Year orchard → 追加块；手改 heatmap 块 `range: 30d` 后拨 Week 开关 → 改动仍在；关 Heatmap → 只删其块；全关 → 笔记保留空壳；删笔记后再开 → 重建；关一个笔记不存在时的开关 → 无报错；笔记在编辑器打开且有未保存输入时拨开关 → 输入不丢（vault.process 原子性）

- [ ] **Step 6: Commit**

```bash
git add src/main.ts tests/recordIndex.test.ts
git commit -m "feat(stats): stats note sync glue — create, surgical edits, open on first create"
```

### Task 5: 三语 README 与 GUI 清单收尾

**Files:**
- Modify: `README.md` / `README-CN.md` / `README-JP.md`（Stats code block 节附近新增小节 + Settings 表格补行）
- Modify: `docs/manual-gui-checklist.md`

**Interfaces:**
- Consumes: Task 3 的最终设置文案、Task 4 的实际行为
- Produces: 文档，无代码接口

- [ ] **Step 1: 三语 README 各加「Stats note」小节**

内容要点（各语言对应翻译，中文用全角标点）：设置 Stats 分组 5 个开关；打开即在 `<Stats note folder>/apple-stats.md`（默认 `Apple/apple-stats.md`）插入对应块，首次创建自动打开；关闭删对应块；笔记归用户所有，可自由编辑参数与加内容，插件只增删对应块、永不删笔记；手动删块后关一下再开即可找回；改目录不搬迁旧笔记。Settings 表格补 6 行（folder + 5 开关，默认 off / Apple）。链接一律绝对 URL

- [ ] **Step 2: 三语一致性自查**

Run: `grep -n "Stats note" README.md README-CN.md README-JP.md`（CN/JP 按各自译名 grep）
Expected: 三语都有新小节与表格行；再各 grep 一遍 `pomodoro` 确认新增文案无违禁词（manifest description 与 README 首句的既有例外不算）

- [ ] **Step 3: docs/manual-gui-checklist.md 补本次 GUI 项**（Task 4 Step 5 清单落档）

- [ ] **Step 4: 收尾验证**

Run: `npm test && npm run build`
Expected: 全绿

- [ ] **Step 5: Commit**

```bash
git add README.md README-CN.md README-JP.md docs/manual-gui-checklist.md
git commit -m "docs: trilingual README and GUI checklist for stats note toggles"
```