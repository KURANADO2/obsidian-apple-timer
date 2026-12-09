# 提示音重复播放设置 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 提示音结束时按用户配置的遍数（1–5）重复播放，遍数可在设置里调，默认 1 遍保持现状

**Architecture:** 轮次时刻由纯函数模块 `src/sound/schedule.ts` 计算（可 vitest 单测）；`SoundPlayer` 在触发时把全部轮次一次性预排进 WebAudio（AudioContext 时钟驱动，后台不节流），新播放开始前断开上一轮的 master GainNode 防叠音；设置字段 `soundRepeat` 走既有 `Object.assign(DEFAULT_SETTINGS, …)` 合并，旧数据自动补 1

**Tech Stack:** TypeScript、WebAudio API、vitest、Obsidian Plugin API（仅 settings UI 胶水）

**Spec:** `docs/superpowers/specs/2026-12-09-sound-repeat-design.md`

## Global Constraints

1. 一切用户可见文案禁止出现 pomodoro（本计划新增文案不涉及 spec §1 的市场关键词例外）
2. Repeat 范围 1–5、步长 1、默认 1；轮间隔固定 1.5 秒（`REPEAT_GAP_SEC`），不加间隔设置项
3. 轮次必须一次性预排进 WebAudio，禁止 setTimeout/回调串轮（页面 hidden 时 Chromium 节流定时器）
4. 纯逻辑模块零 obsidian import；vitest 走 TDD（先测试后实现）
5. Repeat=1 时行为与改动前完全一致（偏移数组只有 `[0]`，播放路径不变）
6. 版本号：manifest.json 与 package.json 从 `1.1.0` 同步升到 `1.2.0`
7. 构建验证命令：`npm test`（vitest run）、`npm run build`（tsc -noEmit + esbuild）、`npm run lint`

## Review Focus

1. 升级用户的 data.json 没有 `soundRepeat` 字段 → 合并后必须是 1，任何 NaN/undefined 不得进入播放调度（Task 1 的 clampRepeat 非有限值用例 + Task 2 的 defaults 测试钉死）
2. 连点 Preview 或两次触发紧邻 → 旧轮次立即静音，无叠音（Task 3 的 cancelPrevious 实现 + Task 5 GUI 实测）
3. 长自定义音频文件（如 30 秒）→ 轮次偏移按解码后真实时长计算，两轮不重叠（Task 1 长时长用例 + Task 3 playFile 用 `buffer.duration`）
4. Obsidian 最小化/切后台时计时结束 → 重复节奏仍稳定约 1.5 秒（WebAudio 预排保证，Task 5 GUI 验证）
5. `enableSound=off` 或 volume=0 → 重复逻辑不得绕过总开关与音量（Task 3 不改 playSettingSound 门禁、master gain 对所有轮次生效）

---

### Task 1: 轮次调度纯函数 `src/sound/schedule.ts`

**Files:**
- Create: `src/sound/schedule.ts`
- Test: `tests/soundSchedule.test.ts`

**Interfaces:**
- Consumes: 无（零 import 纯函数模块）
- Produces:
  - `REPEAT_MIN = 1`、`REPEAT_MAX = 5`、`REPEAT_GAP_SEC = 1.5`（导出常量）
  - `clampRepeat(n: number): number` — 非有限值（NaN/undefined 强转）返回 1；否则 `Math.round` 后夹到 [1, 5]
  - `maxToneEnd(specs: readonly { start: number; attack: number; decay: number }[]): number` — 返回 max(start + attack + decay)，空数组返回 0
  - `repeatOffsets(durationSec: number, gapSec: number, count: number): number[]` — 先 `clampRepeat(count)`，返回 `[0, d+g, 2(d+g), …]` 共 N 项

- [ ] **Step 1: 写失败测试 `tests/soundSchedule.test.ts`**

