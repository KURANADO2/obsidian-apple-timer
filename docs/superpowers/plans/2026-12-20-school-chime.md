# 校园钟声与分阶段铃声 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增两个威斯敏斯特校园钟声内置音（下课/上课，两句版约 8 秒），并让 focus 结束与休息结束可分别选择铃声

**Architecture:** 配方数据抽为纯模块 `src/sound/recipes.ts`（零 obsidian import，vitest TDD），`sound.ts` 保持播放胶水层；设置层新增 `breakSound` 字段（哨兵值 `'same'` 跟随 focus），播放与预览按 `SoundPhase` 路由

**Tech Stack:** TypeScript、WebAudio（OscillatorNode 预调度）、vitest（obsidian 由 tests/obsidian-stub.ts 经 alias 顶替）

**Spec:** `docs/superpowers/specs/2026-12-20-school-chime-design.md`

## Global Constraints

- 一切用户可见字符串禁止 pomodoro；新内部标识符避开 pomo/pomodoro 命名
- 纯逻辑模块零 obsidian import；obsidian 胶水层走手动/GUI 验证
- 不新增依赖、不内置任何音频文件；现有 5 个内置音听感不变
- 三语 README（README.md / README-CN.md / README-JP.md）同步，链接一律绝对 URL
- 不改动命令 ID；`.npmrc` 的 legacy-peer-deps 与 vitest 的 TZ 钉子不动
- 合入 main 前本地 `npm test && npm run build` 全绿；永不 push

## Review Focus

1. 老用户数据缺 `breakSound` 字段 → 必须回落 focus 音，不得静音或抛错（Task 2 测试钉住）
2. break 音选中的 vault 音频文件被删 → 路由到 playFile 的既有 graceful warn，不得抛错（Task 2 测试钉住）
3. break-skipped（跳过休息）必须用 break 音而非 focus 音（main.ts 事件层无单测，Task 4 手动 GUI 清单钉住）
4. `enableSound` 总开关仍闸住两个阶段；preview 对两个阶段都绕过总开关（Task 2 测试钉住）
5. breakSound 悬空选择（文件已删）在下拉中保持可见，不被静默重置（Task 3 测试钉住）

---

### Task 1: 纯配方模块 recipes.ts（迁移现有 5 音 + 新增 2 校园钟声）

**Files:**
- Create: `src/sound/recipes.ts`
- Modify: `src/sound/sound.ts:1-72`（删除迁出的定义，改为 import + re-export）
- Test: `tests/soundRecipes.test.ts`（新建）

**Interfaces:**
- Consumes: `maxToneEnd` from `src/sound/schedule.ts`（已有，签名 `(specs: readonly {start,attack,decay}[]) => number`）
- Produces（Task 2/3 依赖）:
  - `export type BuiltinSoundId = 'chime' | 'bell' | 'marimba' | 'digital' | 'soft' | 'schoolEnd' | 'schoolStart'`
  - `export interface ToneSpec { type: OscillatorType; freq: number; start: number; attack: number; decay: number; peak: number; lowpassHz?: number }`（原样迁自 sound.ts）
  - `export const BUILTIN_SOUNDS: { id: BuiltinSoundId; label: string }[]`（7 项，新增 `{ id: 'schoolEnd', label: 'School chime (class end)' }`、`{ id: 'schoolStart', label: 'School chime (class start)' }`，排在现有 5 项之后）
  - `export function isBuiltinSoundId(id: string): id is BuiltinSoundId`
  - `export const RECIPES: Record<BuiltinSoundId, ToneSpec[]>`
  - `export const SCHOOL_END_NOTES: number[]`、`export const SCHOOL_START_NOTES: number[]`、`export function bellNote(freq: number, start: number): ToneSpec[]`

- [ ] **Step 1: 写失败测试** `tests/soundRecipes.test.ts`

