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