```ts
import { describe, expect, test } from 'vitest'
import {
	REPEAT_GAP_SEC, REPEAT_MAX, REPEAT_MIN,
	clampRepeat, maxToneEnd, repeatOffsets,
} from '../src/sound/schedule'

test('repeat bound constants', () => {
	expect(REPEAT_MIN).toBe(1)
	expect(REPEAT_MAX).toBe(5)
	expect(REPEAT_GAP_SEC).toBe(1.5)
})

describe('clampRepeat', () => {
	test('in-range integers pass through', () => {
		expect(clampRepeat(1)).toBe(1)
		expect(clampRepeat(3)).toBe(3)
		expect(clampRepeat(5)).toBe(5)
	})
	test('out-of-range clamps (Review Focus 1)', () => {
		expect(clampRepeat(0)).toBe(1)
		expect(clampRepeat(-2)).toBe(1)
		expect(clampRepeat(99)).toBe(5)
	})
	test('fractional rounds to nearest', () => {
		expect(clampRepeat(2.6)).toBe(3)
	})
	test('non-finite legacy data falls back to 1 (Review Focus 1)', () => {
		expect(clampRepeat(NaN)).toBe(1)
		expect(clampRepeat(undefined as unknown as number)).toBe(1)
	})
})

describe('maxToneEnd', () => {
	test('chime recipe ends at longest tone tail', () => {
		// chime 实际配方：tone1 0+0.01+1.2=1.21，tone2 0.02+0.01+0.9=0.93
		expect(maxToneEnd([
			{ start: 0, attack: 0.01, decay: 1.2 },
			{ start: 0.02, attack: 0.01, decay: 0.9 },
		])).toBeCloseTo(1.21, 10)
	})
	test('empty recipe is 0', () => {
		expect(maxToneEnd([])).toBe(0)
	})
})

describe('repeatOffsets', () => {
	test('single play keeps offset 0 — Repeat=1 regression (Global Constraint 5)', () => {
		expect(repeatOffsets(1.25, REPEAT_GAP_SEC, 1)).toEqual([0])
	})
	test('three plays spaced by duration + gap', () => {
		expect(repeatOffsets(1.25, REPEAT_GAP_SEC, 3)).toEqual([0, 2.75, 5.5])
	})
	test('long custom file uses real duration (Review Focus 3)', () => {
		expect(repeatOffsets(30, REPEAT_GAP_SEC, 2)).toEqual([0, 31.5])
	})
	test('count clamps to REPEAT_MAX', () => {
		expect(repeatOffsets(1, REPEAT_GAP_SEC, 99)).toHaveLength(REPEAT_MAX)
	})
})
```

（时长用 1.25 这类二进制可精确表示的值，避免浮点尾差破坏 toEqual）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/soundSchedule.test.ts`
Expected: FAIL，报 `Cannot find module '../src/sound/schedule'` 或同等解析错误

- [ ] **Step 3: 实现 `src/sound/schedule.ts`**

零 import。四个导出按 Interfaces 签名实现；`repeatOffsets` 用 `Array.from({ length: n }, (_, i) => i * (durationSec + gapSec))`，n 来自 `clampRepeat(count)`。文件头注释一行说明「纯函数，WebAudio 预排轮次时刻，禁止 setTimeout 串轮（后台节流）」

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/soundSchedule.test.ts`
Expected: PASS（全部用例）

- [ ] **Step 5: Commit**

```bash
git add src/sound/schedule.ts tests/soundSchedule.test.ts
git commit -m "feat(sound): pure repeat-scheduling helpers (offsets, clamps, recipe duration)"
```

---

### Task 2: 设置字段 `soundRepeat` 与 UI 滑块

**Files:**
- Modify: `src/settings.ts`（Settings 接口 Sound 分组约 55–60 行、DEFAULT_SETTINGS 约 91–95 行、Volume 滑块块之后约 367 行）
- Test: `tests/settings.test.ts`（defaults 用例）

**Interfaces:**
- Consumes: Task 1 的 `REPEAT_MIN`、`REPEAT_MAX`、`clampRepeat`
- Produces: `Settings.soundRepeat: number`（默认 1）；设置 UI Sound 分组 Volume 下方出现 Repeat 滑块。Task 3 依赖 `Settings.soundRepeat` 字段存在

- [ ] **Step 1: 改 defaults 测试钉住新默认值**

