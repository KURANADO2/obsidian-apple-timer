# 中断统计二期 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把中断速记从计数变成可复盘统计——apple-stats 新 `view: interruptions`（原因排行/24 小时分布/内外未分类三段/≥20 条才出结论），采集端最近原因 chips，并补执行裸 at 子行防御。

**Architecture:** 纯模型 `src/records/interruptions.ts`（零 obsidian import，vitest TDD）喂 `RecordIndex.getAllRecords()` 的 interruptionNotes；DOM 渲染 `src/ui/interruptionsBlock.ts` 照 calibrationBlock 静态视图先例；chips 经 PanelCtx 可选成员异步拉取；minor 1 在引擎与写入层双层防御。

**Tech Stack:** TypeScript、vitest（主套件 TZ=Asia/Shanghai，dst 套件 TZ=America/New_York）、esbuild、Obsidian API（DOM 胶水）、原生 CDP GUI 验证（/tmp/at-gui/cdp.mjs）。

**Spec:** docs/superpowers/specs/2026-12-17-interruption-stats-design.md

## Global Constraints

- 用户可见字符串禁 pomodoro；内部新标识符避开 pomo/pomodoro（品牌规则，CLAUDE.md）
- 记录行/子行格式对外契约：合法产出逐字节不变；触碰格式须同步 tests/recordFormat.test.ts round-trip+legacy、三语 README、dataview 活体
- 纯逻辑（src/records、src/timer、src/format、src/ui/viewHelpers）零 obsidian import，vitest TDD；obsidian 胶水层 GUI/手动验证
- 测试 obsidian 包由 tests/obsidian-stub.ts 经 vitest alias 顶替
- `.npmrc` legacy-peer-deps=true 不删；vitest.config.ts `env.TZ='Asia/Shanghai'` 不删
- 门禁：`npm test` 全绿（含 tests/dst）＋ `TZ=UTC npm test` 复跑同绿；`npm run lint` 0 errors；`npm run build` 绿
- DOM 样式走 styles.css 的 at- 前缀类，禁内联样式（obsidianmd lint）；动态宽/高走 CSS 变量或离散等级类（果园/热力图先例）
- presence wire 零改动（recordToWire 只带计数）；统计只存本地
- 工作树 add-interruption-stats 开发，收尾合入 main 不 push；只改本功能文件，不动其他会话改动
- README 链接一律绝对 URL；英文 UI 文案（现有视图惯例）

## Review Focus

1. 历史/旧快照裸 at 退化速记（text ''＋type null）进入模型与补记写入：排行不崩、小时桶与 unclassified 计入、写入层过滤产不出裸 at（Task 1 模型测试＋Task 3 格式测试）
2. 跨午夜与 DST 日的中断归属：记录 startMs 在窗外但 note atMs 在窗内须计入、次日 0 点桶、DST 日本地小时桶（Task 1 模型测试＋tests/dst/interruptions.test.ts）
3. ready 但全文字为空（只点分类攒满 20）：headline 不得产「undefined interrupts you most」残句，只说峰值小时＋引导（Task 1 模型测试）
4. chips 异步 resolve 竞态：phase 已离开或节点已脱离 DOM 时不得渲染/提交（Task 5 GUI 验证＋守卫）
5. 引擎守卫与单槽位一次性语义交互：守卫消耗 pending、不误伤「空文字＋分类」合法速记、同点击第二次提交仍 no-op（Task 3 引擎测试）

---

### Task 1: 中断统计纯模型

**Files:**
- Create: `src/records/interruptions.ts`
- Test: `tests/interruptions.test.ts`、`tests/dst/interruptions.test.ts`

