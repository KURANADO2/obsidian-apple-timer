# 设置页「恢复默认配置」按钮 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 设置页底部加一个带确认弹框的「Restore defaults」按钮，把行为配置恢复为 `DEFAULT_SETTINGS`，保留身份与配对数据

**Architecture:** 纯函数 `resetToDefaults` 落在 src/settings.ts（零 obsidian 依赖逻辑，vitest TDD）；设置 tab 只做接线：ConfirmModal 确认 → `Object.assign` 原地覆盖 → `save()`（已有副作用链：engine 配置、状态栏、presence 热重启）→ `display()` 重绘 → Notice

**Tech Stack:** TypeScript、Obsidian Plugin API、vitest（obsidian 包由 tests/obsidian-stub.ts 顶替）

**Spec:** `docs/superpowers/specs/2026-12-11-settings-reset-defaults-design.md`

## Global Constraints

1. 用户可见文案禁止出现 pomodoro/pomo（品牌规则，本项目 CLAUDE.md）
2. 保留字段恰好 8 个：`author`、`presenceName`、`relayUrl`、`roomToken`、`knownContacts`、`shareTitleWith`、`shareRecordsWith`、`copyPeerLogFrom`
3. 不改记录格式、命令 ID、版本号；不动 `vitest.config.ts` 的 `env.TZ = 'Asia/Shanghai'`
4. 完成标准：`npm test && npm run build` 通过，且 `TZ=UTC npm test` 复跑通过

## Review Focus

1. 返回对象与 `DEFAULT_SETTINGS` 共享可变 Record → 后续改共享表会污染出厂默认（Task 1 测试钉死）
2. 入参 `current` 被原地改动 → 调用方旧快照被意外重写（Task 1 测试钉死）
3. 秒模式（`secondsMode: true`）下重置 → 开关回 false 且时长回分钟制默认值（Task 1 测试钉死）
4. 重置时 presence 正在运行 → `saveSettings()` 热重启链须把 presence 停掉（`enablePresence` 回 false）；胶水层，Task 2 手动/GUI 验证
5. `plugin.settings` 对象引用被替换 → 持有旧引用的组件失联；用 `Object.assign` 原地覆盖规避（Task 2 代码步骤钉死写法）

## Task 1: 纯函数 resetToDefaults

**Files:**
- Modify: `src/settings.ts`（`DEFAULT_SETTINGS` 之后、`SettingsHost` 之前插入）
- Test: `tests/settings.test.ts`

**Interfaces:**
- Produces: `export function resetToDefaults(current: Settings): Settings` —— 返回新对象：非保留字段取 `DEFAULT_SETTINGS` 的值，8 个保留字段取自 `current`（Record 字段浅拷贝）；不改动 `current`，不与 `DEFAULT_SETTINGS` 共享任何可变对象

- [ ] **Step 1: 写失败测试**

在 `tests/settings.test.ts` 追加（import 处补 `resetToDefaults` 与 `Settings` 类型）：

```typescript
describe('resetToDefaults', () => {
	const customized = (): Settings => ({
		...DEFAULT_SETTINGS,
		focusMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 30, longBreakInterval: 6,
		secondsMode: true, autoStartBreak: true, enableSound: false, volume: 20,
		recordFolder: 'MyLogs', rotation: 'daily', showStatusBar: false,
		enablePresence: true, pollIntervalSec: 10,
		author: 'Jing', presenceName: '阿晶', relayUrl: 'https://relay.example.ts.net', roomToken: 'tok',
		knownContacts: { p1: 'Peer' }, shareTitleWith: { p1: true },
		shareRecordsWith: { p1: true }, copyPeerLogFrom: { p1: true },
	})

	test('behavior fields return to defaults', () => {
		const result = resetToDefaults(customized())
		expect(result).toMatchObject({
			focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakInterval: 4,
			secondsMode: false, autoStartBreak: false, enableSound: true, volume: 70,
			recordFolder: 'Apple', rotation: 'monthly', showStatusBar: true,
			enablePresence: false, pollIntervalSec: 3,
		})
	})

	test('identity and pairing fields are kept', () => {
		const current = customized()
		const result = resetToDefaults(current)
		expect(result.author).toBe('Jing')
		expect(result.presenceName).toBe('阿晶')
		expect(result.relayUrl).toBe('https://relay.example.ts.net')
		expect(result.roomToken).toBe('tok')
		expect(result.knownContacts).toEqual({ p1: 'Peer' })
		expect(result.shareTitleWith).toEqual({ p1: true })
		expect(result.shareRecordsWith).toEqual({ p1: true })
		expect(result.copyPeerLogFrom).toEqual({ p1: true })
	})

	test('does not mutate the input', () => {
		const current = customized()
		const before = structuredClone(current)
		resetToDefaults(current)
		expect(current).toEqual(before)
	})

	test('shares no mutable object with DEFAULT_SETTINGS or the input', () => {
		const current = customized()
		const result = resetToDefaults(current)
		for (const key of ['knownContacts', 'shareTitleWith', 'shareRecordsWith', 'copyPeerLogFrom'] as const) {
			expect(result[key]).not.toBe(DEFAULT_SETTINGS[key])
			expect(result[key]).not.toBe(current[key])
		}
		result.knownContacts.p2 = 'Other'
		expect(DEFAULT_SETTINGS.knownContacts).toEqual({})
		expect(current.knownContacts).toEqual({ p1: 'Peer' })
	})
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/settings.test.ts`
Expected: FAIL，报错含 `resetToDefaults is not a function`（或 import 解析失败）

