/**
 * Task 6 wiring tests (design §8 R2): the three discrete structure entries
 * that replace the retired per-second full render — ① settings saves,
 * ② workspace anchor changes, ③ the midnight day rollover — plus the
 * per-second purity invariant (the aligned second chain routes tickSecond
 * ONLY; structure follows discrete events) and teardown hygiene (R3).
 *
 * Real TimerView + real components + real TimerEngine run against a LOCAL
 * rich DOM stub: the shared obsidian-stub makeStubEl lacks createSvg, class
 * tracking and remove(), which the ring/twig/peers components need. The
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

// ---- local rich DOM stub (identity + class + attribute tracking) ----

function makePanelEl(tag = 'div', opts: { cls?: string; text?: string } = {}): any {
	const el: any = {
		tag,
		cls: opts.cls ?? '',
		text: opts.text ?? '',
		textContent: '',
		value: '',
		style: {},
		attrs: {} as Record<string, string>,
		classes: new Set<string>((opts.cls ?? '').split(/\s+/).filter(Boolean)),
		children: [] as any[],
		parent: null as any,
		listeners: {} as Record<string, Array<(e?: any) => void>>,
		// null defaultView → the dispatcher seams fall back to the (shimmed)
		// global window, whose timers vitest fakes
		ownerDocument: { defaultView: null },
		setText(t: string) { el.text = t; return el },
		getText() { return el.text },
		setAttribute(k: string, v: any) { el.attrs[k] = String(v); return el },
		addClass(...cs: string[]) { for (const c of cs) el.classes.add(c); return el },
		removeClass(...cs: string[]) { for (const c of cs) el.classes.delete(c); return el },
		toggleClass(c: string, on: boolean) { if (on) el.classes.add(c); else el.classes.delete(c); return el },
		hasClass(c: string) { return el.classes.has(c) },
		empty() { for (const ch of el.children) ch.parent = null; el.children.length = 0; return el },
		appendChild(child: any) { if (child.parent) child.remove(); child.parent = el; el.children.push(child); return child },
		insertBefore(node: any, ref: any) {
			if (node.parent) node.remove()
			node.parent = el
			const i = ref ? el.children.indexOf(ref) : -1
			if (i < 0) el.children.push(node)
			else el.children.splice(i, 0, node)
			return node
		},
		remove() {
			if (!el.parent) return
			const i = el.parent.children.indexOf(el)
			if (i >= 0) el.parent.children.splice(i, 1)
			el.parent = null
		},
		addEventListener(type: string, fn: (e?: any) => void) { (el.listeners[type] ??= []).push(fn) },
		removeEventListener(type: string, fn: (e?: any) => void) {
			el.listeners[type] = (el.listeners[type] ?? []).filter((f: any) => f !== fn)
		},
		createEl(t: string, o?: { cls?: string; text?: string }) { return el.appendChild(makePanelEl(t, o)) },
		createDiv(o?: { cls?: string; text?: string }) { return el.createEl('div', o) },
		createSpan(o?: { cls?: string; text?: string }) { return el.createEl('span', o) },
		createSvg(t: string) { return el.appendChild(makePanelEl(t)) },
		getClientRects() { return [{ width: 300, height: 600 }] },
		focus() { /* no-op */ },
		classList: {
			add: (c: string) => el.classes.add(c),
			remove: (c: string) => el.classes.delete(c),
		},
	}
	Object.defineProperty(el, 'firstElementChild', { get: () => el.children[0] ?? null })
	Object.defineProperty(el, 'nextElementSibling', {
		get: () => {
			if (!el.parent) return null
			const i = el.parent.children.indexOf(el)
			return el.parent.children[i + 1] ?? null
		},
	})
	return el
}

// structure.ts (title) and orchardShared (mk) read the Obsidian activeDocument
// global; node has none. createElementNS feeds the same rich stub so the twig
// SVG builders run unmodified.
;(globalThis as any).activeDocument = {
	activeElement: null,
	createElementNS: (_ns: string, tag: string) => makePanelEl(tag),
}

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

function findAll(root: any, cls: string): any[] {
	const out: any[] = []
	const walk = (el: any): void => {
		if (el.classes?.has(cls)) out.push(el)
		for (const ch of el.children ?? []) walk(ch)
	}
	walk(root)
	return out
}

function findOne(root: any, cls: string): any {
	const all = findAll(root, cls)
	if (all.length !== 1) throw new Error(`expected exactly one .${cls}, found ${all.length}`)
	return all[0]
}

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
	p.recordIndex = { invalidateAll: () => {} }
	p.store = { readToday: async () => { counters.baselineReads++; return '' } }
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