`tests/settings.test.ts` 的 `defaults match spec section 9` 用例中，`toMatchObject` 里 `volume: 70,` 与 `notifyBreakEnd: true` 之间插入 `soundRepeat: 1,`（该项现与 enableSound 等同行，直接在行内加即可）

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settings.test.ts`
Expected: FAIL（DEFAULT_SETTINGS 缺 soundRepeat）

- [ ] **Step 3: 加字段与默认值**

`src/settings.ts`：
1. `Settings` 接口 Sound 分组 `volume: number` 之后加一行：`/** alert sound repeat count, 1–5 (spec 2026-12-09) */ soundRepeat: number`
2. `DEFAULT_SETTINGS` 的 `volume: 70,` 之后加 `soundRepeat: 1,`

- [ ] **Step 4: 加设置 UI 滑块**

顶部 import 改为从 `'./sound/schedule'` 引入 `REPEAT_MIN, REPEAT_MAX, clampRepeat`（sound.ts 的既有 import 不动）。在 Volume 的 `new Setting(containerEl)…` 块之后、`Also alert on break end` 块之前插入（照抄 Volume 滑块模式）：

```ts
new Setting(containerEl)
	.setName('Repeat')
	.setDesc('Play the alert sound this many times, with a short gap between plays')
	.addSlider((slider) =>
		slider
			.setLimits(REPEAT_MIN, REPEAT_MAX, 1)
			.setValue(clampRepeat(this.s.soundRepeat))
			.setDynamicTooltip()
			.onChange(async (value) => {
				this.s.soundRepeat = value
				await this.save()
			})
	)
```

- [ ] **Step 5: 跑测试与构建确认通过**

Run: `npx vitest run tests/settings.test.ts && npm run build`
Expected: 测试 PASS；tsc + esbuild 无错误

- [ ] **Step 6: Commit**

```bash
git add src/settings.ts tests/settings.test.ts
git commit -m "feat(settings): soundRepeat field (default 1) + Repeat slider 1-5"
```

---

### Task 3: SoundPlayer 多轮预排与取消

**Files:**
- Modify: `src/sound/sound.ts`（playBuiltin 约 85–99 行、playFile 约 101–118 行、playSelected 约 130–136 行、类字段区约 74 行）

**Interfaces:**
- Consumes: Task 1 的 `REPEAT_GAP_SEC`、`clampRepeat`、`maxToneEnd`、`repeatOffsets`；Task 2 的 `Settings.soundRepeat`
- Produces: `playBuiltin(id: BuiltinSoundId, volumePct: number, repeat?: number): Promise<void>`、`playFile(path: string, volumePct: number, repeat?: number): Promise<void>`（默认参数 1，既有调用方不受影响）；`playSettingSound`/`preview` 对外签名与门禁行为不变

- [ ] **Step 1: 加 cancelPrevious 机制**

`SoundPlayer` 类加私有字段 `private activeMaster: GainNode | null = null`，与私有方法：

```ts
/** disconnect the previous playback's master so overlapping triggers never stack (Review Focus 2) */
private cancelPrevious(): void {
	try { this.activeMaster?.disconnect() } catch { /* already gone */ }
	this.activeMaster = null
}
```

- [ ] **Step 2: playBuiltin 支持多轮**

签名改为 `async playBuiltin(id: BuiltinSoundId, volumePct: number, repeat = 1): Promise<void>`。函数体内：拿到 ctx 后，先 `const duration = maxToneEnd(RECIPES[id])`、`const offsets = repeatOffsets(duration, REPEAT_GAP_SEC, repeat)`；再 `this.cancelPrevious()`；创建 master gain（音量逻辑不变）并存入 `this.activeMaster = master`；`const t0 = ctx.currentTime + 0.02` 不变；双层循环 `for (const offset of offsets) for (const spec of RECIPES[id]) this.scheduleTone(ctx, master, spec, t0 + offset)`。catch 告警分支保持原样

- [ ] **Step 3: playFile 支持多轮**

签名改为 `async playFile(path: string, volumePct: number, repeat = 1): Promise<void>`。decode 之后：`const offsets = repeatOffsets(audio.duration, REPEAT_GAP_SEC, repeat)`（Review Focus 3：用解码真实时长）；`this.cancelPrevious()`；master gain 存入 `this.activeMaster`；`const t0 = ctx.currentTime + 0.02`；对每个 offset 新建一个 BufferSourceNode（同一 AudioBuffer 可被多个 source 复用），`source.start(t0 + offset)`。catch 分支保持原样（文件被删/解码失败不得抛给调用方）

- [ ] **Step 4: playSelected 透传遍数**

```ts
private async playSelected(s: Settings): Promise<void> {
	const repeat = clampRepeat(s.soundRepeat)
	if (isBuiltinSoundId(s.sound)) {
		await this.playBuiltin(s.sound, s.volume, repeat)
	} else {
		await this.playFile(s.sound, s.volume, repeat)
	}
}
```

`playSettingSound` 与 `preview` 函数体一字不改（Review Focus 5：enableSound 门禁与试听路径原样）

- [ ] **Step 5: 全量回归**

Run: `npm test && npm run build && npm run lint`
Expected: 全部通过，无新告警

- [ ] **Step 6: Commit**

```bash
git add src/sound/sound.ts
git commit -m "feat(sound): repeat alert N times via pre-scheduled WebAudio rounds; cancel previous on overlap"
```

---

### Task 4: README×3 与版本号

**Files:**
- Modify: `README.md`（19 行声音特性 bullet、121 行设置表）、`README-CN.md`（17 行、119 行附近表格）、`README-JP.md`（17 行、119 行附近表格）、`manifest.json`、`package.json`

**Interfaces:**
- Consumes: 无
- Produces: 无（纯文档与元数据）

- [ ] **Step 1: 三份 README 的特性 bullet 加重复播放**

1. README.md 19 行：`volume slider; preview button` 改为 `volume slider; repeat 1–5 times so you don't miss it; preview button`
2. README-CN.md 17 行：`音量滑块；试听按钮` 改为 `音量滑块；重复 1–5 遍不怕错过；试听按钮`
3. README-JP.md 17 行：`音量スライダー、プレビューボタン` 改为 `音量スライダー、1〜5 回の繰り返し再生で聞き逃し防止、プレビューボタン`

