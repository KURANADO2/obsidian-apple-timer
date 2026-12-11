# apple-stats 统计代码块 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在任意笔记里贴一个 `apple-stats` 代码块即可渲染 GitHub 贡献墙风格的 🍎 专注热力图，零第三方依赖（不装 Dataview 也能用）

**Architecture:** 数据层新增 `RecordIndex`（整文件夹索引 + mtime 缓存 + 跨文件去重 + provenance），聚合与网格模型为纯函数（`src/records/heatmap.ts`，零 obsidian 运行时依赖），渲染与刷新是薄胶水（`src/ui/statsBlock.ts` 的 `MarkdownRenderChild` + 注册表），main.ts 只做接线。本单建的数据层为第 2 单（注意力徽章）、第 3 单（果园年视图）复用

**Tech Stack:** TypeScript + esbuild + vitest（node 环境、obsidian-stub alias、TZ 钉死 Asia/Shanghai）+ Obsidian API（registerMarkdownCodeBlockProcessor / MarkdownRenderChild / vault.adapter）

**Spec:** `docs/superpowers/specs/2026-12-11-apple-stats-block-design.md`（已获用户批准，含全部拍板记录）

## Global Constraints

- 一切新增用户可见字符串禁止出现 pomodoro（仓库 CLAUDE.md 品牌规则，最高优先）
- 新 CSS 类一律 `at-stats-` 前缀；色值用 CSS 变量，深浅主题各一组；禁止 `el.style.x = …` 内联赋值（eslint obsidianmd/no-static-styles-assignment），动态视觉全部走 class
- 计时器一律 `window.setTimeout` / `window.clearTimeout`（obsidianmd/prefer-window-timers）
- `src/records/heatmap.ts` 与 `src/records/index.ts` 零 obsidian 运行时 import（对 store.ts 的 VaultIO 只允许 `import type`）
- 不动 vitest.config.ts 的 `env.TZ` 钉子；不动 minAppVersion / versions.json / manifest.json
- 记录行格式是对外契约：本计划全部只读，不改 formatRecordLine / parseRecordLines 行为
- 所有命令在工作树根目录 `/Users/jing/Code/GitHub/obsidian-apple-timer/.claude/worktrees/apple-stats-block` 运行
- 开工前先 `npm ci`（工作树没有 node_modules）
- 提交信息用英文 conventional commits（与现有历史一致）；只提交本任务文件

## Review Focus

1. 垃圾块内容（`]]garbage[[`、无冒号行、纯空白）→ 渲染回退热力图 + 弱化警示行，永不抛错炸块 → Task 4 测试钉住
2. recordFolder 不存在或为空（全新安装）→ 空态块，不崩 → Task 3 测试 + Task 8 GUI 钉住
3. iCloud 同步冲突副本（`Apple/2026-12 2.md` 含重复行）→ 当日格子数字不翻倍 → Task 3 测试 + Task 8 种子数据钉住
4. 午夜边界记录（23:59 与次日 00:00）→ 归入相邻两个本地日格子 → Task 5 测试钉住
5. 损坏 data.json 导致 focusMinutes 为 0/负数/NaN → 色阶仍在 1..4，无 NaN/Infinity → Task 5 测试钉住

---

### Task 0: 环境准备与计划落库

**Files:**
- 本计划文件（已存在）：`docs/superpowers/plans/2026-12-11-apple-stats-block.md`

- [ ] **Step 1: 安装依赖**

Run: `npm ci`
Expected: 退出码 0，node_modules 就位

- [ ] **Step 2: 基线验证**

Run: `npm test && npm run build && npm run lint`
Expected: 全部通过；记下 lint 的 warning 基线条数（main 上遗留若干条已知 warning，用户已决定不修），后续任务以「不超过基线、0 error」为准

- [ ] **Step 3: Commit 计划文档**

```bash
git add docs/superpowers/plans/2026-12-11-apple-stats-block.md
git commit -m "docs(plans): add apple-stats code block implementation plan"
```

---

### Task 1: 共享谓词 isOwnDoneFocus

**Files:**
- Modify: `src/records/stats.ts`
- Test: `tests/stats.test.ts`

**Interfaces:**
- Consumes: `SessionRecord`（src/types.ts）、既有 `rec()` 测试 helper（tests/stats.test.ts）
- Produces: `export function isOwnDoneFocus(r: SessionRecord, ownAuthor: string): boolean` — 当且仅当 `r.kind === 'focus' && r.status === 'done' && (r.author === '' || r.author === ownAuthor)`。Task 5 的聚合复用同一谓词，口径一致性由此保证（spec §6.4）

- [ ] **Step 1: 写失败测试**（tests/stats.test.ts 追加 describe，沿用文件内既有 `rec()` helper）

