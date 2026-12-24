/**
 * seat-store.mjs — small-file persistence adapter for the seat registry
 * (room-ux design 2026-12-24 §6.3). Zero npm dependencies (node:fs only).
 *
 * Implements the registry's storage seam { load(), save(state) }. The self-hosted
 * adapter is a single JSON file written atomically (temp + rename); the paid tier
 * swaps in a SQLite/Postgres adapter behind the same interface (not implemented here).
 *
 * Content redline: the file holds ONLY pseudonymous seatId, secretHash, personId
 * and revoked — never names, content, or timing statistics. Unknown fields on a
 * seat record are stripped on save so a future caller cannot leak content.
 * Kick model B (2026-12-24): no ban list. Legacy model-A files may carry a bans
 * array — it is ignored on load and disappears on the next save.
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'

const EMPTY = { seats: [] }

function cleanSeat(s) {
	return {
		seatId: s.seatId,
		secretHash: s.secretHash,
		personId: s.personId ?? null,
		revoked: !!s.revoked,
	}
}

/** a seat element must be a plain object with string seatId + secretHash; anything else is corrupt */
function isValidSeat(s) {
	return typeof s === 'object' && s !== null && !Array.isArray(s)
		&& typeof s.seatId === 'string' && s.seatId !== ''
		&& typeof s.secretHash === 'string' && s.secretHash !== ''
}

export function fileSeatStore(path) {
	return {
		load() {
			if (!existsSync(path)) return { seats: [] }
			let raw
			try {
				raw = JSON.parse(readFileSync(path, 'utf8'))
			} catch {
				console.warn(`apple-presence-relay: seat file ${path} is corrupt — starting with an empty roster (kicked members may need re-kicking)`)
				return EMPTY
			}
			// legacy model-A files may carry a bans array — ignored (model B has no bans)
			if (!raw || !Array.isArray(raw.seats)) {
				console.warn(`apple-presence-relay: seat file ${path} has an unexpected shape — starting with an empty roster`)
				return EMPTY
			}
			// a single bad element means the file is corrupt: degrade the WHOLE roster to
			// empty + warn rather than crash the process at startup (spec §6.3/§10.3)
			if (!raw.seats.every(isValidSeat)) {
				console.warn(`apple-presence-relay: seat file ${path} has a malformed seat entry — starting with an empty roster (kicked members may need re-kicking)`)
				return EMPTY
			}
			return { seats: raw.seats.map(cleanSeat) }
		},
		save(state) {
			const clean = { seats: (state.seats ?? []).map(cleanSeat) }
			mkdirSync(dirname(path), { recursive: true })
			// atomic: write a sibling temp file then rename over the target — a crash
			// mid-write never leaves a half-written roster (corrupt degradation is the backstop)
			const tmp = `${path}.tmp-${process.pid}`
			writeFileSync(tmp, JSON.stringify(clean), { mode: 0o600 })
			renameSync(tmp, path)
		},
	}
}