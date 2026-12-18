import type { Phase } from '../types'
import type { ConnectionState, DeviceKind, InviteWire, RoomState, SettledRecordWire, TodayStatsWire } from './protocol'
import { interpolateRemaining, slotAgeMs, staleThresholdMs } from './protocol'

/**
 * Peer slot store — pure logic, zero obsidian imports, zero Date.now().
 * The relay's room response is the authority: every poll REPLACES the slot
 * list (a slot missing from the response was evicted or the relay restarted),
 * then slots are merged per person for the one-card-per-person UI (§9.5).
 */

export interface SlotEntry {
	slotId: string
	personId: string
	device: DeviceKind
	name: string
	phase: Phase
	running: boolean
	/** value at send time — interpolate with localArrivalMs before display */
	remainingMs: number
	cycleIndex: number
	today: TodayStatsWire
	title?: string
	task?: string
	/** settled records shared with me by this slot's person (design §5.1) */
	recs?: SettledRecordWire[]
	/** sync-focus public fields (design 2026-12-18 §7) — coordination metadata only */
	invite?: InviteWire
	joined?: string
	synced?: string
	/** relay clock: last POST the relay saw for this slot */
	seenAt: number
	/** relay clock: when the room response was generated */
	relayNow: number
	/** local clock: when the room response arrived here */
	localArrivalMs: number
}

export interface PersonView {
	personId: string
	name: string
	phase: Phase
	running: boolean
	/** already interpolated to the mergeByPerson `nowLocalMs` */
	remainingMs: number
	cycleIndex: number
	today: TodayStatsWire
	title?: string
	task?: string
	/** sync-focus fields of the display slot (design 2026-12-18 §8.5) */
	invite?: InviteWire
	joined?: string
	synced?: string
	/** non-stale slots of this person */
	activeDeviceCount: number
	stale: boolean
	/** age of the most recently seen slot — drives "last seen Xm ago" */
	lastSeenAgeMs: number
}

export interface PresencePanelState {
	connection: ConnectionState
	persons: PersonView[]
}

/**
 * Replace the slot list from a fresh room response. Defensive: a response
 * whose members are not an array leaves `prev` untouched (same reference).
 */
export function upsertSlots(prev: SlotEntry[], room: RoomState, localArrivalMs: number): SlotEntry[] {
	if (!room || !Array.isArray(room.members)) return prev
	return room.members.map((m) => ({
		slotId: m.id,
		personId: m.personId,
		device: m.device,
		name: m.presence.name,
		phase: m.presence.phase,
		running: m.presence.running,
		remainingMs: m.presence.remainingMs,
		cycleIndex: m.presence.cycleIndex,
		today: { ...m.presence.today },
		title: m.private?.title,
		task: m.private?.task,
		recs: m.private?.recs,
		invite: m.presence.invite,
		joined: m.presence.joined,
		synced: m.presence.synced,
		seenAt: m.seenAt,
		relayNow: room.relayNow,
		localArrivalMs,
	}))
}

/** display preference within one person's active slots (§9.4) */
function slotRank(s: { phase: Phase; running: boolean }): number {
	if (s.phase === 'focus' && s.running) return 4
	if ((s.phase === 'shortBreak' || s.phase === 'longBreak') && s.running) return 3
	if (!s.running && s.phase !== 'idle') return 2 // paused or break waiting to start
	return 1 // idle
}

interface AgedSlot {
	slot: SlotEntry
	age: number
}

/**
 * Merge slots into one card per person: exclude myself, pick the display slot
 * (all stale → most recent slot; else highest rank, ties by newest seenAt),
 * interpolate its countdown, and rank the persons for the panel list
 * (focusing > break > paused > idle > stale, ties alphabetical).
 */
