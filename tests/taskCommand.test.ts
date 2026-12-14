import { describe, expect, test } from 'vitest'
// direct stub import: tsc parses the real obsidian.d.ts (the vitest alias is
// runtime-only), and only the stub carries the static messages recorder
import { Notice } from './obsidian-stub'
import AppleTimerPlugin from '../src/main'
import { DEFAULT_SETTINGS } from '../src/settings'
import { TimerEngine } from '../src/timer/engine'
import type { TimerConfig, TimerSnapshot } from '../src/types'

const T0 = 1_700_000_000_000

function config(over: Partial<TimerConfig> = {}): TimerConfig {
	return {
		focusMinutes: 25,
		shortBreakMinutes: 5,
		longBreakMinutes: 15,
		longBreakInterval: 4,
		autoStartBreak: false,
		autoStartFocus: false,
		author: '',
		...over,
	}
}

/** the plugin shell with just enough fake app/services for startTaskSession */
function makePlugin(engine: TimerEngine) {
	const app = {
		workspace: {
			getActiveFile: () => ({ path: 'Notes/N.md', basename: 'N', extension: 'md' }),
			getLeavesOfType: () => [],
			getRightLeaf: () => null,
			revealLeaf: () => undefined,
		},
	}
	const plugin = new AppleTimerPlugin(app as never, {} as never)
	const p = plugin as unknown as Record<string, unknown>
	p.app = app
	p.settings = { ...DEFAULT_SETTINGS }
	p.engine = engine
	p.sound = { unlock: () => undefined }
	return plugin
}

function callStartTaskPomodoro(plugin: AppleTimerPlugin, editor: unknown): void {
	const p = plugin as unknown as { startTaskSession(editor: unknown): void }
	p.startTaskSession(editor)
}

function fakeEditor(lines: string[]) {
	return {
		getCursor: () => ({ line: 0, ch: 0 }),
		getLine: (n: number) => lines[n] ?? '',
		setLine: (n: number, value: string) => {
			lines[n] = value
		},
	}
}

function engineInPhase(snapshot: TimerSnapshot | null, nowMs: number): TimerEngine {
	return TimerEngine.restore(snapshot, config(), nowMs).engine
}

const breakSnapshot: TimerSnapshot = {
	phase: 'shortBreak',
	running: false,
	endsAtMs: null,
	remainingMs: 5 * 60_000,
	startedAtMs: null,
	cycleIndex: 1,
	cycleFallen: 0,
	title: 'prev',
	anchor: null,
	interruptions: 0,
}

describe('startTaskSession availability guard', () => {
	test('while a focus is running the note is NOT touched and no second focus starts (I1)', () => {
		const engine = new TimerEngine(config(), () => T0)
		engine.startFocus({ title: 'already going' })
		const plugin = makePlugin(engine)

		const lines = ['- [ ] Task']
		callStartTaskPomodoro(plugin, fakeEditor(lines))

		expect(lines[0]).toBe('- [ ] Task') // no block reference appended
		expect(engine.getSnapshot().title).toBe('already going') // original session untouched
		expect(engine.getSnapshot().startedAtMs).toBe(T0)
	})

	test('during a break the task focus starts via implicit skip (polish 2026-12-13)', () => {
		const engine = engineInPhase(breakSnapshot, T0)
		const plugin = makePlugin(engine)

		const lines = ['- [ ] Task']
		callStartTaskPomodoro(plugin, fakeEditor(lines))

		expect(lines[0]).toMatch(/^- \[ \] Task \^apple-[a-z0-9]{6}$/)
		const snapshot = engine.getSnapshot()
		expect(snapshot.phase).toBe('focus')
		expect(snapshot.anchor).toMatchObject({ kind: 'task', path: 'Notes/N.md', display: 'Task' })
	})

	test('during a RUNNING break the task focus starts via implicit skip (polish 2026-12-13)', () => {
		const runningBreak: TimerSnapshot = { ...breakSnapshot, running: true, endsAtMs: T0 + 5 * 60_000, remainingMs: null }
		const engine = engineInPhase(runningBreak, T0)
		const plugin = makePlugin(engine)

		const lines = ['- [ ] Task']
		callStartTaskPomodoro(plugin, fakeEditor(lines))

		expect(lines[0]).toMatch(/^- \[ \] Task \^apple-[a-z0-9]{6}$/)
		expect(engine.getSnapshot().phase).toBe('focus')
	})

	test('refusal during a running focus names the focus session (polish wording)', () => {
		const engine = new TimerEngine(config(), () => T0)
		engine.startFocus({ title: 'already going' })
		const plugin = makePlugin(engine)
		const before = Notice.messages.length

		const lines = ['- [ ] Task']
		callStartTaskPomodoro(plugin, fakeEditor(lines))

		expect(lines[0]).toBe('- [ ] Task')
		expect(Notice.messages.length).toBe(before + 1)
		expect(Notice.messages[Notice.messages.length - 1]).toContain('a focus session is already running')
	})

	test('a misfired start-task during a break must NOT discard the break (review I1)', () => {
		const engine = engineInPhase(breakSnapshot, T0)
		const plugin = makePlugin(engine)
		const before = Notice.messages.length

		const lines = ['just a paragraph, cursor not on a task']
		callStartTaskPomodoro(plugin, fakeEditor(lines))

		expect(engine.getSnapshot().phase).toBe('shortBreak')
		expect(lines[0]).toBe('just a paragraph, cursor not on a task')
		expect(Notice.messages[Notice.messages.length - 1]).toContain('put the cursor on a task line first')
		expect(Notice.messages.length).toBe(before + 1)
	})

	test('implicit skip suppresses inherited auto-start so the anchored task session wins', () => {
		const engine = TimerEngine.restore(breakSnapshot, config({ autoStartFocus: true }), T0).engine
		const plugin = makePlugin(engine)

		const lines = ['- [ ] Task']
		callStartTaskPomodoro(plugin, fakeEditor(lines))

		const snapshot = engine.getSnapshot()
		expect(snapshot.phase).toBe('focus')
		expect(snapshot.anchor).toMatchObject({ kind: 'task', path: 'Notes/N.md', display: 'Task' })
	})

	test('idle positive control: appends the block reference and starts the anchored focus', () => {
		const engine = new TimerEngine(config(), () => T0)
		const plugin = makePlugin(engine)

		const lines = ['- [ ] Task']
		callStartTaskPomodoro(plugin, fakeEditor(lines))

		expect(lines[0]).toMatch(/^- \[ \] Task \^apple-[a-z0-9]{6}$/)
		const snapshot = engine.getSnapshot()
		expect(snapshot.phase).toBe('focus')
		expect(snapshot.anchor).toMatchObject({ kind: 'task', path: 'Notes/N.md', display: 'Task' })
	})
})