```ts
import { describe, expect, test } from 'vitest'
import { BUILTIN_SOUNDS, RECIPES, SCHOOL_END_NOTES, SCHOOL_START_NOTES, bellNote, isBuiltinSoundId } from '../src/sound/recipes'
import { maxToneEnd } from '../src/sound/schedule'

describe('builtin registry', () => {
	test('7 unique entries; school chimes appended after the original five', () => {
		expect(BUILTIN_SOUNDS.map((b) => b.id)).toEqual(['chime', 'bell', 'marimba', 'digital', 'soft', 'schoolEnd', 'schoolStart'])
		expect(BUILTIN_SOUNDS[5].label).toBe('School chime (class end)')
		expect(BUILTIN_SOUNDS[6].label).toBe('School chime (class start)')
	})
	test('isBuiltinSoundId accepts new ids, rejects unknown', () => {
		expect(isBuiltinSoundId('schoolEnd')).toBe(true)
		expect(isBuiltinSoundId('schoolStart')).toBe(true)
		expect(isBuiltinSoundId('same')).toBe(false)
	})
})

describe('Westminster note sequences (E major: B3 E4 F#4 G#4)', () => {
	test('schoolEnd = quarter 4 → quarter 1 (classic descending school pair)', () => {
		expect(SCHOOL_END_NOTES).toEqual([415.30, 329.63, 369.99, 246.94, 415.30, 369.99, 329.63, 246.94])
	})
	test('schoolStart = quarter 2 → quarter 3 (ascending variant)', () => {
		expect(SCHOOL_START_NOTES).toEqual([329.63, 415.30, 369.99, 246.94, 329.63, 369.99, 415.30, 329.63])
	})
})

describe('bellNote timbre (tubular-bell approximation)', () => {
	test('4 sine partials with pinned ratios, envelopes and peaks', () => {
		const parts = bellNote(415.30, 0.8)
		expect(parts).toHaveLength(4)
		expect(parts[0]).toMatchObject({ type: 'sine', freq: 415.30, start: 0.8, attack: 0.005, decay: 2.4, peak: 0.5 })
		expect(parts[1]).toMatchObject({ type: 'sine', start: 0.8, attack: 0.005, decay: 1.2, peak: 0.15 })
		expect(parts[1].freq).toBeCloseTo(830.60, 2)
		expect(parts[2]).toMatchObject({ type: 'sine', start: 0.8, attack: 0.005, decay: 0.6, peak: 0.08 })
		expect(parts[2].freq).toBeCloseTo(1245.90, 2)
		expect(parts[3]).toMatchObject({ type: 'sine', start: 0.8, attack: 0.002, decay: 0.15, peak: 0.05 })
		expect(parts[3].freq).toBeCloseTo(2242.62, 2)
	})
})

describe('recipe durations', () => {
	test('school chimes: 8 notes × 4 partials, notes spaced 0.8s', () => {
		for (const id of ['schoolEnd', 'schoolStart'] as const) {
			expect(RECIPES[id]).toHaveLength(32)
			const starts = RECIPES[id].filter((_, i) => i % 4 === 0).map((s) => s.start)
			expect(starts).toEqual([0, 0.8, 1.6, 2.4, 3.2, 4.0, 4.8, 5.6])
		}
	})
	test('school chimes last 8–10s; every recipe ≤12s; original five stay ≤2s', () => {
		for (const id of ['schoolEnd', 'schoolStart'] as const) {
			const d = maxToneEnd(RECIPES[id])
			expect(d).toBeGreaterThanOrEqual(8)
			expect(d).toBeLessThanOrEqual(10)
		}
		for (const specs of Object.values(RECIPES)) expect(maxToneEnd(specs)).toBeLessThanOrEqual(12)
		for (const id of ['chime', 'bell', 'marimba', 'digital', 'soft'] as const) {
			expect(maxToneEnd(RECIPES[id])).toBeLessThanOrEqual(2)
		}
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/soundRecipes.test.ts`
Expected: FAIL —— 模块 `../src/sound/recipes` 不存在

- [ ] **Step 3: 实现 recipes.ts 并改写 sound.ts**

`src/sound/recipes.ts`：零 obsidian import。迁入 sound.ts 现有的 `ToneSpec`、`RECIPES` 前 5 条（数值一字不改）、`BuiltinSoundId`（扩为 7 值）、`BUILTIN_SOUNDS`（追加 2 项）、`isBuiltinSoundId`。新增：

```ts
// Westminster quarters in E — the public-domain school chime (design 2026-12-20)
const B3 = 246.94, E4 = 329.63, Fs4 = 369.99, Gs4 = 415.30
export const SCHOOL_END_NOTES = [Gs4, E4, Fs4, B3, Gs4, Fs4, E4, B3]   // quarter 4 → 1
export const SCHOOL_START_NOTES = [E4, Gs4, Fs4, B3, E4, Fs4, Gs4, E4] // quarter 2 → 3
const NOTE_GAP_SEC = 0.8

/** one tubular-bell strike: fundamental + octave + twelfth + fast strike transient */
export function bellNote(freq: number, start: number): ToneSpec[] { /* 4 条 sine，参数按 Step 1 测试钉住值 */ }
```