```ts
describe('isOwnDoneFocus', () => {
	test('own and legacy unsigned done focus rows count; everything else does not', () => {
		expect(isOwnDoneFocus(rec(), '')).toBe(true)                       // legacy 空 author
		expect(isOwnDoneFocus(rec({ author: 'me' }), 'me')).toBe(true)
		expect(isOwnDoneFocus(rec({ author: 'peer' }), 'me')).toBe(false)  // 规则 A
		expect(isOwnDoneFocus(rec({ kind: 'break' }), '')).toBe(false)
		expect(isOwnDoneFocus(rec({ status: 'abandoned' }), '')).toBe(false)
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/stats.test.ts`
Expected: FAIL（isOwnDoneFocus 未导出）

- [ ] **Step 3: 实现并重构 todayStats**

在 `src/records/stats.ts` 导出 `isOwnDoneFocus`；把 `todayStats` 循环里的 author 过滤 + kind/status 判断替换为对该谓词的调用（行为不变，既有 todayStats 用例必须原样通过）。同时把 stats.ts 顶部注释更新为说明谓词被 today 汇总与热力图共享

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/stats.test.ts`
Expected: PASS（新旧用例全绿）

- [ ] **Step 5: Commit**

```bash
git add src/records/stats.ts tests/stats.test.ts
git commit -m "refactor(stats): extract isOwnDoneFocus shared by today summary and heatmap"
```

---

### Task 2: VaultIO 扩展 list / stat

**Files:**
- Modify: `src/records/store.ts`（VaultIO 接口 + obsidianVaultIO）
- Test: `tests/store.test.ts`

**Interfaces:**
- Consumes: `obsidian` 的 `DataAdapter.list(path): Promise<ListedFiles>`（`{ files: string[]; folders: string[] }`，仅直接子级）、`DataAdapter.stat(path): Promise<Stat | null>`（Stat.mtime 为 unix ms）
- Produces: VaultIO 新增两个成员——`list(folder: string): Promise<string[]>`：folder 下全部后代 `.md` 文件路径（递归、字典序排序、folder 不存在或 list 抛错时返回 `[]`）；`stat(path: string): Promise<{ mtimeMs: number } | null>`：不存在返回 null。Task 3 消费

- [ ] **Step 1: 写失败测试**（tests/store.test.ts 新 describe；fake vault 只需 adapter.list / adapter.stat 两个方法）

```ts
describe('obsidianVaultIO list/stat', () => {
	const tree: Record<string, { files: string[]; folders: string[] }> = {
		'Apple': { files: ['Apple/2026-12.md', 'Apple/notes.txt'], folders: ['Apple/old'] },
		'Apple/old': { files: ['Apple/old/2026-01.md'], folders: [] },
	}
	const fakeVault = {
		adapter: {
			async list(p: string) {
				const entry = tree[p]
				if (!entry) throw new Error(`ENOENT: ${p}`) // Obsidian 对不存在目录的行为
				return entry
			},
			async stat(p: string) {
				return p === 'Apple/2026-12.md' ? { type: 'file', ctime: 0, mtime: 1765000000000, size: 10 } : null
			},
		},
	}
	const io = obsidianVaultIO(fakeVault as never)

	test('list walks nested folders, keeps only .md, sorts', async () => {
		expect(await io.list('Apple')).toEqual(['Apple/2026-12.md', 'Apple/old/2026-01.md'])
	})
	test('list on a missing folder returns []', async () => {
		expect(await io.list('Nope')).toEqual([])
	})
	test('stat returns mtimeMs, null when missing', async () => {
		expect(await io.stat('Apple/2026-12.md')).toEqual({ mtimeMs: 1765000000000 })
		expect(await io.stat('gone.md')).toBeNull()
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/store.test.ts`
Expected: FAIL（io.list is not a function；且 FakeIO 缺成员导致 TS 编译错也算失败信号）

- [ ] **Step 3: 实现**

1. `VaultIO` 接口追加 `list` 与 `stat` 两个成员（签名见 Interfaces）
2. `obsidianVaultIO.list`：队列式遍历——种子为 folder，每轮 `adapter.list(dir)`，files 中以 `.md` 结尾者入结果，folders 全部入队；整体 try/catch，任何抛错（目录不存在）返回 `[]`；最后 `result.sort()`
3. `obsidianVaultIO.stat`：`const st = await vault.adapter.stat(path); return st ? { mtimeMs: st.mtime } : null`
4. tests/store.test.ts 的 `FakeIO` 补两成员以满足接口：新增 `mtimes = new Map<string, number>()`；`list(folder)` = `[...this.files.keys()].filter(p => p.startsWith(folder + '/') && p.endsWith('.md')).sort()`；`stat(path)` = `this.files.has(path) ? { mtimeMs: this.mtimes.get(path) ?? 1 } : null`。既有断言不受影响（calls 数组不记录新方法也可，二选一，保持既有用例绿即可）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/store.test.ts && npm test`
Expected: PASS，全仓测试无回归

- [ ] **Step 5: Commit**

```bash
git add src/records/store.ts tests/store.test.ts
git commit -m "feat(store): extend VaultIO with recursive list and stat"
```

---

### Task 3: RecordIndex（mtime 缓存 + 去重 + provenance）

**Files:**
- Create: `src/records/index.ts`
- Test: `tests/recordIndex.test.ts`

**Interfaces:**
- Consumes: `VaultIO`（Task 2）、`parseRecordLines`（src/records/format.ts）、`Settings`（src/settings.ts）、`SessionRecord`（src/types.ts）
- Produces:
  - `export type IndexedRecord = SessionRecord & { sourcePath: string }`
  - `export class RecordIndex { constructor(io: VaultIO, getSettings: () => Settings); getAllRecords(): Promise<IndexedRecord[]>; invalidateAll(): void }`
  - Task 5（模型入参）、Task 6（注册表取数）、Task 7（main 接线）消费

**语义（全部由测试钉住）：**
- getAllRecords：`io.list(getSettings().recordFolder)` → 对每个路径 `io.stat`；stat 为 null → 从缓存删除并跳过；缓存命中（mtimeMs 相等）→ 直接用缓存的 records；未命中 → `io.read` + `parseRecordLines` + 逐条附 `sourcePath`，读失败 console.warn 跳过该文件（不缓存、不抛）；遍历完把缓存中不在本次列表里的路径剔除
- 跨文件去重：键 `${startMs}|${endMs}|${kind}|${author}`，保留路径字典序首个
- 不受 `enableLogging` 开关影响（关了 logging 历史照样可见）
- invalidateAll：清空缓存

- [ ] **Step 1: 写失败测试**（新文件 tests/recordIndex.test.ts；自建 fake IO——带 readCalls 计数与可编程 mtime/读错误；记录行用 formatRecordLine 生成保证格式真实）

用例清单（每个一个 test）：
1. `returns parsed records with sourcePath provenance` — 两个文件各一行，断言 records.length === 2 且各自 sourcePath 正确
2. `dedupes identical rows across files, keeping the path-order first` — `Apple/2026-12.md` 与 `Apple/2026-12 2.md`（iCloud 冲突副本命名，字典序在 `.md` 前）含完全相同的行 → 1 条记录，sourcePath === 'Apple/2026-12 2.md'
3. `keeps rows with different startMs` — 同键差 1ms → 2 条都保留
4. `does not re-read files whose mtime is unchanged` — 连续两次 getAllRecords，readCalls === 文件数
5. `re-reads only the file whose mtime changed` — 改一个文件的 mtime 与内容 → readCalls 增量 === 1，新内容生效
6. `drops records of deleted files` — 删一个文件（list/stat 不再返回）→ 记录消失
7. `skips a file that fails to read and keeps the rest` — 一个文件 read 抛错 → 其余照常返回，不抛
8. `empty folder returns []` — list 返回 []
9. `invalidateAll forces re-reads` — 调用后 readCalls 重新增长
10. `ignores enableLogging=false` — settings.enableLogging = false 时仍返回历史记录

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/recordIndex.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 src/records/index.ts**

`import type { VaultIO } from './store'`（仅类型）；私有 `cache = new Map<string, { mtimeMs: number; records: IndexedRecord[] }>()`；getAllRecords 按上述语义实现，去重用 `Set<string>` 在汇总循环里做

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/recordIndex.test.ts && npm test`
Expected: PASS，无回归

- [ ] **Step 5: Commit**

```bash
git add src/records/index.ts tests/recordIndex.test.ts
git commit -m "feat(records): add RecordIndex with mtime cache, provenance and cross-file dedupe"
```

---

### Task 4: 块参数解析 parseStatsBlockParams

**Files:**
- Create: `src/records/heatmap.ts`
- Test: `tests/heatmap.test.ts`

**Interfaces:**
- Consumes: 无（纯字符串处理）
- Produces:
  - `export interface StatsBlockParams { view: string; rangeDays: number; warnings: string[] }`
  - `export function parseStatsBlockParams(source: string): StatsBlockParams`
  - Task 5 / Task 6 消费

**解析规则（测试钉住）：**
- 按 `/\r?\n/` 分行，trim 后跳过空行；每行匹配 `/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/`，不匹配 → warning `Unrecognized line "…" — ignored`；key 转小写，value trim 后转小写
- `view`：缺省或空 → `'heatmap'`；`'heatmap'` → `'heatmap'`；其他值 → `'heatmap'` + warning `Unknown view "x" — showing the heatmap`
- `range`：缺省或空 → 90；`/^(\d+)(d|w)?$/` → 天数 = N ×（w ? 7 : 1）；N 为 0 或不匹配 → 90 + warning `Invalid range "…" — using the default of 90 days`；> 730 → 730 + warning `Range capped at 730 days`
- 未知 key → warning `Unknown option "key" — ignored`
- 同 key 重复出现：后者覆盖前者，不警示
- 任何输入（含全垃圾）不抛错

- [ ] **Step 1: 写失败测试**（新文件 tests/heatmap.test.ts）

```ts
describe('parseStatsBlockParams', () => {
	test('empty source → defaults without warnings', () => {
		expect(parseStatsBlockParams('')).toEqual({ view: 'heatmap', rangeDays: 90, warnings: [] })
	})
	test('parses view and range, keys case-insensitive', () => {
		const p = parseStatsBlockParams('View: Heatmap\nRange: 90d')
		expect(p.view).toBe('heatmap'); expect(p.rangeDays).toBe(90); expect(p.warnings).toEqual([])
	})
	test('week unit', () => expect(parseStatsBlockParams('range: 12w').rangeDays).toBe(84))
	test('bare number is days', () => expect(parseStatsBlockParams('range: 30').rangeDays).toBe(30))
	test('cap', () => {
		const p = parseStatsBlockParams('range: 5000d')
		expect(p.rangeDays).toBe(730); expect(p.warnings.some(w => w.includes('capped'))).toBe(true)
	})
	test.each(['abc', '0d', '-3d'])('invalid range %s falls back with warning', (v) => {
		const p = parseStatsBlockParams(`range: ${v}`)
		expect(p.rangeDays).toBe(90); expect(p.warnings.length).toBe(1)
	})
	test('unknown view warns, falls back to heatmap', () => {
		const p = parseStatsBlockParams('view: orchard')
		expect(p.view).toBe('heatmap'); expect(p.warnings.length).toBe(1)
	})
	test('unknown key warns', () => {
		expect(parseStatsBlockParams('color: red').warnings[0]).toContain('Unknown option "color"')
	})
	test('unrecognized line warns without throwing', () => {
		expect(parseStatsBlockParams(']]garbage[[').warnings[0]).toContain('Unrecognized line')
	})
	test('duplicate keys: last wins', () => {
		expect(parseStatsBlockParams('range: 10d\nrange: 20d').rangeDays).toBe(20)
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/heatmap.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**（按上述规则直写，无歧义）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/heatmap.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/records/heatmap.ts tests/heatmap.test.ts
git commit -m "feat(heatmap): add stats block parameter parser"
```

---

### Task 5: 热力图纯模型 buildHeatmapModel

**Files:**
- Modify: `src/records/heatmap.ts`
- Test: `tests/heatmap.test.ts`

**Interfaces:**
- Consumes: `isOwnDoneFocus`（Task 1）、`IndexedRecord`（Task 3）、`StatsBlockParams`（Task 4）、`dayKey`（src/format/time.ts）、`Settings` 类型
- Produces:
  - `export type HeatmapSettings = Pick<Settings, 'focusMinutes' | 'author'>`
  - `export interface HeatmapCell { dateMs: number | null; dayKey: string | null; count: number; minutes: number; level: number; inRange: boolean; sourcePath: string | null }`
  - `export interface MonthLabel { weekIndex: number; label: string }`
  - `export interface HeatmapModel { weeks: HeatmapCell[][]; monthLabels: MonthLabel[]; summaryText: string; warnings: string[]; empty: boolean }`
  - `export function buildHeatmapModel(params: StatsBlockParams, records: readonly IndexedRecord[], settings: HeatmapSettings, nowMs: number): HeatmapModel`
  - `export function heatmapCellTooltip(cell: HeatmapCell): string | null`
  - `export function formatHeatmapTotal(minutes: number): string`
  - Task 6 消费

**算法（测试钉住）：**
- 终点恒为 today（`dayKey(nowMs)`）；起点 `new Date(Y, M - 1, D - (rangeDays - 1))`（Date 规范化处理跨月/DST）；第 i 格日期 `new Date(y0, m0, d0 + i).getTime()`
- 桶聚合：`isOwnDoneFocus` 过滤 → `k = dayKey(r.startMs)`，`startKey <= k <= todayKey`（YYYY-MM-DD 字典序比较即时间序）才入桶；桶存 count/minutes/sourcePath（sourcePath 取该日首条）
- 色阶：`minutes === 0 → 0`；否则 `clamp(ceil(minutes / per), 1, 4)`，`per = Number.isFinite(focusMinutes) && focusMinutes > 0 ? focusMinutes : 25`
- 网格：周一起始，`(getDay() + 6) % 7` 算首格前置 out 数；尾部补 out 凑满 7 的倍数；out 格 `{ inRange: false, dateMs: null, dayKey: null, count: 0, minutes: 0, level: 0, sourcePath: null }`；chunk 成 weeks
- monthLabels：`MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']`（固定英文数组，不用 toLocaleString——CI locale 无关）；逐周：跳过无 in-range 格的周；该周若含某月 1 日则取该月，否则取首个 in-range 格的月；与上一个已发出的 label 不同（或尚无）则 push `{ weekIndex, label }`
- summaryText：`Last ${n} day${n === 1 ? '' : 's'} · ${count} 🍎 · ${formatHeatmapTotal(minutes)}`
- formatHeatmapTotal：h = floor(m/60)，rem = m % 60；h === 0 → `${m}m`；rem === 0 → `${h}h`；否则 `${h}h ${rem}m`
- heatmapCellTooltip：out → null；count > 0 → `${dayKey} · 🍎 ${count} · ${minutes} min`；否则 `${dayKey} · no sessions`
- empty：范围内 count 合计为 0；warnings：透传 params.warnings

- [ ] **Step 1: 写失败测试**（tests/heatmap.test.ts 追加；固定 `NOW = new Date(2026, 11, 11, 15, 0).getTime()`（周五），`rec()` helper 构造 IndexedRecord，默认 sourcePath 'Apple/2026-12.md'、focusMinutes 25、author ''）

用例清单：
1. `grid geometry: 7d ending Friday 2026-12-11` — weeks.length === 2；每行 7 格；weeks[0] 前 5 格 out；weeks[0][5].dayKey === '2026-12-05'（首个 in-range）；weeks[1][4].dayKey === '2026-12-11' 且 inRange；weeks[1][5] 与 [6] out；in-range 格总数 === 7
2. `excludes breaks, abandoned, peer rows; includes legacy unsigned rows` — 四条记录只有 own done focus 入桶（settings.author 分别为 '' 与 'me' 各测一次）
3. `excludes records before range start and in the future` — 12-01 与 12-12 的记录（range 7d）都不入桶
4. `buckets same-day records` — 同日 25+25 两条 → count 2、minutes 50、level 2、sourcePath 取首条
5. `level boundaries` — minutes 25/26/75/100/1000 → level 1/2/3/4/4
6. `fractional focusMinutes (seconds mode)` — focusMinutes = 5/60，1 分钟记录 → level 4
7. `corrupt focusMinutes never yields NaN` — focusMinutes 0 与 NaN 各一次，25 分钟记录 → level 在 1..4 且 Number.isFinite
8. `midnight boundary buckets into adjacent days` — 12-10 23:59 与 12-11 00:00 两条 → 分属 dayKey '2026-12-10' 与 '2026-12-11' 两格
9. `month labels for 30d ending 2026-12-11` — monthLabels 恰为 `[{ weekIndex: 0, label: 'Nov' }, { weekIndex: 3, label: 'Dec' }]`（起点 2026-11-12 周四；含 12-01 的周是 weekIndex 3；总周数 5）
10. `summary text` — 3 条 25min → `Last 7 days · 3 🍎 · 1h 15m`；formatHeatmapTotal(45)/(60)/(90)/(0) → '45m'/'1h'/'1h 30m'/'0m'
11. `empty model` — 无记录 → empty true、summaryText 含 '0 🍎'、weeks 结构仍完整
12. `warnings pass through` — params.warnings 原样出现在 model.warnings
13. `tooltip` — 有记录格 → `2026-12-11 · 🍎 2 · 50 min`；空格 → `2026-12-05 · no sessions`；out 格 → null

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/heatmap.test.ts`
Expected: FAIL（buildHeatmapModel 未导出）

- [ ] **Step 3: 实现**（按上述算法直写；heatmap.ts 保持零 obsidian import）

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/heatmap.test.ts && npm test`
Expected: PASS，无回归

- [ ] **Step 5: Commit**

```bash
git add src/records/heatmap.ts tests/heatmap.test.ts
git commit -m "feat(heatmap): add heatmap grid model with buckets, levels and month labels"
```

---

### Task 6: 渲染器 + 刷新注册表 + 样式（obsidian 胶水）

**Files:**
- Create: `src/ui/statsBlock.ts`
- Modify: `styles.css`（文件末尾追加）

**Interfaces:**
- Consumes: `RecordIndex` / `IndexedRecord`（Task 3）、`parseStatsBlockParams` / `buildHeatmapModel` / `heatmapCellTooltip` / `HeatmapCell` / `HeatmapModel`（Task 4/5）、`rotationFilePath`（src/records/format.ts）、obsidian 的 `App` / `MarkdownRenderChild` / `TFile`
- Produces:
  - `export interface StatsBlockDeps { app: App; index: RecordIndex; getSettings: () => Settings }`
  - `export class StatsBlockRegistry { constructor(deps: StatsBlockDeps); mount(source: string, el: HTMLElement): MarkdownRenderChild; markDirty(): void; dispose(): void }`
  - Task 7 消费

**行为（胶水层，GUI 验证为主）：**
- `mount` 返回 `StatsBlockChild extends MarkdownRenderChild`：onload → 注册进活动集合并触发首次渲染；onunload → 从集合移除
- 渲染流程：`el.empty()` → `await index.getAllRecords()` → await 之后先查 `el.isConnected`，false 直接返回（块已卸载）→ parse + build model → DOM 构建；整段 try/catch，失败时 console.warn + `el.createDiv({ cls: 'at-stats-warn', text: 'Apple Timer: could not render stats' })`
- `markDirty`：`window.clearTimeout` 旧计时，`window.setTimeout(…, 500)` 后遍历活动集合——`el.isConnected === false` 的条目移除，其余重新渲染
- `dispose`：清计时器
- DOM 结构（class 名钉死，样式据此写）：

```
.at-stats
  .at-stats-head          → summaryText
  .at-stats-warn × n      → model.warnings 每条一行
  .at-stats-empty         → 仅 empty 时：'No focus sessions in this range'
  .at-stats-body
    .at-stats-days        → 7 个 span，仅第 0/2/4 个有文本 Mon/Wed/Fri
    .at-stats-scroll
      .at-stats-grid      → 按 weeks 展平逐格 createDiv
      .at-stats-months    → weeks.length 个 span.at-stats-month，有 MonthLabel 的周填 label
```

- 格子：in-range → `at-stats-cell at-stats-level-{level}` + `at-stats-clickable`，`title` 与 `aria-label` 设为 heatmapCellTooltip 返回值，click → openDayLog；out → `at-stats-cell at-stats-out`，无 title 无 click
- openDayLog：`rotationFilePath(settings.recordFolder, settings.rotation, cell.dateMs)` 存在（`getAbstractFileByPath` instanceof TFile）→ `workspace.getLeaf(false).openFile`；否则回退 `cell.sourcePath` 同样检查后打开；都没有则无动作（spec §8.3 混合布局回退）
- 禁 `el.style.*` 赋值、禁裸 setTimeout（Global Constraints）

**styles.css 追加块**（初始值如下，Task 8 截图后可校准色值；全部用既有 Obsidian 主题变量 + 品牌红）：

```css
/* ---- apple-stats code block ---- */
.at-stats {
	--at-stats-cell: 11px;
	--at-stats-gap: 3px;
	--at-stats-1: #f6d5d8; --at-stats-2: #efadb4;
	--at-stats-3: #e8848e; --at-stats-4: #e35d6a;
	padding: 8px 0;
}
body.theme-dark .at-stats {
	--at-stats-1: #5c2b31; --at-stats-2: #7e3b43;
	--at-stats-3: #a34d57; --at-stats-4: #ff7a85;
}
.at-stats-head { font-size: var(--font-ui-small); color: var(--text-muted); margin-bottom: 6px; }
.at-stats-warn, .at-stats-empty { font-size: var(--font-ui-smaller); color: var(--text-faint); }
.at-stats-body { display: flex; gap: 6px; }
.at-stats-days { display: grid; grid-template-rows: repeat(7, var(--at-stats-cell)); gap: var(--at-stats-gap); font-size: 10px; color: var(--text-faint); }
.at-stats-scroll { overflow-x: auto; }
.at-stats-grid { display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, var(--at-stats-cell)); gap: var(--at-stats-gap); }
.at-stats-cell { width: var(--at-stats-cell); height: var(--at-stats-cell); border-radius: 2px; background: var(--background-modifier-border); }
.at-stats-cell.at-stats-level-1 { background: var(--at-stats-1); }
.at-stats-cell.at-stats-level-2 { background: var(--at-stats-2); }
.at-stats-cell.at-stats-level-3 { background: var(--at-stats-3); }
.at-stats-cell.at-stats-level-4 { background: var(--at-stats-4); }
.at-stats-out { background: transparent; }
.at-stats-clickable { cursor: pointer; }
.at-stats-cell.at-stats-clickable:hover { outline: 1px solid var(--text-muted); }
.at-stats-months { display: grid; grid-auto-flow: column; gap: var(--at-stats-gap); margin-top: 4px; }
.at-stats-month { width: var(--at-stats-cell); font-size: 10px; color: var(--text-faint); white-space: nowrap; overflow: visible; }
```

- [ ] **Step 1: 实现 src/ui/statsBlock.ts 与 styles.css 追加**（无单测——项目约定：obsidian 胶水层走 GUI 验证；纯逻辑已在前两个 Task 全覆盖）

- [ ] **Step 2: 验证编译与 lint**

Run: `npm run build && npm run lint && npm test`
Expected: build 通过、lint 0 error 且 warning 不超过 Task 0 基线、测试全绿

- [ ] **Step 3: Commit**

```bash
git add src/ui/statsBlock.ts styles.css
git commit -m "feat(ui): add apple-stats block renderer and refresh registry"
```

---

### Task 7: main.ts 接线

**Files:**
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: `RecordIndex`（Task 3）、`StatsBlockRegistry`（Task 6）、`obsidianVaultIO`（已 import）、`dayKey`（已 import）
- Produces: 无（终端接线）；后续单子在 `this.recordIndex` 上复用索引

**接线点（全部钉死）：**
1. import `RecordIndex`（src/records/index）与 `StatsBlockRegistry`（src/ui/statsBlock）
2. 新字段：`private recordIndex!: RecordIndex`、`private statsBlocks!: StatsBlockRegistry`、`private heatmapDay = ''`
3. onload 中 `this.store = new RecordStore(…)` 之后：

```ts
this.recordIndex = new RecordIndex(obsidianVaultIO(this.app.vault), () => this.settings)
this.statsBlocks = new StatsBlockRegistry({
	app: this.app,
	index: this.recordIndex,
	getSettings: () => this.settings,
})
this.heatmapDay = dayKey(Date.now())
this.registerMarkdownCodeBlockProcessor('apple-stats', (source, el, ctx) => {
	ctx.addChild(this.statsBlocks.mount(source, el))
})
```

4. vault 事件（editor-menu 注册之后）：私有 helper `isRecordPath(path)` = `path.startsWith(folder.replace(/\/+$/, '') + '/') && path.endsWith('.md')`（folder 取当前 settings.recordFolder）；`registerEvent` 挂 `vault.on('create' | 'modify' | 'delete')` → `isRecordPath(file.path)` 为真则 `this.statsBlocks.markDirty()`；`vault.on('rename', (file, oldPath))` → 新旧路径任一命中即 markDirty
5. 写入成功后弄脏：handleEngineEvent 的 focus-completed/abandoned 与 break-completed 两处 `await this.store.write(…)` 成功之后（try 块内、catch 之前）加 `this.statsBlocks.markDirty()`；finishStartup 的 write 依赖里同样处理
6. saveSettings：`await this.saveData(this.data)` 之后加 `this.recordIndex.invalidateAll()` + `this.statsBlocks.markDirty()`
7. scheduleHeartbeat 的回调内（engine.tick() 之后）：

```ts
const dk = dayKey(Date.now())
if (dk !== this.heatmapDay) {
	this.heatmapDay = dk
	this.statsBlocks.markDirty()
}
```

8. onunload：`this.statsBlocks?.dispose()`

- [ ] **Step 1: 实现上述 8 处接线**

- [ ] **Step 2: 全量验证**

Run: `npm test && npm run build && npm run lint`
Expected: 测试全绿、build 通过、lint 0 error 且 warning 不超过 Task 0 基线

- [ ] **Step 3: Commit**

```bash
git add src/main.ts
git commit -m "feat: wire apple-stats code block into the plugin"
```

---

### Task 8: GUI 验证（dev-vault + CDP）

**Files:**
- 可能微调：`styles.css`（色阶校准）
- 工作树外操作：`/Users/jing/Code/GitHub/obsidian-apple-timer/dev-vault`（symlink 重指）、`data.json` 临时拷贝

**前置：** `/tmp/at-gui/cdp.mjs` 存在（项目既定工具链）；不存在则停下来问用户，不要自造替代

- [ ] **Step 1: 准备工作树为插件目录**

```bash
npm run build
cp /Users/jing/Code/GitHub/obsidian-apple-timer/data.json ./data.json
ln -sfn "$PWD" /Users/jing/Code/GitHub/obsidian-apple-timer/dev-vault/.obsidian/plugins/apple-timer
```

- [ ] **Step 2: 种子历史数据**（脚本放 /tmp，不进仓库；行格式用当前契约 `YYYY-MM-DDTHH:mm:ss+08:00`）

向 dev-vault 的 `Apple/2026-11.md`、`Apple/2026-12.md` 写入约 35 天合成记录：密度 0–6 🍎/天不等；混入 1 条 `status:: abandoned`、1 条 🍏 break 行、1 条 `author:: someone-else` 行（三者都不得计入热力图）；另建 `Apple/2026-12 2.md` 复制其中 3 行（iCloud 冲突副本，验证去重不翻倍）；再单独建一个 daily 布局旧文件 `Apple/2026-11-15.md`（仅含 11-15 当天的记录、且这些记录不在 2026-11.md 里）——模拟用户中途换过轮换规则，供第 6 项回退验证

- [ ] **Step 3: 夹具笔记** `dev-vault/Stats Block Test.md`：5 个块——空块（全默认）、`range: 30d`、`range: 5000d`（截断警示）、`view: orchard`（回退 + 警示）、一行垃圾内容（警示不炸块）

- [ ] **Step 4: 起 Obsidian（带 9222 调试端口）并走 CDP 清单**

1. 阅读视图：5 个块全部渲染，警示文案正确，无炸块
2. 实时预览：同一笔记切到 Live Preview，块渲染一致
3. 摘要对账：`range: 30d` 块的 count/minutes 与种子数据手算一致（abandoned/break/peer 行不计、冲突副本不翻倍）
4. 活体刷新：开 secondsMode 完成一次专注 → 不重开笔记，2 秒内今天格与摘要更新
5. 点击跳转：点今天格 → 打开当前 rotation 的日志文件
6. 混合布局回退：设置里把 rotation 改成 none（其规范文件 `Apple/apple-log.md` 不存在），点 11-15 那格 → 打开记录实际所在的 `Apple/2026-11-15.md`（验证 provenance 回退）；再点 12 月的某格 → 打开 `Apple/2026-12.md`；测完把 rotation 改回
7. 深色/浅色主题各截一张全页图，检查 4 档色阶区分度与对比度，不满意就地调 `--at-stats-1..4` 重新构建截图
8. 全程 console 零 error

- [ ] **Step 5: 清理**

```bash
ln -sfn /Users/jing/Code/GitHub/obsidian-apple-timer /Users/jing/Code/GitHub/obsidian-apple-timer/dev-vault/.obsidian/plugins/apple-timer
rm ./data.json
```

并提醒用户以普通方式重启 Obsidian 关闭调试端口（CLAUDE.md 约定）

- [ ] **Step 6: Commit（仅当色值有调整）**

```bash
git add styles.css
git commit -m "fix(styles): calibrate heatmap palette from GUI screenshots"
```

---

### Task 9: 三语 README

**Files:**
- Modify: `README.md`、`README-CN.md`、`README-JP.md`

- [ ] **Step 1: Features 列表各加一条**

EN: `Native \`apple-stats\` code block — a GitHub-style heatmap of your focus history right inside any note, no Dataview required`；CN/JP 对应译文（中文遵守全角标点约定）

- [ ] **Step 2: 新章节插在 Data format 与 Settings 之间**（三语同位）

`## Stats code block`（CN `## 统计代码块`）内容要点：围栏示例（空块 + 带 view/range 参数块）；参数表（view 仅 heatmap、range 支持 `Nd`/`Nw`/裸天数，默认 90d 上限 730d）；口径（只计自己完成的专注：abandoned、🍏、peer 复制行不计；色阶按当前专注时长折算 1–4 档）；点击格子打开当日日志（混合轮换布局自动回退到记录实际所在文件）；自动刷新（新会话完成、日志文件变化、跨日）；无需任何第三方插件。不引入任何相对链接

- [ ] **Step 3: 品牌自检**

Run: `grep -in pomodoro README.md README-CN.md README-JP.md | grep -iv "Pomodoro Technique"`
Expected: 无输出（manifest description 与 README 首句的既有豁免除外，新增文本零命中）

- [ ] **Step 4: Commit**

```bash
git add README.md README-CN.md README-JP.md
git commit -m "docs: document the apple-stats code block in three READMEs"
```

---

### Task 10: 全量验证 + 合入 main（不 push）

- [ ] **Step 1: 工作树终验**

Run: `npm test && npm run build && npm run lint`
Expected: 全绿、0 error

- [ ] **Step 2: 主仓库同步远程**（在 `/Users/jing/Code/GitHub/obsidian-apple-timer` 执行；若主目录有其他会话的未提交改动阻碍合并，停下来向用户说明，禁止删改）

```bash
git -C /Users/jing/Code/GitHub/obsidian-apple-timer pull origin main
```

- [ ] **Step 3: 合并分支**

```bash
git -C /Users/jing/Code/GitHub/obsidian-apple-timer merge worktree-apple-stats-block
```

冲突当场解决（本单全是新增文件 + 局部接线，预期无冲突）

- [ ] **Step 4: 主仓库验证**（在主仓库目录跑，main.js 同时被 dev-vault 符号链接吃到）

```bash
cd /Users/jing/Code/GitHub/obsidian-apple-timer && npm test && npm run build
```

Expected: 全绿

- [ ] **Step 5: 退出工作树**

ExitWorktree（action: remove）——改动已全部合入 main，无需保留

- [ ] **Step 6: 不 push**（用户规则：永不自动 push；如用户本次对话明确允许则另说）
