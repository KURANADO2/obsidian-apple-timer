/**
 * Per-slot boot/seq replay guard (design 2026-12-23 §6.1) — pure logic, zero
 * obsidian imports, zero clock. A ciphertext carries the sender's boot id
 * (random per PresenceClient instance, hot restarts included) and a seq that
 * increases within that instance. Same-boot seq regression/equality = replay
 * of a captured message → reject. A different boot = a new sender session →
 * accept and reset the watermark; the bounded cross-session replay boundary
 * is documented in spec §10.6 (freshness is not promised against an active
 * malicious relay). Instance state lives and dies with the PresenceClient.
 */
export class ReplayGuard {
	private last = new Map<string, { boot: string; seq: number }>()

	accept(slotId: string, boot: string, seq: number): boolean {
		const prev = this.last.get(slotId)
		if (prev !== undefined && prev.boot === boot && seq <= prev.seq) return false
		this.last.set(slotId, { boot, seq })
		return true
	}
}