export function mergeByPerson(
	slots: SlotEntry[],
	nowLocalMs: number,
	opts: { myPersonId: string; pollIntervalMs: number }
): PersonView[] {
	const threshold = staleThresholdMs(opts.pollIntervalMs)

	const groups = new Map<string, SlotEntry[]>()
	for (const slot of slots) {
		if (slot.personId === opts.myPersonId) continue
		const group = groups.get(slot.personId)
		if (group) group.push(slot)
		else groups.set(slot.personId, [slot])
	}

	const persons: PersonView[] = []
	for (const [personId, group] of groups) {
		const aged: AgedSlot[] = group.map((slot) => ({
			slot,
			age: slotAgeMs(slot.seenAt, slot.relayNow, slot.localArrivalMs, nowLocalMs),
		}))
		const lastSeenAgeMs = Math.min(...aged.map((x) => x.age))
		const active = aged.filter((x) => x.age <= threshold)
		const stale = active.length === 0

		const selected = stale
			? aged.reduce((a, b) => (b.slot.seenAt > a.slot.seenAt ? b : a))
			: active.reduce((a, b) => {
					const ra = slotRank(a.slot)
					const rb = slotRank(b.slot)
					if (ra !== rb) return rb > ra ? b : a
					return b.slot.seenAt > a.slot.seenAt ? b : a
				})

		// title/task are person-level authorizations: prefer the selected slot,
		// fall back to other ACTIVE slots (a stale device's data must not resurface)
		let title = selected.slot.title
		let task = selected.slot.task
		const needTitle = title === undefined || title === ''
		const needTask = task === undefined || task === ''
		if (needTitle || needTask) {
			const others = active
				.map((x) => x.slot)
				.filter((s) => s !== selected.slot)
				.sort((a, b) => b.seenAt - a.seenAt)
			if (needTitle) title = others.find((s) => s.title !== undefined && s.title !== '')?.title
			if (needTask) task = others.find((s) => s.task !== undefined && s.task !== '')?.task
		}

		const view: PersonView = {
			personId,
			name: selected.slot.name,
			phase: selected.slot.phase,
			running: selected.slot.running,
			remainingMs: interpolateRemaining(
				selected.slot,
				slotAgeMs(selected.slot.seenAt, selected.slot.relayNow, selected.slot.localArrivalMs, nowLocalMs)
			),
			cycleIndex: selected.slot.cycleIndex,
			today: { ...selected.slot.today },
			activeDeviceCount: active.length,
			stale,
			lastSeenAgeMs,
		}
		if (title !== undefined && title !== '') view.title = title
		if (task !== undefined && task !== '') view.task = task
		// sync-focus: display-slot passthrough (no cross-slot fallback — the
		// invite/joined/synced state belongs to the device the card represents)
		if (selected.slot.invite !== undefined) view.invite = selected.slot.invite
		if (selected.slot.joined !== undefined) view.joined = selected.slot.joined
		if (selected.slot.synced !== undefined) view.synced = selected.slot.synced
		persons.push(view)
	}

	return persons.sort((a, b) => {
		const ra = a.stale ? 0 : slotRank(a)
		const rb = b.stale ? 0 : slotRank(b)
		if (ra !== rb) return rb - ra
		return a.name.localeCompare(b.name)
	})
}

/**
 * Settings-roster freshness gate (2026-12-16 ghost-peer report): a data.json
 * reset regenerates presenceId, and the relay keeps the old identity's slot
 * for up to 24h — the never-pruned discovered map then showed undeletable
 * duplicate rows. A discovered peer stays visible iff at least one of its
 * slots is fresh, OR the user holds pairing state for that personId (contact
 * registration or any opt-in) so rows with sharing choices — and their reset
 * button — never vanish. Registered contacts bypass this gate entirely
 * (mergeMemberRoster always includes them).
 */
export function visibleDiscovered(
	discovered: Array<{ personId: string; name: string }>,
	slots: SlotEntry[],
	nowLocalMs: number,
	opts: { pollIntervalMs: number; statefulPersonIds: ReadonlySet<string> }
): Array<{ personId: string; name: string }> {
	const threshold = staleThresholdMs(opts.pollIntervalMs)
	const fresh = new Set<string>()
	for (const slot of slots) {
		if (slotAgeMs(slot.seenAt, slot.relayNow, slot.localArrivalMs, nowLocalMs) <= threshold) {
			fresh.add(slot.personId)
		}
	}
	return discovered.filter((d) => fresh.has(d.personId) || opts.statefulPersonIds.has(d.personId))
}