RECIPES 新增两条：`schoolEnd: SCHOOL_END_NOTES.flatMap((f, i) => bellNote(f, i * NOTE_GAP_SEC))`，schoolStart 同理。文件头注释替换原「0.5–2s」规格句：「Short sounds stay within 0.5–2s; school chimes run ~8s (two Westminster phrases), hard cap 12s (design 2026-12-20)」。

`src/sound/sound.ts`：删除迁出定义，改为 `import { BUILTIN_SOUNDS, RECIPES, isBuiltinSoundId, type BuiltinSoundId, type ToneSpec } from './recipes'`，并 `export { BUILTIN_SOUNDS, isBuiltinSoundId, type BuiltinSoundId } from './recipes'`（settings.ts 从 sound.ts 导入 BUILTIN_SOUNDS，re-export 保持其不变）。`AUDIO_EXTENSIONS`、`listAudioFiles`、`SoundPlayer`、通知函数留在 sound.ts。

- [ ] **Step 4: 跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/soundRecipes.test.ts && npm test`
Expected: 新测试 PASS，全量绿（soundPlayer/soundSchedule 既有测试不受迁移影响）

- [ ] **Step 5: Commit**

```bash
git add src/sound/recipes.ts src/sound/sound.ts tests/soundRecipes.test.ts
git commit -m "feat(sound): Westminster school chime recipes in pure recipes module"
```

---

### Task 2: breakSound 设置字段 + 按阶段路由播放/预览

**Files:**
- Modify: `src/settings.ts:51-60`（Settings 接口）、`src/settings.ts:106-112`（DEFAULT_SETTINGS）、`src/settings.ts:161`（SettingsHost.previewSound）
- Modify: `src/sound/sound.ts`（SoundPlayer.playSettingSound / preview / playSelected + resolveBreakSound）
- Modify: `src/main.ts:620-621`（previewSound）、`src/main.ts:1033,1053,1062`（三个播放调用点）
- Test: `tests/soundResolve.test.ts`（新建）、`tests/settings.test.ts`（追加断言）

**Interfaces:**
- Consumes: Task 1 的 `isBuiltinSoundId` / `BuiltinSoundId`；既有 `Settings`、`DEFAULT_SETTINGS`
- Produces（Task 3 依赖）:
  - `Settings.breakSound: string`，默认 `'same'`
  - `export type SoundPhase = 'focus' | 'break'`（sound.ts）
  - `export function resolveBreakSound(s: Settings): string`（sound.ts）——`(s.breakSound && s.breakSound !== 'same') ? s.breakSound : s.sound`
  - `SoundPlayer.playSettingSound(s: Settings, phase?: SoundPhase): Promise<void>`（缺省 'focus'）
  - `SoundPlayer.preview(s: Settings, phase?: SoundPhase): Promise<void>`（缺省 'focus'，仍绕过 enableSound）
  - `SettingsHost.previewSound?(phase?: SoundPhase): Promise<void>`；main.ts 实现 `async previewSound(phase: SoundPhase = 'focus')`

- [ ] **Step 1: 写失败测试** `tests/soundResolve.test.ts`

```ts
import { describe, expect, test, vi } from 'vitest'
import type { App } from 'obsidian'
import { SoundPlayer, resolveBreakSound } from '../src/sound/sound'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'

const s = (over: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...over })

describe('resolveBreakSound', () => {
	test("'same' follows the focus sound", () => {
		expect(resolveBreakSound(s({ sound: 'bell', breakSound: 'same' }))).toBe('bell')
	})
	test('missing or empty field falls back to focus sound (legacy data)', () => {
		expect(resolveBreakSound(s({ sound: 'bell', breakSound: undefined as unknown as string }))).toBe('bell')
		expect(resolveBreakSound(s({ sound: 'bell', breakSound: '' }))).toBe('bell')
	})
	test('builtin id and vault path pass through', () => {
		expect(resolveBreakSound(s({ breakSound: 'schoolEnd' }))).toBe('schoolEnd')
		expect(resolveBreakSound(s({ breakSound: 'Apple/ring.mp3' }))).toBe('Apple/ring.mp3')
	})
})

