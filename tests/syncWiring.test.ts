/**
 * main.ts sync-focus wiring tests (plan Review Focus #1/#4). The controller's
 * own behavior is pinned by tests/syncController.test.ts; these pin the SEAMS
 * that controller tests cannot see:
 *   W1 — onRoom ledger order: main upserts slots BEFORE ctrl.onRoom (a reversed
 *        order would let the guest read stale slots, offer one poll late)
 *   W2 — hot restart: after saveSettings the NEW PresenceClient's getSync still
 *        carries an in-flight commitment (a mis-wired closure would drop it)
 * Real AppleTimerPlugin shell (no onload), real startPresence/saveSettings;
 * PresenceClient is mocked only to capture its injected deps.
 */
import { describe, expect, test, vi } from 'vitest'
import { TimerEngine } from '../src/timer/engine'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import type { TimerConfig } from '../src/types'

const state = vi.hoisted(() => ({ captured: [] as any[] }))
vi.mock('../src/presence/client', () => ({
	PresenceClient: class {
		constructor(deps: any) { state.captured.push(deps) }
		start(): void {}
		stop(): void {}
		notifyEngineEvent(): void {}
		noteSettledRecord(): void {}
	},
}))

// imported after the mock so main.ts picks up the mocked PresenceClient
import AppleTimerPlugin from '../src/main'

const CONFIG: TimerConfig = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15,
	longBreakInterval: 4, autoStartBreak: false, autoStartFocus: false, author: 'test' }

function makeSettings(over: Partial<Settings> = {}): Settings {
	return { ...DEFAULT_SETTINGS, shareTitleWith: {}, shareRecordsWith: {}, copyPeerLogFrom: {}, knownContacts: {},
		enablePresence: true, broadcastMyPresence: true, watchPeers: true, receiveInvites: true,
		enableLogging: false, pollIntervalSec: 3, ...over }
}

function makeShell(settings: Settings) {
	const app = { workspace: { getLeavesOfType: () => [], on: () => ({}) } }
	const plugin = new AppleTimerPlugin(app as never, {} as never)
	const p = plugin as unknown as Record<string, any>
	p.app = app
	p.settings = settings
	p.engine = new TimerEngine(CONFIG)
	p.personId = 'me'
	p.deviceSuffix = 'dev1'
	p.presenceSlots = []
	p.statusBar = { update: () => {}, setVisible: () => {} }
	p.recordIndex = { invalidateAll: () => {}, getAllRecords: async () => [] }
	p.statsBlocks = { markDirty: () => {} }
	p.badges = { markDirty: () => {} }
	p.store = { readToday: async () => '', write: async () => {} }
	return { plugin, p }
}

function makeRoom() {
	return {
		relayNow: 1_000_000,
		members: [{
			id: 'peer-dev', personId: 'peer', device: 'desktop', seenAt: 1_000_000,
			presence: { name: 'Peer', phase: 'idle', running: false, remainingMs: 0, cycleIndex: 0, today: { count: 0, minutes: 0 } },
			private: {},
		}],
	}
}

describe('W1 onRoom ledger order (Review Focus #1)', () => {
	test('main upserts slots BEFORE ctrl.onRoom; relayNow passes through', () => {
		state.captured.length = 0
		const { p } = makeShell(makeSettings())
		p.startPresence() // real → constructs mocked PresenceClient, captures deps
		const deps = state.captured.at(-1)
		expect(deps).toBeDefined()
		let slotsAtCall = -1, relayNowArg = -1
		const orig = p.sync.onRoom.bind(p.sync)
		vi.spyOn(p.sync, 'onRoom').mockImplementation((rn: any) => {
			slotsAtCall = p.presenceSlots.length; relayNowArg = rn; orig(rn)
		})
		const room = makeRoom()
		deps.onRoom(room)
		expect(slotsAtCall).toBe(room.members.length) // upsert ran first
		expect(relayNowArg).toBe(room.relayNow)
	})
})

describe('W2 hot restart keeps in-flight commitment (Review Focus #4)', () => {
	test('after saveSettings the new client getSync still carries the host invite', async () => {
		state.captured.length = 0
		const { plugin, p } = makeShell(makeSettings())
		p.sync.hostInvite(60_000)
		const inviteId = p.sync.outbound().invite.id
		await plugin.saveSettings() // real → stopPresence/startPresence hot restart
		const deps = state.captured.at(-1)
		expect(deps).toBeDefined()
		expect(deps.getSync().invite).toBeDefined()
		expect(deps.getSync().invite.id).toBe(inviteId)
	})
})