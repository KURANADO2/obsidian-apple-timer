/**
 * Task 6 wiring tests (design §8 R2): the three discrete structure entries
 * that replace the retired per-second full render — ① settings saves,
 * ② workspace anchor changes, ③ the midnight day rollover — plus the
 * per-second purity invariant (the aligned second chain routes tickSecond
 * ONLY; structure follows discrete events) and teardown hygiene (R3).
 *
 * Real TimerView + real components + real TimerEngine run against the shared
 * rich DOM stub (tests/panelDomStub.ts, extracted here so the peers DOM
 * regression suite reuses it): the obsidian-stub makeStubEl lacks createSvg,
 * class tracking and remove(), which the ring/twig/peers components need. The
 * plugin shell fakes only the services the routing under test does not
 * exercise (presence hot restart, persistence, status bar); the routing
 * itself — saveSettings / workspace events / heartbeat day check →
 * refreshUI → requestRender → dispatchStructure — is the real code.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import AppleTimerPlugin from '../src/main'
import { DEFAULT_SETTINGS } from '../src/settings'
import type { Settings } from '../src/settings'
import { TimerEngine } from '../src/timer/engine'
import { dayKey } from '../src/format/time'
import { TimerView } from '../src/ui/timerView'
import type { TimerViewCtx } from '../src/ui/timerView'
import type { Anchor, TimerConfig } from '../src/types'
import { findAll, findOne, makePanelEl } from './panelDomStub'

// manual rAF queue: the frame loop's arm/cancel is observable (leak checks),
// frames are never flushed — ring motion itself is covered by unit tests.
// Installed BEFORE any useFakeTimers and excluded from toFake, so sinon never
// replaces it.
const rafQueue = new Map<number, (t: number) => void>()
let nextRafId = 1
;(globalThis as any).requestAnimationFrame = (cb: (t: number) => void): number => {
	const id = nextRafId++
	rafQueue.set(id, cb)
	return id
}
;(globalThis as any).cancelAnimationFrame = (id: number): void => { rafQueue.delete(id) }

// ---- view test doubles ----

const CONFIG: TimerConfig = {
	focusMinutes: 25,
	shortBreakMinutes: 5,
	longBreakMinutes: 15,
	longBreakInterval: 4,
	autoStartBreak: false,
	autoStartFocus: false,
	author: 'test',
}

/** real TimerView on the rich stub; the obsidian-stub Component lacks
 * register/registerDomEvent (lifecycle glue, not under test here) */
class TestTimerView extends TimerView {
	containerEl: any = makePanelEl()
	constructor(leaf: any, ctx: TimerViewCtx) {
		super(leaf, ctx)
		this.contentEl = makePanelEl()
	}
	register(_cb: () => any): void { /* lifecycle teardown hook — onClose covers it */ }
	registerDomEvent(_el: any, _type: any, _cb: any, _options?: any): void { /* wheel glue */ }
}

/** notification-only view: refreshUI's instanceof gate accepts the subclass */
class SpyView extends TimerView {
	renders = 0
	requestRender(): void { this.renders++ }
}

function makeSettings(over: Partial<Settings> = {}): Settings {
	return {
		...DEFAULT_SETTINGS,
		shareTitleWith: {},
		shareRecordsWith: {},
		copyPeerLogFrom: {},
		knownContacts: {},
		...over,
	}
}

function makeCtx(engine: TimerEngine, settings: Settings, over: Partial<TimerViewCtx> = {}): TimerViewCtx {
	return {
		engine,
		sound: { unlock: () => {} } as any,
		getSettings: () => settings,
		getTodayStats: () => ({ count: 0, minutes: 0 }),
		pickTaskAnchor: async () => null,
		getActiveFileAnchor: () => null,
		...over,
	}
}

const openViews: TimerView[] = []

async function mountView(engine: TimerEngine, settings: Settings, over: Partial<TimerViewCtx> = {}): Promise<TestTimerView> {
	const view = new TestTimerView({} as any, makeCtx(engine, settings, over))
	openViews.push(view)
	await view.onOpen()
	return view
}

/** wrap the REAL dispatcher's routing entries with counters (no source seam
 * needed — the dispatcher is reachable on the view instance) */
function spyOnDispatcher(view: TimerView): { structure: number; second: number } {
	const d = (view as unknown as Record<string, any>).dispatcher
	const counts = { structure: 0, second: 0 }
	const origStructure = d.dispatchStructure.bind(d)
	const origSecond = d.tickSecond.bind(d)
	d.dispatchStructure = (s: any) => { counts.structure++; origStructure(s) }
	d.tickSecond = (s: any) => { counts.second++; origSecond(s) }
	return counts
}