describe('phase routing', () => {
	test('break phase plays resolveBreakSound; focus phase plays s.sound', async () => {
		const player = new SoundPlayer({} as App)
		const spy = vi.spyOn(player, 'playBuiltin').mockResolvedValue()
		const settings = s({ sound: 'bell', breakSound: 'schoolEnd' })
		await player.playSettingSound(settings, 'break')
		expect(spy).toHaveBeenLastCalledWith('schoolEnd', 70, 1, 0.5)
		await player.playSettingSound(settings, 'focus')
		expect(spy).toHaveBeenLastCalledWith('bell', 70, 1, 0.5)
		await player.playSettingSound(settings) // default phase = focus
		expect(spy).toHaveBeenLastCalledWith('bell', 70, 1, 0.5)
	})
	test('vault file as break sound routes to playFile (deleted file stays graceful)', async () => {
		const player = new SoundPlayer({} as App)
		const spy = vi.spyOn(player, 'playFile').mockResolvedValue()
		await player.playSettingSound(s({ breakSound: 'gone.mp3' }), 'break')
		expect(spy).toHaveBeenCalledWith('gone.mp3', 70, 1, 0.5)
	})
	test('enableSound gates both phases; preview bypasses it for both', async () => {
		const player = new SoundPlayer({} as App)
		const spy = vi.spyOn(player, 'playBuiltin').mockResolvedValue()
		const off = s({ enableSound: false, breakSound: 'schoolEnd' })
		await player.playSettingSound(off, 'focus')
		await player.playSettingSound(off, 'break')
		expect(spy).not.toHaveBeenCalled()
		await player.preview(off, 'break')
		expect(spy).toHaveBeenLastCalledWith('schoolEnd', 70, 1, 0.5)
		await player.preview(off)
		expect(spy).toHaveBeenLastCalledWith('chime', 70, 1, 0.5)
	})
})
```

`tests/settings.test.ts` 追加：DEFAULT_SETTINGS 的 toMatchObject 里加 `breakSound: 'same'`；resetToDefaults describe 里加一条「customized breakSound 'schoolEnd' 重置回 'same'」（仿现有 panelCycleStyle 重置测试写法）。

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/soundResolve.test.ts tests/settings.test.ts`
Expected: FAIL —— resolveBreakSound 未导出 / breakSound 字段不存在

- [ ] **Step 3: 实现**

1. settings.ts：Sound 段加 `/** break-end sound; 'same' follows the focus sound (design 2026-12-20) */ breakSound: string`；DEFAULT_SETTINGS 加 `breakSound: 'same'`；SettingsHost.previewSound 改 `previewSound?(phase?: SoundPhase): Promise<void>`（import type SoundPhase from './sound/sound'）
2. sound.ts：导出 `SoundPhase`、`resolveBreakSound`（体按 Interfaces 一行式）；`playSelected(s, phase)` 取 `phase === 'break' ? resolveBreakSound(s) : s.sound`，其余逻辑不变；playSettingSound / preview 透传 phase（缺省 'focus'）
3. main.ts：`previewSound(phase: SoundPhase = 'focus')` → `this.sound.preview(this.settings, phase)`；1033 行 `playSettingSound(s, 'focus')`；1053 与 1062 行 `playSettingSound(s, 'break')`

- [ ] **Step 4: 跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/soundResolve.test.ts tests/settings.test.ts && npm test`
Expected: PASS，全量绿

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/sound/sound.ts src/main.ts tests/soundResolve.test.ts tests/settings.test.ts
git commit -m "feat(sound): per-phase break sound setting with same-as-focus default"
```

---

### Task 3: 设置 UI —— Focus sound 改名 + Break sound 下拉

**Files:**
- Modify: `src/settings.ts:273-314`（Sound group：改名、新增 render 行、抽共享渲染器）
- Test: `tests/settingsDefinitions.test.ts`（更新既有断言 + 新增 Break sound 断言）

**Interfaces:**
- Consumes: Task 2 的 `SoundPhase`、`Settings.breakSound`、`SettingsHost.previewSound?(phase?)`；既有 `BUILTIN_SOUNDS`、`listAudioFiles`
- Produces: 私有方法 `private renderSoundPicker(setting: Setting, phase: SoundPhase): void`（两个 render 行共用）；Sound group 行序：Enable sound → Focus sound → Break sound → Volume → Repeat → Repeat gap → Also alert on break end → System notification

- [ ] **Step 1: 更新/新增失败测试** `tests/settingsDefinitions.test.ts`

1. 既有「Alert sound」三处（render-row 测试、dangling 测试、name/desc 对表）改名 'Focus sound'；dangling 测试逻辑不变
2. 新增：