**Interfaces:**
- Consumes: `dayKey(ms:number):string`（src/format/time）、`IndexedRecord`（src/records/index）、`StatsBlockParams`（src/records/heatmap）、`InterruptionNote`（src/types）
- Produces:
  - `normalizeReason(text: string): string`
  - `interface ReasonChip { label: string; count: number; lastUsedMs: number }`
  - `buildRecentReasons(records: readonly IndexedRecord[], limit?: number): ReasonChip[]`（limit 默认 5）
  - `interface RankingRow { label: string; count: number }`
  - `const INTERRUPTIONS_THRESHOLD = 20`
  - `interface InterruptionsModel { empty: boolean; ready: boolean; remaining: number; totalNotes: number; summaryText: string; headline: string; ranking: RankingRow[]; other: { count: number } | null; hours: number[]; peakHour: number | null; split: { internal: number; external: number; unclassified: number }; warnings: string[] }`
  - `buildInterruptionsModel(params: StatsBlockParams, records: readonly IndexedRecord[], nowMs: number): InterruptionsModel`

- [ ] **Step 1: 写 normalizeReason＋buildRecentReasons 的失败测试**

`tests/interruptions.test.ts` 起手（fixture 照 tests/heatmap.test.ts）：

```ts
import { describe, expect, test } from 'vitest'
import { normalizeReason, buildRecentReasons, buildInterruptionsModel, INTERRUPTIONS_THRESHOLD } from '../src/records/interruptions'
import type { IndexedRecord } from '../src/records/index'
import type { InterruptionNote } from '../src/types'

const NOW = new Date(2026, 11, 11, 15, 0).getTime()
function at(day: number, hour = 10, minute = 0): number { return new Date(2026, 11, day, hour, minute).getTime() }
function irec(over: Partial<IndexedRecord> = {}): IndexedRecord {
  return { kind: 'focus', title: '', startMs: at(11), endMs: at(11) + 25 * 60_000, durationMinutes: 25,
    status: 'done', interruptions: 0, taskPath: null, taskBlockId: null, author: '', sourcePath: 'Apple/2026-12.md', ...over }
}
function note(text: string, type: 'internal' | 'external' | null, atMs: number): InterruptionNote { return { text, type, atMs } }
const P = (rangeDays = 30) => ({ view: 'interruptions', rangeDays, year: 2026, warnings: [] })

describe('normalizeReason', () => {
  test('trim + lowercase + collapse whitespace (incl full-width space)', () => {
    expect(normalizeReason('  Slack  ')).toBe('slack')
    expect(normalizeReason('刷了会儿\tSlack')).toBe('刷了会儿 slack')
    expect(normalizeReason('Slack　找我')).toBe('slack 找我')
    expect(normalizeReason('   ')).toBe('')
  })
})

describe('buildRecentReasons', () => {
  test('groups case variants, label = most frequent variant (tie → most recent)', () => {
    const recs = [irec({ interruptionNotes: [note('Slack', 'external', at(11, 9)), note('slack', 'internal', at(11, 10)), note('取快递', null, at(11, 11))] })]
    const chips = buildRecentReasons(recs)
    expect(chips[0]).toEqual({ label: 'slack', count: 2, lastUsedMs: at(11, 10) })
    expect(chips[1].label).toBe('取快递')
  })
  test('limit 5; empty-text notes excluded; tie count → most recent first', () => {
    const notes = ['a','b','c','d','e','f'].map((s, i) => note(s, null, at(11, 9 + i)))
    expect(buildRecentReasons([irec({ interruptionNotes: notes })])).toHaveLength(5)
    expect(buildRecentReasons([irec({ interruptionNotes: [note('', 'external', at(11, 9))] })])).toEqual([])
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/interruptions.test.ts`
Expected: FAIL（Cannot find module '../src/records/interruptions'）

- [ ] **Step 3: 实现 normalizeReason＋ReasonChip＋buildRecentReasons**