/** plugin shell: real routing methods, fake services around them */
function makeShell(views: TimerView[], engine: TimerEngine, settings: Settings) {
	const handlers: Record<string, Array<() => void>> = {}
	const app = {
		workspace: {
			getLeavesOfType: () => views.map((view) => ({ view })),
			on: (name: string, cb: () => void) => { (handlers[name] ??= []).push(cb); return {} },
		},
	}
	const plugin = new AppleTimerPlugin(app as never, {} as never)
	const p = plugin as unknown as Record<string, any>
	const counters = { dirtyMarks: 0, baselineReads: 0 }
	p.app = app
	p.settings = settings
	p.engine = engine
	p.statusBar = { update: () => {}, setVisible: () => {} }
	p.snapshots = { save: async () => {} }
	p.statsBlocks = { markDirty: () => { counters.dirtyMarks++ } }
	p.badges = { markDirty: () => {} }
	p.recordIndex = { invalidateAll: () => {}, getAllRecords: async () => { counters.baselineReads++; return [] } }
	p.store = { readToday: async () => '' }
	// presence hot restart is covered by its own tests; keep the shell offline
	p.startPresence = () => {}
	p.stopPresence = () => {}
	return {
		plugin,
		p,
		counters,
		registeredEvents: () => Object.keys(handlers),
		fire: (name: string) => { for (const cb of handlers[name] ?? []) cb() },
	}
}

afterEach(async () => {
	for (const view of openViews.splice(0)) await view.onClose()
	vi.useRealTimers()
})

// ---- entry ①: settings-change ----

describe('settings-change structure entry (§8 R2①)', () => {
	test('saveSettings notifies EVERY mounted view (multi-instance / popout)', async () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const v1 = new SpyView({} as any, makeCtx(engine, settings))
		const v2 = new SpyView({} as any, makeCtx(engine, settings))
		const shell = makeShell([v1, v2], engine, settings)
		await shell.plugin.saveSettings()
		expect(v1.renders).toBe(1)
		expect(v2.renders).toBe(1)
	})

	test('panelCycleStyle dots→twig→dots rebuilds the apples region immediately', async () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const views: TimerView[] = []
		const shell = makeShell(views, engine, settings)
		const view = await mountView(engine, settings)
		views.push(view)
		const apples = findOne(view.contentEl, 'at-apples')
		expect(apples.children.length).toBe(4)
		expect(apples.children[0].cls).toBe('at-apple')
		settings.panelCycleStyle = 'twig'
		await shell.plugin.saveSettings()
		expect(apples.children.length).toBe(1)
		expect(apples.children[0].cls).toBe('at-twig')
		settings.panelCycleStyle = 'dots'
		await shell.plugin.saveSettings()
		expect(apples.children.length).toBe(4)
		expect(apples.children[0].cls).toBe('at-apple')
	})

	test('focusMinutes change while idle updates the clock digits and keeps the ring full', async () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const views: TimerView[] = []
		const shell = makeShell(views, engine, settings)
		const view = await mountView(engine, settings)
		views.push(view)
		expect(findOne(view.contentEl, 'at-clock').text).toBe('25:00')
		settings.focusMinutes = 30
		await shell.plugin.saveSettings()
		expect(findOne(view.contentEl, 'at-clock').text).toBe('30:00')
		expect(findOne(view.contentEl, 'at-ring-progress').attrs['stroke-dashoffset']).toBe('0')
	})

	test('longBreakInterval change redraws the dots row', async () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const views: TimerView[] = []
		const shell = makeShell(views, engine, settings)
		const view = await mountView(engine, settings)
		views.push(view)
		expect(findOne(view.contentEl, 'at-apples').children.length).toBe(4)
		settings.longBreakInterval = 6
		await shell.plugin.saveSettings()
		expect(findOne(view.contentEl, 'at-apples').children.length).toBe(6)
	})

	test('watchPeers toggle shows/hides the peers section immediately', async () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings({ enablePresence: true, watchPeers: false })
		const views: TimerView[] = []
		const shell = makeShell(views, engine, settings)
		const view = await mountView(engine, settings, {
			getPresence: () => shell.p.getPresencePanelState(),
		})
		views.push(view)
		const peers = findOne(view.contentEl, 'at-peers')
		expect(peers.classes.has('at-hidden')).toBe(true)
		settings.watchPeers = true
		await shell.plugin.saveSettings()
		expect(peers.classes.has('at-hidden')).toBe(false)
		expect(findAll(view.contentEl, 'at-peers-empty').length).toBe(1)
		settings.watchPeers = false
		await shell.plugin.saveSettings()
		expect(peers.classes.has('at-hidden')).toBe(true)
	})
})

// ---- entry ②: workspace anchor ----

