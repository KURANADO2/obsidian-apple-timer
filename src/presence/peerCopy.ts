import { sanitizeTitle } from '../records/format'
import type { SessionKind, SessionRecord } from '../types'
import type { SettledRecordWire } from './protocol'

/**
 * Peer record copy planner — pure logic, zero obsidian imports, zero Date.now().
 * Decides WHICH settled records observed in the room become rows in my log
 * file (design §5.4). Every gate is explicit; a record that misses any gate is
 * silently skipped and — crucially — never consumes a dedup key, so re-enabling
 * a switch later can still pick the record up while it rides the wire.
 */

export interface CopyCandidate {
	personId: string
	/** display name as seen on the wire — the author fallback */
	name: string
	/** slot age via slotAgeMs (relay-clock based, skew-immune, design §5.4.6) */
	ageMs: number
	recs: SettledRecordWire[]
}

export interface CopyPlanInput {
	candidates: CopyCandidate[]
	copyPeerLogFrom: Record<string, boolean>
	/** my enableLogging — off means no rows may land and no keys burn */
	loggingEnabled: boolean
	windowMs: number
	copiedKeys: readonly string[]
}

export interface CopyPlan {
	records: SessionRecord[]
	newKeys: string[]
}

/** dedup key: person + settlement start + kind (design §5.4.3) */
export function copyKey(personId: string, startMs: number, kind: SessionKind): string {
	return `${personId}.${startMs}.${kind}`
}

/**
 * same defusing as sanitizeTitle plus newline flattening: a forged `)` or a
 * line break in a peer string must never terminate the inline field or split
 * the row (design §5.4.7)
 */
function sanitizePeerText(text: string): string {
	return sanitizeTitle(text).replace(/[\r\n]+/g, ' ').trim()
}

export function planCopies(input: CopyPlanInput): CopyPlan {
	const plan: CopyPlan = { records: [], newKeys: [] }
	if (!input.loggingEnabled) return plan
	const known = new Set(input.copiedKeys)

	for (const cand of input.candidates) {
		if (input.copyPeerLogFrom[cand.personId] !== true) continue
		if (cand.ageMs > input.windowMs) continue
		for (const rec of cand.recs) {
			const key = copyKey(cand.personId, rec.startMs, rec.kind)
			if (known.has(key)) continue
			known.add(key)
			plan.records.push({
				kind: rec.kind,
				title: rec.title !== undefined ? sanitizePeerText(rec.title) : '',
				startMs: rec.startMs,
				endMs: rec.endMs,
				durationMinutes: rec.durMin,
				status: rec.status,
				interruptions: rec.interruptions ?? 0,
				taskPath: null,
				taskBlockId: null,
				author: sanitizePeerText(rec.author !== undefined && rec.author !== '' ? rec.author : cand.name),
			})
			plan.newKeys.push(key)
		}
	}
	return plan
}

export interface CopyExecutor {
	write(r: SessionRecord): Promise<void>
	onWriteFail(r: SessionRecord, e: unknown): void
}

/**
 * Write a copy plan's records and maintain the dedup-key set (design §5.4.3,
 * review fix): keys are claimed SYNCHRONOUSLY before the first await, so an
 * overlapping re-plan (next room poll) can never duplicate a row; a failed
 * write releases its key so the record stays retryable while it rides the wire.
 */
export async function executePlan(plan: CopyPlan, keys: { get(): string[]; set(v: string[]): void }, exec: CopyExecutor): Promise<void> {
	keys.set([...keys.get(), ...plan.newKeys])
	for (let i = 0; i < plan.records.length; i++) {
		const record = plan.records[i]
		try {
			await exec.write(record)
		} catch (e) {
			exec.onWriteFail(record, e)
			const failed = plan.newKeys[i]
			keys.set(keys.get().filter((k) => k !== failed))
		}
	}
}

/**
 * bound the persisted key set: drop keys whose embedded startMs is older than
 * maxAgeMs, then keep at most `max` newest (design §5.4.3)
 */
export function pruneCopiedKeys(
	keys: readonly string[],
	nowMs: number,
	max = 500,
	maxAgeMs = 604_800_000
): string[] {
	const fresh = keys.filter((k) => {
		const startMs = Number(k.split('.')[1])
		return Number.isFinite(startMs) && nowMs - startMs <= maxAgeMs
	})
	if (fresh.length <= max) return fresh
	return fresh
		.map((k) => ({ k, t: Number(k.split('.')[1]) }))
		.sort((a, b) => b.t - a.t)
		.slice(0, max)
		.map((x) => x.k)
}