`src/records/interruptions.ts`：import dayKey/IndexedRecord/StatsBlockParams/InterruptionNote。`normalizeReason = text.trim().toLowerCase().replace(/\s+/g, ' ')`。buildRecentReasons：遍历全部 records 的 interruptionNotes，normalizeReason 后非空才入组；按归一化键聚合 count、lastUsedMs（组内最大 atMs）、变体表（原文→{count,lastUsedMs}）；组排序 count 降序→lastUsedMs 降序；取前 limit；label 取组内 count 最高变体（并列取 lastUsedMs 最新）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/interruptions.test.ts`
Expected: PASS（normalizeReason＋buildRecentReasons）

- [ ] **Step 5: 提交**

```bash
git add src/records/interruptions.ts tests/interruptions.test.ts
git commit -m "feat(records): interruption reason normalization + recent-reasons helper"
```

- [ ] **Step 6: 写 buildInterruptionsModel 的失败测试**

追加到 tests/interruptions.test.ts（关键断言，其余用例同式补齐）：

```ts
describe('buildInterruptionsModel', () => {
  const withNotes = (ns: InterruptionNote[], over: Partial<IndexedRecord> = {}) => [irec({ interruptionNotes: ns, ...over })]
  test('empty range', () => {
    const m = buildInterruptionsModel(P(), [], NOW)
    expect(m).toMatchObject({ empty: true, ready: false, totalNotes: 0, remaining: 20, peakHour: null, other: null })
    expect(m.headline).toBe('No interruption notes in this range')
    expect(m.hours).toEqual(new Array(24).fill(0))
    expect(m.ranking).toEqual([])
  })
  test('threshold 19 vs 20', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => note(`r${i}`, null, at(11, 9)))
    expect(buildInterruptionsModel(P(), withNotes(mk(19)), NOW)).toMatchObject({ ready: false, remaining: 1 })
    expect(buildInterruptionsModel(P(), withNotes(mk(20)), NOW)).toMatchObject({ ready: true, remaining: 0 })
  })
  test('ranking top5 + Other, tie by lastUsed, label most frequent variant', () => {
    const ns = [7,6,5,4,3,2].flatMap((c, i) => Array.from({ length: c }, () => note(`r${i}`, null, at(11, 9 + i))))
    const m = buildInterruptionsModel(P(), withNotes(ns), NOW)
    expect(m.ranking.map(r => r.count)).toEqual([7,6,5,4,3])
    expect(m.other).toEqual({ count: 2 })
  })
  test('hours by local atMs hour; midnight note → next-day hour 0', () => {
    const late = new Date(2026, 11, 11, 23, 50).getTime()
    const m = buildInterruptionsModel(P(), [irec({ startMs: late, interruptionNotes: [note('x', null, at(12, 0, 5))] })], NOW)
    expect(m.hours[0]).toBe(1)
  })
  test('three-way split incl unclassified', () => {
    const ns = [note('a','internal',at(11,9)), note('b','internal',at(11,9)), note('c','external',at(11,9)), note('d','external',at(11,9)), note('e','external',at(11,9)), note('f',null,at(11,9))]
    expect(buildInterruptionsModel(P(), withNotes(ns), NOW).split).toEqual({ internal: 2, external: 3, unclassified: 1 })
  })
  test('ready but no typed reasons → peak-hour headline, no残句', () => {
    const ns = Array.from({ length: 20 }, () => note('', 'external', at(11, 15)))
    const m = buildInterruptionsModel(P(), withNotes(ns), NOW)
    expect(m.ready).toBe(true); expect(m.ranking).toEqual([]); expect(m.other).toBeNull()
    expect(m.headline).toContain('Peak hour 15:00'); expect(m.headline).toContain('no typed reasons yet')
    expect(m.headline).not.toContain('undefined')
  })
  test('peakHour tie → earliest', () => {
    const ns = [note('a',null,at(11,9)), note('b',null,at(11,9)), note('c',null,at(11,15)), note('d',null,at(11,15))]
    expect(buildInterruptionsModel(P(), withNotes(ns), NOW).peakHour).toBe(9)
  })
  test('range window by dayKey(atMs): startKey day in, outside out, record-out/note-in counted', () => {
    const m = buildInterruptionsModel(P(7), [
      irec({ startMs: at(4), interruptionNotes: [note('in', null, at(6, 10))] }),   // 记录窗外、note 窗内 → 计入
      irec({ interruptionNotes: [note('edge', null, at(5, 10))] }),                  // startKey 当天 → 计入
      irec({ interruptionNotes: [note('out', null, at(4, 10))] }),                   // 窗外 → 排除
    ], NOW)
    expect(m.totalNotes).toBe(2)
  })
  test('abandoned notes counted; legacy bare-at degenerate note → hours+unclassified, no ranking', () => {
    const m = buildInterruptionsModel(P(), [
      irec({ status: 'abandoned', interruptionNotes: [note('x', null, at(11, 10))] }),
      irec({ interruptionNotes: [note('', null, at(11, 10))] }),
    ], NOW)
    expect(m.totalNotes).toBe(2); expect(m.hours[10]).toBe(2); expect(m.split.unclassified).toBe(1); expect(m.ranking.map(r=>r.label)).toEqual(['x'])
  })
  test('summaryText singular/plural', () => {
    expect(buildInterruptionsModel(P(), withNotes([note('x',null,at(11,9))]), NOW).summaryText).toBe('Last 30 days · 1 note')
  })
})
```

另补用例（同式）：并列次数按 lastUsedMs 降序、组名取最常用变体（'Slack'×2 vs 'slack'×1 → 'Slack'）、ready 有文字时 headline 含榜首与峰值小时。

- [ ] **Step 7: 跑测试确认失败**

Run: `npx vitest run tests/interruptions.test.ts`
Expected: FAIL（buildInterruptionsModel is not a function）

- [ ] **Step 8: 实现 buildInterruptionsModel＋InterruptionsModel＋INTERRUPTIONS_THRESHOLD**

窗口：`start = new Date(y, m, d - (params.rangeDays - 1))`，startKey=dayKey(start)、todayKey=dayKey(nowMs)（Date 分量运算防 DST，照 buildHeatmapModel）。收集：遍历 records 的 interruptionNotes，`dayKey(atMs)` 在 [startKey, todayKey] 才计入（不做 author/status/kind 过滤——速记结构上只在本地 focus 行，abandoned 照算）。totalNotes/empty/ready(≥20)/remaining。hours[24] 按 `new Date(atMs).getHours()`；peakHour=最大桶索引（并列取最早），empty 时 null。split 按 type（null→unclassified）。ranking：normalizeReason 非空才成组，count 降序→lastUsedMs 降序，前 5 行，其余 sum→other（rest>0 才非 null），label 取最常用变体。summaryText=`Last ${rangeDays} ${day/days} · ${totalNotes} ${note/notes}`。headline 四分支（exact copy）：
- empty → `No interruption notes in this range`
- !ready → `Ranking needs 20 notes in this range — ${remaining} to go`
- ready 且 ranking 非空 → `${top.label} interrupts you most (${top.count}×) · peak hour ${HH}:00 (${hours[peakHour]}×)`（HH=String(peakHour).padStart(2,'0')）
- ready 且 ranking 空 → `Peak hour ${HH}:00 (${hours[peakHour]}×) · no typed reasons yet — jot a few to unlock the ranking`
warnings=[...params.warnings]。

- [ ] **Step 9: 跑测试确认通过**

Run: `npx vitest run tests/interruptions.test.ts`
Expected: PASS（全部）

- [ ] **Step 10: 提交**

```bash
git add src/records/interruptions.ts tests/interruptions.test.ts
git commit -m "feat(records): interruption stats model (ranking/hours/split/threshold)"
```

- [ ] **Step 11: 写 DST 归属测试**

`tests/dst/interruptions.test.ts`（仅在 dst 套件 TZ=America/New_York 下跑）：

```ts
import { describe, expect, test } from 'vitest'
import { buildInterruptionsModel } from '../../src/records/interruptions'
import type { IndexedRecord } from '../../src/records/index'
// fall-back night: note at Nov 1 02:30 EST buckets to local hour 2, dayKey Nov 1
test('DST fall-back day note buckets by local wall hour', () => {
  const startMs = new Date(2026, 9, 31, 23, 50).getTime()
  const atMs = new Date(2026, 10, 1, 2, 30).getTime()
  const rec: IndexedRecord = { kind:'focus', title:'', startMs, endMs: startMs+160*60_000, durationMinutes:25, status:'done', interruptions:1, taskPath:null, taskBlockId:null, author:'', sourcePath:'Apple/x.md', interruptionNotes:[{ text:'x', type:null, atMs }] }
  const NOW = new Date(2026, 10, 1, 12, 0).getTime()
  const m = buildInterruptionsModel({ view:'interruptions', rangeDays:30, year:2026, warnings:[] }, [rec], NOW)
  expect(m.totalNotes).toBe(1); expect(m.hours[2]).toBe(1)
})
```

- [ ] **Step 12: 跑 dst 测试确认通过**

Run: `TZ=America/New_York npx vitest run --config vitest.dst.config.ts tests/dst/interruptions.test.ts`
Expected: PASS

- [ ] **Step 13: 提交**

```bash
git add tests/dst/interruptions.test.ts
git commit -m "test(dst): interruption hour bucket on DST fall-back day"
```

---

### Task 2: parseStatsBlockParams 支持 interruptions

**Files:**
- Modify: `src/records/heatmap.ts`（parseStatsBlockParams，约 33-100 行）
- Test: `tests/heatmap.test.ts`（parseStatsBlockParams describe 内追加）

**Interfaces:**
- Consumes: 现有 `parseStatsBlockParams(source:string):StatsBlockParams`
- Produces: view 白名单含 'interruptions'；interruptions 未写 range → rangeDays=30；interruptions＋year → 警告 `year ignored for interruptions`；其余视图行为不变

- [ ] **Step 1: 写失败测试**

追加到 tests/heatmap.test.ts 的 parseStatsBlockParams describe：

```ts
test('interruptions view accepted without warnings', () => {
  expect(parseStatsBlockParams('view: interruptions')).toEqual({ view:'interruptions', rangeDays:30, year:CURRENT_YEAR, warnings:[] })
})
test('interruptions explicit range overrides the 30 default', () => {
  expect(parseStatsBlockParams('view: interruptions\nrange: 7d').rangeDays).toBe(7)
})
test('interruptions ignores year with a warning', () => {
  const p = parseStatsBlockParams('view: interruptions\nyear: 2025')
  expect(p.warnings).toContain('year ignored for interruptions')
})
test('heatmap default range stays 90', () => {
  expect(parseStatsBlockParams('view: heatmap').rangeDays).toBe(90)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/heatmap.test.ts -t interruptions`
Expected: FAIL（view 回落 heatmap、rangeDays 90）

- [ ] **Step 3: 实现白名单＋视图感知默认＋year 警告**

heatmap.ts parseStatsBlockParams：view 判定条件加 `|| value === 'interruptions'`；收尾处（现有 week/calibration 警告之后）加 `if (view === 'interruptions') { if (!rangePresent) rangeDays = 30; if (yearPresent) warnings.push('year ignored for interruptions') }`。invalid range 仍按现有逻辑回落 90＋警告（rangePresent=true，不触发 30 默认）。

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/heatmap.test.ts`
Expected: PASS（含既有用例全绿）

- [ ] **Step 5: 提交**

```bash
git add src/records/heatmap.ts tests/heatmap.test.ts
git commit -m "feat(records): apple-stats interruptions view params (default 30d)"
```

---

### Task 3: minor 1 裸 at 子行双层防御

**Files:**
- Modify: `src/timer/engine.ts`（noteInterruption，约 148-153 行）、`src/records/format.ts`（formatInterruptionChildLines，约 139-148 行）
- Test: `tests/engine.test.ts`（interruption quick-note describe）、`tests/recordFormat.test.ts`（formatInterruptionChildLines describe）

**Interfaces:**
- Consumes: 现有 `noteInterruption(text:string, type:'internal'|'external'|null):void`、`formatInterruptionChildLines(r:SessionRecord):string[]`、`sanitizeTitle`
- Produces: 行为收紧——引擎 `text.trim()==='' && type===null` 的提交消耗 pendingNoteAtMs 但不入清单、不发事件；写入层过滤同条件条目。合法速记产出不变

- [ ] **Step 1: 写引擎守卫失败测试**

追加到 tests/engine.test.ts 的 interruption quick-note describe：

```ts
test('degenerate submit (empty text + null type) consumes pending, adds no note, emits nothing', () => {
  const { engine, events } = engineWith()
  engine.startFocus({}); engine.registerInterruption()
  engine.noteInterruption('', null)
  engine.noteInterruption('   ', null)
  expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
  expect(engine.getSnapshot().interruptions).toBe(1)
  expect(types(events)).toEqual(['focus-started', 'interruption'])  // 无 interruption-noted
  engine.noteInterruption('late', 'external')                        // pending 已消耗 → no-op
  expect(engine.getSnapshot().interruptionNotes).toBeUndefined()
})
test('empty text WITH type is kept; sanitize-nonempty text with null type is kept', () => {
  const { engine } = engineWith()
  engine.startFocus({}); engine.registerInterruption(); engine.noteInterruption('', 'external')
  engine.registerInterruption(); engine.noteInterruption(':::', null)
  expect(engine.getSnapshot().interruptionNotes!.map(n => [n.text, n.type])).toEqual([['', 'external'], [': :', null]])
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/engine.test.ts -t degenerate`
Expected: FAIL（''＋null 当前会入清单）

- [ ] **Step 3: 实现引擎守卫**

engine.ts noteInterruption：在 `if (this.phase !== 'focus' || this.pendingNoteAtMs === null) return` 之后、push 之前加 `const trimmed = text.trim(); if (trimmed === '' && type === null) { this.pendingNoteAtMs = null; return }`；push 用 trimmed。不引入 sanitizeTitle（已核实其不清空非空白）。

- [ ] **Step 4: 跑测试确认通过（含既有 quick-note 用例）**

Run: `npx vitest run tests/engine.test.ts`
Expected: PASS（既有 'text is trimmed…' 用例不调 ('',null)，不受影响）

- [ ] **Step 5: 写写入层过滤失败测试**

追加到 tests/recordFormat.test.ts 的 formatInterruptionChildLines describe：

```ts
test('degenerate note (empty text + null type) produces no child line', () => {
  const at = new Date(2026, 11, 1, 10, 5).getTime()
  expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text:'', type:null, atMs:at }] }))).toEqual([])
  expect(formatInterruptionChildLines(rec({ interruptionNotes: [{ text:'', type:null, atMs:at }, { text:'x', type:'external', atMs:at }] })))
    .toEqual(['\t- (distraction:: x) (type:: external) (at:: 10:05)'])
})
test('round-trip: degenerate note yields no children, parse gives no notes', () => {
  const r = rec({ interruptions: 1, interruptionNotes: [{ text:'', type:null, atMs:new Date(2026,11,1,10,5).getTime() }] })
  const content = `${formatRecordLine(r)}\n${formatInterruptionChildLines(r).join('\n')}\n`
  expect(parseRecordLines(content)[0].interruptionNotes).toBeUndefined()
})
```

- [ ] **Step 6: 跑测试确认失败**

Run: `npx vitest run tests/recordFormat.test.ts -t degenerate`
Expected: FAIL（当前产裸 `\t- (at:: 10:05)`）

- [ ] **Step 7: 实现写入层过滤**

format.ts formatInterruptionChildLines：`(r.interruptionNotes ?? []).filter((n) => !(sanitizeTitle(n.text) === '' && n.type === null)).map(...)`（map 体不变）。

- [ ] **Step 8: 跑测试确认通过（含既有 round-trip/legacy）**

Run: `npx vitest run tests/recordFormat.test.ts`
Expected: PASS

- [ ] **Step 9: 提交**

```bash
git add src/timer/engine.ts src/records/format.ts tests/engine.test.ts tests/recordFormat.test.ts
git commit -m "fix(interruption): defend against bare at-only child lines (engine + write layer)"
```

---

### Task 4: 中断统计视图 DOM＋分发＋样式

**Files:**
- Create: `src/ui/interruptionsBlock.ts`
- Modify: `src/ui/statsBlock.ts`（render 分支＋import）、`styles.css`（at-int-* 节）

**Interfaces:**
- Consumes: `buildInterruptionsModel`/`InterruptionsModel`（Task 1）、`parseStatsBlockParams`（Task 2）
- Produces: `renderInterruptionsDom(el: HTMLElement, model: InterruptionsModel, warnings: string[]): void`

- [ ] **Step 1: 实现 renderInterruptionsDom**

`src/ui/interruptionsBlock.ts` 照 calibrationBlock.ts：`el.empty()`；root `at-stats at-int`；warnings→at-stats-warn；summary→at-stats-head（model.summaryText）；headline→at-int-headline。empty 时另渲染采集引导行 at-int-empty（`Click Interrupted +1 during a focus and jot what pulled you away`），不渲染排行/小时/分类。非 empty：渲染小时分布（24 细条 at-int-hour，高度走 CSS 变量 `--at-int-h`，稀疏标签 0/6/12/18）＋三段分类条 at-int-split（internal/external/unclassified 计数＋分段，宽度走 CSS 变量）；ready 时渲染排行行 at-int-rank（label＋count＋条形，宽度走 CSS 变量）＋Other 行；ready 但 ranking 空时排行区渲染一行引导 at-int-empty（`No typed reasons yet — jot a few to unlock the ranking`）而非空表。!ready 时不渲染排行区（headline 已含提示）。全部 class 驱动，禁内联样式；动态值经 `el.style.setProperty('--at-int-…', …)`（CSS 变量，果园先例）。

- [ ] **Step 2: 接线 statsBlock.render 分发**

statsBlock.ts：import buildInterruptionsModel＋renderInterruptionsDom；在 calibration 分支之后、heatmap 回落之前加 `if (params.view === 'interruptions') { const model = buildInterruptionsModel(params, records, Date.now()); renderInterruptionsDom(block.el, model, params.warnings); return }`。registry 不加动画缓存。

- [ ] **Step 3: 加 styles.css at-int-* 节**

styles.css 追加 at-int-headline/at-int-empty/at-int-rank/at-int-hours/at-int-hour/at-int-split 等类（参照 at-cal-/at-stats- 语汇，颜色用 var(--text-*)/var(--background-modifier-*)，条形用 var(--at-int-bar) 等）；动态宽/高由 CSS 变量驱动。

- [ ] **Step 4: 构建确认通过**

Run: `npm run build`
Expected: 绿（tsc 无错＋esbuild 产出）

- [ ] **Step 5: GUI/CDP 活体验证**

用 /tmp/at-gui/cdp.mjs（`list | eval '<js>' --target <substr> | shot <png>`）：在测试 vault 造真实中断数据（含大小写变体、跨午夜、abandoned、未分类、只分类无文字、≥20 与 <20 两组），挂载 `view: interruptions` 块，核对排行/小时分布/三段数字与账本逐条一致；阈值不足不显示排行与结论；ready 但全文字空显示峰值小时引导无残句；截图存档。

- [ ] **Step 6: 提交**

```bash
git add src/ui/interruptionsBlock.ts src/ui/statsBlock.ts styles.css
git commit -m "feat(ui): apple-stats interruptions view (ranking/hours/split)"
```

---

### Task 5: 采集端最近原因 chips

**Files:**
- Modify: `src/ui/panel/types.ts`（PanelCtx）、`src/ui/timerView.ts`（TimerViewCtx＋makePanelCtx）、`src/main.ts`（registerView ctx 接线）、`src/ui/panel/structure.ts`（createNoteComponent）、`styles.css`（at-note-chips）

**Interfaces:**
- Consumes: `buildRecentReasons`/`ReasonChip`（Task 1）
- Produces: PanelCtx 与 TimerViewCtx 各加可选 `getRecentReasons?: () => Promise<ReasonChip[]>`；NoteComponent chips 行

- [ ] **Step 1: 加 ctx 可选成员＋main 接线**

panel/types.ts PanelCtx 加 `getRecentReasons?(): Promise<ReasonChip[]>`（import type ReasonChip from '../../records/interruptions'）。timerView.ts TimerViewCtx 加同成员；makePanelCtx 传 `getRecentReasons: this.ctx.getRecentReasons`。main.ts registerView 的 ctx 加 `getRecentReasons: async () => buildRecentReasons(await this.recordIndex.getAllRecords(), 5)`（import buildRecentReasons）。

- [ ] **Step 2: NoteComponent chips 行**

structure.ts createNoteComponent：mount 时在输入行与 actions 行之间建 chips 行 `at-note-chips`（常驻骨架，随 at-note-open 显隐）。onStructure 检测 armed 沿（noteArmed && phase focus，且本次尚未拉取）→ 调 ctx.getRecentReasons?.()，resolve 时若仍 armed 且 rowEl.isConnected 才填充 chips（每 chip 一个 button.at-note-chip，textContent=label）；disarm/phase 离开清空 chips 并重置拉取标记。chip click＝`inputEl.value = label; inputEl.focus()`（不自动提交）。无 chips 时行隐藏。竞态守卫：resolve 回调先查 `ctx.interaction.noteArmed && rowEl?.isConnected`，否则丢弃（Review Focus 4）。

- [ ] **Step 3: 加 styles.css at-note-chips 节**

chips 行 flex-wrap gap，chip 圆角小按钮（参照 at-note-btn 语汇），空行 display:none。

- [ ] **Step 4: 构建确认通过**

Run: `npm run build`
Expected: 绿

- [ ] **Step 5: GUI/CDP 活体验证**

造历史中断数据后点 Interrupted +1：chips 行显示全历史 top 5；点 chip 填入输入框→点 External/回车提交→账本子行 distraction 为 chip label；无历史时不显示 chips 行；速记框展开后切到 break/abandon（phase 离开）→ chips 与未提交文字丢弃、不渲染到错误时段；空输入回车/Esc 跳过照旧。截图存档。

- [ ] **Step 6: 提交**

```bash
git add src/ui/panel/types.ts src/ui/timerView.ts src/main.ts src/ui/panel/structure.ts styles.css
git commit -m "feat(panel): recent-reason chips in the interruption quick-note row"
```

---

### Task 6: 文档同步＋全量门禁＋收尾

**Files:**
- Modify: `docs/superpowers/specs/2026-12-15-interruption-quick-note-design.md`（追加已知限制节）、`README.md`/`README-CN.md`/`README-JP.md`（apple-stats＋速记节）、`~/.claude/followups/obsidian-apple-timer.md`（销单）

- [ ] **Step 1: 一期 spec 追加已知限制节（minor 2）**

在 2026-12-15-interruption-quick-note-design.md 末尾追加「## 9. 已知限制（二期补记 2026-12-17）」：双面板竞态——A 点击 Interrupted（pending=tA）→ B 点击（pending=tB 覆盖）→ A 提交挂 tB 时刻、B 提交 no-op 文字静默丢；单槽位一次性语义是 spec 拍板设计，一次中断最多一条速记的守卫不变；per-click id 队列留待将来有真实诉求再评估。

- [ ] **Step 2: 三语 README 同步**

README.md/README-CN.md/README-JP.md 的 apple-stats 节补 `view: interruptions`（参数、默认 30 天、≥20 条阈值行为、排行/小时/三段说明，可附草图）；速记/面板节补最近原因 chips 说明。Data format 节不改（契约未变）。所有链接绝对 URL。中文叙述全角标点。

- [ ] **Step 3: 提交文档**

```bash
git add docs/superpowers/specs/2026-12-15-interruption-quick-note-design.md README.md README-CN.md README-JP.md
git commit -m "docs: interruption stats view + chips; phase-1 known limitation (dual-panel race)"
```

- [ ] **Step 4: 全量门禁**

Run: `npm test && TZ=UTC npm test && npm run lint && npm run build`
Expected: 全绿（TZ=UTC 复跑实为同 TZ，已知限制不在本单修）；lint 0 errors

- [ ] **Step 5: 请用户普通重启 Obsidian 关 9222 端口**

GUI 验证完毕，提示用户以普通方式重启 Obsidian 关闭远程调试端口。

- [ ] **Step 6: 合入 main（用户级约定，不 push）**

主仓工作目录 `git pull origin main` → `git merge worktree-add-interruption-stats` → 冲突 AI 当场解决 → 复跑 `npm test && npm run build` 全绿 → ExitWorktree（remove）。永远不 push。

- [ ] **Step 7: 登记簿销单**

`~/.claude/followups/obsidian-apple-timer.md` 把 `[handed-off(add-interruption-stats)] 2026-12-17 路线图最后一项：2.1 二期…` 改为 `[done]`，注记写明：minor 1 已修（引擎＋写入双层防御）、minor 2 已补记一期 spec §9 已知限制。