describe('workspace structure entry (§8 R2②)', () => {
	test('active-leaf-change and file-open are registered and notify every view', () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const v1 = new SpyView({} as any, makeCtx(engine, settings))
		const v2 = new SpyView({} as any, makeCtx(engine, settings))
		const shell = makeShell([v1, v2], engine, settings)
		shell.p.registerPanelWorkspaceEntries()
		expect(shell.registeredEvents()).toContain('active-leaf-change')
		expect(shell.registeredEvents()).toContain('file-open')
		shell.fire('active-leaf-change')
		expect(v1.renders).toBe(1)
		expect(v2.renders).toBe(1)
		shell.fire('file-open')
		expect(v1.renders).toBe(2)
		expect(v2.renders).toBe(2)
	})

	test('the anchor row follows the active note in idle and stays pinned during focus', async () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		let active: Anchor | null = { kind: 'note', path: 'A.md', display: 'Note A' }
		const views: TimerView[] = []
		const shell = makeShell(views, engine, settings)
		const view = await mountView(engine, settings, { getActiveFileAnchor: () => active })
		views.push(view)
		shell.p.registerPanelWorkspaceEntries()
		const anchorText = findOne(view.contentEl, 'at-anchor-text')
		expect(anchorText.text).toBe('Note A')
		active = { kind: 'note', path: 'B.md', display: 'Note B' }
		shell.fire('file-open')
		expect(anchorText.text).toBe('Note B')
		engine.startFocus({ anchor: { kind: 'task', path: 'T.md', display: 'Task T', blockId: 'apple-abc123' } })
		expect(anchorText.text).toBe('Task T')
		active = { kind: 'note', path: 'C.md', display: 'Note C' }
		shell.fire('active-leaf-change')
		expect(anchorText.text).toBe('Task T')
	})
})

// ---- entry ③: day-change ----

describe('day-change structure entry (§8 R2③)', () => {
	test('getTodayStats rollover zeroes the counters, reloads the baseline and refreshes the panel', async () => {
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings({ author: 'me' })
		const views: TimerView[] = []
		const shell = makeShell(views, engine, settings)
		shell.p.statsDay = dayKey(Date.now())
		shell.p.todayStats = { count: 3, minutes: 75 }
		const view = await mountView(engine, settings, {
			getTodayStats: () => shell.plugin.getTodayStats(),
		})
		views.push(view)
		const today = findOne(view.contentEl, 'at-today')
		expect(today.text).toBe('3 done · 75 min today')
		// midnight passes: the stored statsDay is now a different day
		shell.p.statsDay = '1999-01-01'
		expect(shell.plugin.getTodayStats()).toEqual({ count: 0, minutes: 0 })
		// the baseline reload is async; one macrotask lets it land + notify
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(today.text).toBe('0 done · 0 min today')
		expect(shell.counters.baselineReads).toBe(1)
	})

	test('the heartbeat midnight check re-anchors the panel today summary', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
		vi.setSystemTime(new Date(2026, 11, 16, 23, 59, 59))
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const views: TimerView[] = []
		const shell = makeShell(views, engine, settings)
		shell.p.heatmapDay = dayKey(Date.now())
		shell.p.statsDay = dayKey(Date.now())
		shell.p.todayStats = { count: 2, minutes: 50 }
		const view = await mountView(engine, settings, {
			getTodayStats: () => shell.plugin.getTodayStats(),
		})
		views.push(view)
		const today = findOne(view.contentEl, 'at-today')
		expect(today.text).toBe('2 done · 50 min today')
		shell.p.scheduleHeartbeat()
		await vi.advanceTimersByTimeAsync(1500) // crosses local midnight in any TZ
		expect(shell.counters.dirtyMarks).toBeGreaterThanOrEqual(1)
		expect(today.text).toBe('0 done · 0 min today')
	})
})

// ---- popout move (§8 R3①/③): seams follow the live ownerDocument ----

/** a fully manual window double: rAF/timeout queues the test flushes by hand,
 * with cancel tracking so cross-window cancel correctness is observable */
function makeFakeWindow() {
	const frames = new Map<number, (t: number) => void>()
	const timeouts = new Map<number, () => void>()
	const cancelledFrames: number[] = []
	const clearedTimeouts: number[] = []
	let nextId = 1
	return {
		frames,
		timeouts,
		cancelledFrames,
		clearedTimeouts,
		requestAnimationFrame: (cb: (t: number) => void): number => { const id = nextId++; frames.set(id, cb); return id },
		cancelAnimationFrame: (id: number): void => { cancelledFrames.push(id); frames.delete(id) },
		setTimeout: (cb: () => void, _ms: number): number => { const id = nextId++; timeouts.set(id, cb); return id },
		clearTimeout: (id: number): void => { clearedTimeouts.push(id); timeouts.delete(id) },
		flushFrame: (t = 16): void => { const cbs = [...frames.values()]; frames.clear(); for (const cb of cbs) cb(t) },
		flushTimeouts: (): void => { const cbs = [...timeouts.values()]; timeouts.clear(); for (const cb of cbs) cb() },
	}
}

