/**
 * roomActions.ts — pure orchestration for the room-ux flows (design 2026-12-24
 * §6.6/§6.7). Zero obsidian imports: HTTP arrives through the PresenceHttp seam,
 * crypto through crypto.ts, so the probe matrix and invite construction are
 * vitest-testable. main.ts supplies the IO glue (modals, clipboard, Notices).
 */
import { probeVerdict, formatPairingStringV2, type ProbeVerdict } from './protocol'
import { generateSeat, computeTicket } from './crypto'
import type { PresenceHttp, SeatCredentials } from './client'
import type { Settings } from '../settings'

/** the three seat headers added to every authenticated room request (spec §6.2) */
export function seatHeaders(seat: SeatCredentials): Record<string, string> {
	return { 'X-Seat-Id': seat.seatId, 'X-Seat-Secret': seat.seatSecret, 'X-Seat-Ticket': seat.ticket }
}

/**
 * probe matrix (spec §6.6, decision 6): admin/seats with the ownerToken first;
 * on 404 a bare v2 room GET (roomToken, no seat) distinguishes a no-seat old v2
 * relay (200) from a new relay with a wrong ownerToken (403); on 404 a v1 GET
 * distinguishes a pre-E2E relay (200) from a wrong token/address. 0 = timeout.
 */
export async function probeRelay(http: PresenceHttp, baseUrl: string, roomToken: string, ownerToken: string): Promise<ProbeVerdict> {
	const base = baseUrl.replace(/\/+$/, '')
	const admin = await http.get(`${base}/apple-presence/v2/admin/seats`, ownerToken)
	if (admin.status === 200 || admin.status === 0) return probeVerdict({ adminSeats: admin.status, bareV2: 0, v1: 0 })
	const bareV2 = await http.get(`${base}/apple-presence/v2/room`, roomToken)
	if (bareV2.status === 200 || bareV2.status === 403 || bareV2.status === 0) {
		return probeVerdict({ adminSeats: admin.status, bareV2: bareV2.status, v1: 0 })
	}
	const v1 = await http.get(`${base}/apple-presence/v1/room`, roomToken)
	return probeVerdict({ adminSeats: admin.status, bareV2: bareV2.status, v1: v1.status })
}

/**
 * construct one per-person invite (spec §6.1): a fresh seat + an owner-signed
 * ticket, packed into the v2 invite string. The ownerToken signs the ticket but
 * NEVER rides the invite — only the owner's setup string S carries it.
 */
export async function makeSeatInvite(
	ownerToken: string,
	roomKey: string,
	base: { url: string; token: string; personId: string; name: string },
	issuedAtMs: number,
): Promise<{ invite: string; seat: SeatCredentials }> {
	const { seatId, seatSecret } = generateSeat()
	const ticket = await computeTicket(ownerToken, seatId, seatSecret, issuedAtMs)
	const invite = formatPairingStringV2({ ...base, key: roomKey, seatId, seatSecret, ticket })
	return { invite, seat: { seatId, seatSecret, ticket } }
}

/**
 * admin kick (room-ux spec §6.5). Returns true ONLY on a 200 — the caller must not
 * mutate local state (forget contact / drop slots) on failure, or the owner would
 * believe a person is out while the relay never revoked them.
 */
export async function remoteKick(http: PresenceHttp, baseUrl: string, ownerToken: string, personId: string): Promise<boolean> {
	const base = baseUrl.replace(/\/+$/, '')
	const r = await http.post(`${base}/apple-presence/v2/admin/kick`, ownerToken, JSON.stringify({ personId }))
	return r.status === 200
}

/**
 * revoke every registered seat for a rebuild (room-ux spec §6.7). Returns true only
 * if the roster was fetched AND every non-revoked seat's revoke POST returned 200.
 * The caller must abort the rebuild on false — the confirmation promises ALL old
 * seats revoked, so proceeding after a partial failure would overclaim.
 */
export async function revokeAllSeats(http: PresenceHttp, baseUrl: string, ownerToken: string): Promise<boolean> {
	const base = baseUrl.replace(/\/+$/, '')
	const list = await http.get(`${base}/apple-presence/v2/admin/seats`, ownerToken)
	if (list.status !== 200) return false
	let seats: Array<{ seatId: string; revoked: boolean }>
	try {
		seats = (JSON.parse(list.body) as { seats?: Array<{ seatId: string; revoked: boolean }> }).seats ?? []
	} catch {
		return false
	}
	for (const s of seats) {
		if (s.revoked) continue
		const r = await http.post(`${base}/apple-presence/v2/admin/revoke`, ownerToken, JSON.stringify({ seatId: s.seatId }))
		if (r.status !== 200) return false
	}
	return true
}

/**
 * Clear the room configuration (room-ux: leaving or being removed means you are
 * out). With forgetContacts, also drop the room's contacts and every per-pair
 * sharing opt-in — a clean slate (user decision 2026-12-24: leave/kick forget the
 * room's people; rejoining via a fresh invite re-registers them). Without it,
 * contacts are kept (a credential-error disconnect is not a ban).
 */
export function clearRoomSettings(s: Settings, forgetContacts: boolean): void {
	s.relayUrl = ''
	s.roomToken = ''
	s.roomKey = ''
	s.ownerToken = ''
	s.seatId = ''
	s.seatSecret = ''
	s.seatTicket = ''
	if (forgetContacts) {
		s.knownContacts = {}
		s.shareTitleWith = {}
		s.shareRecordsWith = {}
		s.copyPeerLogFrom = {}
	}
}

/** verdict of an invite's seat credential, probed before joining (room-ux: avoid the
 *  conflicting "imported" then "removed" notices when pasting a revoked invite) */
export type InviteVerdict = 'ok' | 'revoked' | 'banned' | 'invalid' | 'unreachable' | 'bad-url'

/**
 * Probe the invite's seat with a room GET before applying any config. A revoked/
 * banned/invalid seat is reported up front so the join flow can refuse with one
 * accurate notice instead of optimistically importing and then failing on poll.
 */
export async function checkInviteSeat(http: PresenceHttp, url: string, token: string, seat: SeatCredentials): Promise<InviteVerdict> {
	const base = url.replace(/\/+$/, '')
	const r = await http.get(`${base}/apple-presence/v2/room`, token, seat)
	if (r.status === 200) return 'ok'
	if (r.status === 403) {
		let error: string | undefined
		try {
			error = (JSON.parse(r.body) as { error?: string }).error
		} catch {
			/* empty body */
		}
		if (error === 'revoked') return 'revoked'
		if (error === 'banned') return 'banned'
		return 'invalid'
	}
	if (r.status === 0) return 'unreachable'
	return 'bad-url'
}