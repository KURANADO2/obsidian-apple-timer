import { describe, expect, test, vi } from 'vitest'
import { App } from 'obsidian'
import { ConfirmModal, confirmAsync } from '../src/ui/confirmModal'

/** capture the ConfirmModal instance confirmAsync creates, without opening real UI */
function capture() {
	const spy = vi.spyOn(ConfirmModal.prototype, 'open').mockImplementation(() => {})
	// mock.instances[0] is the `this` of the first open() call — the modal confirmAsync created
	return { get: () => spy.mock.instances[0] as any, restore: () => spy.mockRestore() }
}

describe('confirmAsync (modal promise resolves on decision, not on open)', () => {
	test('resolves true when yes is chosen', async () => {
		const c = capture()
		const p = confirmAsync(new App(), 'msg', { yes: 'Y', no: 'N' })
		c.get().onYes()
		expect(await p).toBe(true)
		c.restore()
	})
	test('resolves false when no is chosen', async () => {
		const c = capture()
		const p = confirmAsync(new App(), 'msg', { yes: 'Y', no: 'N' })
		c.get().onNo()
		expect(await p).toBe(false)
		c.restore()
	})
	test('resolves false when dismissed without a choice (Esc/close) — never hangs', async () => {
		const c = capture()
		const p = confirmAsync(new App(), 'msg', { yes: 'Y', no: 'N' })
		c.get().onClose()
		expect(await p).toBe(false)
		c.restore()
	})
	test('resolution is idempotent: yes then close stays true', async () => {
		const c = capture()
		const p = confirmAsync(new App(), 'msg', { yes: 'Y', no: 'N' })
		c.get().onYes()
		c.get().onClose()
		expect(await p).toBe(true)
		c.restore()
	})
	test('real button order: close() fires BEFORE onYes() — yes must still win (live leave-room bug)', async () => {
		const c = capture()
		const p = confirmAsync(new App(), 'msg', { yes: 'Y', no: 'N' })
		// ConfirmModal's yes handler does this.close() then this.onYes()
		c.get().onClose()
		c.get().onYes()
		expect(await p).toBe(true)
		c.restore()
	})
	test('real button order: close() before onNo() — no wins', async () => {
		const c = capture()
		const p = confirmAsync(new App(), 'msg', { yes: 'Y', no: 'N' })
		c.get().onClose()
		c.get().onNo()
		expect(await p).toBe(false)
		c.restore()
	})
	test('does NOT resolve before a decision (the leave-room refresh bug)', async () => {
		const c = capture()
		let resolved = false
		const p = confirmAsync(new App(), 'msg', { yes: 'Y', no: 'N' }).then((v) => { resolved = true; return v })
		await new Promise((r) => setTimeout(r, 0))
		expect(resolved).toBe(false) // opening the modal alone must not resolve it
		c.get().onYes()
		expect(await p).toBe(true)
		c.restore()
	})
})