```ts
test('Break sound is a render row with Same-as-focus option; dangling selection stays visible', () => {
	const { tab, host } = makeTab()
	const def = allItems(tab).find((d: any) => d.name === 'Break sound')
	expect(def).toBeDefined()
	expect(typeof def.render).toBe('function')
	expect(def.control).toBeUndefined()
	const setting = new Setting({} as any)
	def.render(setting, {} as any)
	const dropdown = setting.components.find((c: any) => c instanceof DropdownComponent) as unknown as { options: Record<string, string> }
	expect(dropdown.options['same']).toBe('Same as focus sound')
	expect(dropdown.options['schoolEnd']).toBeDefined()
	expect(setting.components.some((c: any) => c instanceof ButtonComponent)).toBe(true)
	host.settings.breakSound = 'gone.mp3'
	const setting2 = new Setting({} as any)
	def.render(setting2, {} as any)
	const dropdown2 = setting2.components.find((c: any) => c instanceof DropdownComponent) as unknown as { options: Record<string, string> }
	expect(dropdown2.options['gone.mp3']).toBe('gone.mp3')
})
```

3. 行数断言：fullRows 37→38（空 roster）、38→39（两成员）；controlDefs 仍 32；name/desc 对表在 'Focus sound' 后插入 `['Break sound', 'Sound for break end; "Same as focus sound" follows the focus setting']`（desc 文案以此为准，实现须一字不差）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settingsDefinitions.test.ts`
Expected: FAIL —— 找不到 'Focus sound' / 'Break sound' 行、行数不符

- [ ] **Step 3: 实现 Sound group**

1. 抽 `private renderSoundPicker(setting: Setting, phase: SoundPhase): void`：key = phase === 'focus' ? 'sound' : 'breakSound'；setName/setDesc 按行文案（Focus sound desc 沿用 'Built-in synthesized sounds, or any audio file in your vault'；Break sound desc 用 Step 1 钉住文案）；break 下拉首项 `addOption('same', 'Same as focus sound')`；其余选项构建（内置 + vault 文件 + 悬空保持可见）、onChange 写 key + save、Preview 按钮 `void this.host.previewSound?.(phase)` 全部复用现有 Alert sound render 的逻辑
2. Sound group 里两个 render 行分别调 `this.renderSoundPicker(setting, 'focus')` / `this.renderSoundPicker(setting, 'break')`；'Alert sound' 名称与 desc 同步改 'Focus sound'

- [ ] **Step 4: 跑测试确认通过 + 全量回归**

Run: `npx vitest run tests/settingsDefinitions.test.ts && npm test`
Expected: PASS，全量绿

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts tests/settingsDefinitions.test.ts
git commit -m "feat(settings): Focus/Break sound pickers with shared render and per-row preview"
```

---

### Task 4: 三语 README 同步 + 手动验证清单 + 全量验证

**Files:**
- Modify: `README.md`（特性 bullet 第 24 行附近、设置默认值表 Sound 段 328–334 行附近）
- Modify: `README-CN.md`、`README-JP.md`（对应 Sound/声音/サウンド 节）
- Modify: `docs/manual-gui-checklist.md`（追加校园钟声验证项）

**Interfaces:**
- Consumes: Task 1–3 的全部用户可见文案（'School chime (class end)' / 'School chime (class start)' / 'Focus sound' / 'Break sound' / 'Same as focus sound'）
- Produces: 无代码接口；文档与验证义务闭环

- [ ] **Step 1: 三语 README 同步**

每语两处：
1. 特性 bullet：5→7 个内置合成音，点名两个校园钟声（威斯敏斯特旋律、公有领域、纯合成无音频文件），并说明 focus/break 可分别选音
2. 设置表：'Alert sound' 行改 'Focus sound'；其后加 'Break sound' 行，默认 'Same as focus sound'
3. 建议搭配一句：focus 结束 = 下课铃、休息结束 = 上课铃（还原学校语义）
4. 收尾自查：三语各 grep 一遍 `School chime` / `Focus sound` / `Break sound` 关键词确认无遗漏；所有链接绝对 URL；用户可见文案无 pomodoro

- [ ] **Step 2: 手动 GUI 清单追加** `docs/manual-gui-checklist.md`

新增项：两个校园钟声 Preview 试听（音色似管钟、时长约 8 秒、两句可分辨上下课）；focus 结束触发 Focus sound、break 结束与 break-skipped 触发 Break sound；'Same as focus sound' 时休息端与 focus 同音；Repeat 5× 时长铃约 42 秒属预期；老 vault（无 breakSound 字段）加载后休息端照常响 focus 音

- [ ] **Step 3: 全量验证**

Run: `npm test && npm run build`
Expected: 测试全绿、构建成功

- [ ] **Step 4: Commit**

```bash
git add README.md README-CN.md README-JP.md docs/manual-gui-checklist.md
git commit -m "docs: trilingual README + GUI checklist for school chimes and per-phase sound"
```