describe('popout move rebinding (§8 R3①/③)', () => {
	test('moveLeafToPopout-style ownerDocument swap re-arms rAF and the second chain on the NEW window', async () => {
		const winA = makeFakeWindow()
		const winB = makeFakeWindow()
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const view = new TestTimerView({} as any, makeCtx(engine, settings))
		openViews.push(view)
		;(view.contentEl as any).ownerDocument = { defaultView: winA }
		await view.onOpen() // second chain parked on window A
		engine.startFocus({}) // structure event → frame loop armed on A
		expect(winA.frames.size).toBe(1)
		expect(winA.timeouts.size).toBe(1)
		// Obsidian moves the leaf to a popout: SAME view instance, no skeleton
		// rebuild — contentEl is adopted into the popout document
		;(view.contentEl as any).ownerDocument = { defaultView: winB }
		engine.registerInterruption() // any structure dispatch detects the swap
		// the old window's pending handles are canceled ON THEIR ISSUING WINDOW
		// (ids are only valid in the window that produced them)
		expect(winA.cancelledFrames.length).toBe(1)
		expect(winA.clearedTimeouts.length).toBe(1)
		expect(winA.frames.size).toBe(0)
		expect(winA.timeouts.size).toBe(0)
		// both cadences re-armed on the popout window
		expect(winB.frames.size).toBe(1)
		expect(winB.timeouts.size).toBe(1)
		// the new loop actually fires and self-schedules on B, never on A
		winB.flushFrame(16)
		expect(winB.frames.size).toBe(1)
		expect(winA.frames.size).toBe(0)
		// the second chain fires from B and reschedules on B
		winB.flushTimeouts()
		expect(winB.timeouts.size).toBe(1)
		expect(winA.timeouts.size).toBe(0)
		// moving back rebinds again (repeated moves stay correct)
		;(view.contentEl as any).ownerDocument = { defaultView: winA }
		engine.registerInterruption()
		expect(winB.cancelledFrames.length).toBe(1)
		expect(winA.frames.size).toBe(1)
		await view.onClose()
		expect(winA.frames.size).toBe(0)
		expect(winA.timeouts.size).toBe(0)
		expect(winB.frames.size).toBe(0)
		expect(winB.timeouts.size).toBe(0)
	})
})

// ---- per-second purity + discrete engine events ----

describe('per-second path is time-cadence only (T6 hybrid seam retired)', () => {
	test('the second chain routes tickSecond, never dispatchStructure; digits flip and nodes survive', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const view = await mountView(engine, settings)
		engine.startFocus({ title: 't' }) // engine event → immediate structure dispatch
		const counts = spyOnDispatcher(view)
		const buttons = findOne(view.contentEl, 'at-buttons')
		const pause = buttons.children[0]
		expect(pause.text).toBe('Pause')
		const apples = findOne(view.contentEl, 'at-apples')
		const appleNodes = [...apples.children]
		const clock = findOne(view.contentEl, 'at-clock')
		expect(clock.text).toBe('25:00')
		expect(rafQueue.size).toBe(1) // running → the frame loop is armed
		await vi.advanceTimersByTimeAsync(1000)
		expect(counts.second).toBeGreaterThanOrEqual(1)
		expect(counts.structure).toBe(0) // NO structure dispatch on the second chain
		expect(clock.text).toBe('24:59')
		expect(buttons.children[0]).toBe(pause)
		appleNodes.forEach((node, i) => expect(apples.children[i]).toBe(node))
		// a discrete engine event still dispatches structure immediately
		engine.pause()
		expect(counts.structure).toBe(1)
		expect(buttons.children[0].text).toBe('Resume')
		await view.onClose()
		expect(rafQueue.size).toBe(0) // no rAF survives the view (R3)
		expect(vi.getTimerCount()).toBe(0) // no second-chain timeout survives either
	})

	test('a waiting duration edit reaches the digits through the engine event', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
		const engine = new TimerEngine(CONFIG)
		const settings = makeSettings()
		const view = await mountView(engine, settings)
		const counts = spyOnDispatcher(view)
		expect(findOne(view.contentEl, 'at-clock').text).toBe('25:00')
		engine.editPendingDuration(30 * 60_000) // emits duration-edited
		expect(counts.structure).toBe(1)
		expect(findOne(view.contentEl, 'at-clock').text).toBe('30:00')
	})
})