- [ ] **Step 3: 实现**

`src/settings.ts` 中 `DEFAULT_SETTINGS` 定义之后加：

```typescript
/**
 * Factory reset for behavior settings only. Identity and pairing data
 * (author, presence name, relay config, contacts and sharing choices)
 * survives — wiping those would tear down every pairing (design 2026-12-11).
 */
export function resetToDefaults(current: Settings): Settings {
	return {
		...DEFAULT_SETTINGS,
		author: current.author,
		presenceName: current.presenceName,
		relayUrl: current.relayUrl,
		roomToken: current.roomToken,
		knownContacts: { ...current.knownContacts },
		shareTitleWith: { ...current.shareTitleWith },
		shareRecordsWith: { ...current.shareRecordsWith },
		copyPeerLogFrom: { ...current.copyPeerLogFrom },
	}
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/settings.test.ts`
Expected: PASS（含原有用例）

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts tests/settings.test.ts
git commit -m "feat: add resetToDefaults keeping identity and pairing data"
```

## Task 2: 设置页按钮接线与整体验证

**Files:**
- Modify: `src/settings.ts`（`display()` 末尾，pairing 按钮行之后，约 638 行处）

**Interfaces:**
- Consumes: Task 1 的 `resetToDefaults(current: Settings): Settings`；现有 `ConfirmModal(app, text, {yes, no}, onYes)`（src/ui/confirmModal.ts）；`this.save()`（触发 saveSettings 副作用链）；`this.display()` 重绘
- Produces: 无下游（终端 UI）

- [ ] **Step 1: 接线**

`display()` 末尾（`pairingRow` 三个按钮之后）追加：

```typescript
// ---- Reset ----
new Setting(containerEl)
	.setName('Restore default settings')
	.setDesc(
		'Reset timers, automation, logging, task linking, sound, appearance and presence switches to their defaults. '
		+ 'Author name, display name, relay URL, room token, contacts and sharing choices are kept'
	)
	.addButton((button) =>
		button
			.setButtonText('Restore defaults')
			.setWarning()
			.onClick(() => {
				new ConfirmModal(
					this.app,
					'Restore all behavior settings to their defaults? Identity and pairing data (names, relay URL, room token, contacts, sharing choices) are not affected. Presence is turned off but its configuration is kept.',
					{ yes: 'Restore defaults', no: 'Cancel' },
					() => {
						// in-place assign keeps the plugin.settings object identity
						Object.assign(this.s, resetToDefaults(this.s))
						void this.save().then(() => {
							this.display()
							new Notice('Settings restored to defaults — identity and pairing kept')
						})
					}
				).open()
			})
	)
```

注意：`resetToDefaults` 加入文件顶部同文件无需 import（同文件定义）；`Notice`、`ConfirmModal` 已有 import。若 obsidian-stub 的 ButtonComponent 缺 `setWarning`，给 stub 补一个返回 `this` 的空实现（仅当有测试路径触达时才需要；当前无测试调用 `display()`，预计不需要）

- [ ] **Step 2: 品牌与文案自检**

Run: `grep -in "pomo" src/settings.ts`
Expected: 无输出（新文案不含 pomo/pomodoro）

- [ ] **Step 3: 全量验证**

Run: `npm test && npm run build`
Expected: 全部 PASS，build 产出 main.js 无报错
Run: `TZ=UTC npm test`
Expected: 全部 PASS

- [ ] **Step 4: 手动/GUI 验证清单（胶水层）**

在 Obsidian 里改几项设置（focus 时长、音量、开 presence）→ 点 Restore defaults → 确认弹框出现 → 确认后：滑杆/开关回默认、presence 停止（状态栏/面板不再广播）、作者名与配对资料原样、Notice 出现；Cancel 分支不改任何值。若用 /tmp/at-gui/cdp.mjs 自动化，用完提醒用户普通方式重启 Obsidian

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts
git commit -m "feat: add restore-defaults button to the settings tab"
```