- [ ] **Step 2: 三份 README 的设置表在 Volume 行后加一行（三份表格行均为英文，加同一行）**

```
| Sound | Repeat | 1 (alert plays 1–5 times, 1.5s gap) |
```

- [ ] **Step 3: 版本号 1.1.0 → 1.2.0**

`manifest.json` 与 `package.json` 的 `"version"` 各改一处

- [ ] **Step 4: 验证无 pomodoro 混入新文案且构建仍过**

Run: `grep -n "Repeat" README.md README-CN.md README-JP.md && npm run build`
Expected: 三份 README 各命中新增行；构建通过；新增行不含 pomodoro 字样

- [ ] **Step 5: Commit**

```bash
git add README.md README-CN.md README-JP.md manifest.json package.json
git commit -m "docs: sound repeat setting in README x3; bump version to 1.2.0"
```

---

### Task 5: GUI 活体验证（需要用户配合启动 Obsidian）

**Files:**
- 无代码改动；工具链 `/tmp/at-gui/cdp.mjs`（项目约定：Obsidian 以 `--remote-debugging-port=9222` 启动 + 原生 CDP；**用完必须让用户以普通方式重启 Obsidian 关闭端口**）

**Interfaces:**
- Consumes: Task 1–4 全部产出
- Produces: 验证结论（写进 commit 或告知用户）

- [ ] **Step 1: 请用户以调试端口启动 Obsidian，构建产物就位**

`npm run dev`（或 build 后同步到测试 vault 的 `.obsidian/plugins/apple-timer/`），确认插件加载无报错

- [ ] **Step 2: Repeat=3 试听验证**

设置页把 Repeat 调到 3、音量适中，点 Preview：**听到 3 轮**，轮间隔约「单轮时长 + 1.5 秒」（chime 约 2.7 秒一轮）

- [ ] **Step 3: 叠音取消验证（Review Focus 2）**

Preview 播放中再点一次 Preview：旧轮次立即静音，新一轮从头响 3 遍，无叠加

- [ ] **Step 4: 真实触发 + 后台节流验证（Review Focus 4）**

开 secondsMode，专注时长调到最短（5 秒），Repeat=3，开始后立刻把 Obsidian 最小化；结束后用户确认：响了 3 轮且节奏稳定（没有被后台节流拖长）

- [ ] **Step 5: Repeat=1 回归（Global Constraint 5）**

Repeat 调回 1，Preview 与一次真实触发都只响 1 遍，与改动前行为一致

- [ ] **Step 6: 收尾**

提醒用户以普通方式重启 Obsidian 关闭调试端口；验证结果向用户汇报
