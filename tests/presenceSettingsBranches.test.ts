import { describe, expect, test, vi } from 'vitest'
import { App, ButtonComponent, Setting } from 'obsidian'
import { AppleTimerSettingTab, DEFAULT_SETTINGS, type SettingsHost } from '../src/settings'

// capture ConfirmModal instances so tests can fire the yes callback
vi.mock('../src/ui/confirmModal', () => ({
	ConfirmModal: class {
		static last: any = null
		text: string; labels: any; onYes: () => void; onNo: () => void
		constructor(_app: any, text: string, labels: any, onYes: () => void, onNo: () => void = () => {}) {
			this.text = text; this.labels = labels; this.onYes = onYes; this.onNo = onNo
			;(this.constructor as any).last = this
		}
		open(): void {}
	},
}))
import { ConfirmModal } from '../src/ui/confirmModal'

function makeTab(opts: { configured?: boolean; owner?: boolean; members?: Array<{ personId: string; name: string }>; seats?: { seats: Array<{ seatId: string; personId: string | null; revoked: boolean }> } } = {}) {
	const settings = structuredClone(DEFAULT_SETTINGS)
	if (opts.configured) { settings.relayUrl = 'http://relay:8787'; settings.roomToken = 'tok'; settings.roomKey = 'k'; settings.seatId = 's'; settings.seatSecret = 'ss'; settings.seatTicket = '1.m' }
	if (opts.owner) settings.ownerToken = 'owner'
	const spies = {
		createRoomFlow: vi.fn(async () => {}), joinRoomFlow: vi.fn(async () => {}),
		copyInviteString: vi.fn(async () => 'invite'), rebuildRoomFlow: vi.fn(async () => {}), leaveRoom: vi.fn(async () => {}),
		kickMember: vi.fn(async () => {}), revokeSeat: vi.fn(async () => {}),
	}
	const host = {
		settings, saveSettings: vi.fn(async () => {}),
		getPresenceMembers: () => opts.members ?? [],
		getRoomSeats: () => opts.seats ?? { seats: [] },
		isOwner: () => settings.ownerToken !== '',
		...spies,
	} as unknown as SettingsHost
	const tab = new AppleTimerSettingTab(new App(), host)
	return { tab, host, settings, spies }
}

function rows(tab: AppleTimerSettingTab): any[] {
	return tab.getSettingDefinitions().flatMap((d: any) => (d.type === 'group' ? (d.items ?? []) : [d]))
}
function buttons(setting: any): any[] { return setting.components.filter((c: any) => c instanceof ButtonComponent) }
function renderRow(tab: AppleTimerSettingTab, name: string): any {
	const def = rows(tab).find((d: any) => d.name === name)
	const setting = new Setting({} as any)
	def.render(setting, {} as any)
	return setting
}

describe('Presence create/join/card branches', () => {
	test('unconfigured shows Create a room + Join a room, no flat token/key rows', () => {
		const { tab } = makeTab()
		const names = rows(tab).map((d: any) => d.name)
		expect(names).toContain('Create a room')
		expect(names).toContain('Join a room')
		expect(names).not.toContain('Room token')
		expect(names).not.toContain('Room key')
		expect(names).not.toContain('Room')
	})
	test('Create a room button calls createRoomFlow; Join a room calls joinRoomFlow', async () => {
		const { tab, spies } = makeTab()
		const create = buttons(renderRow(tab, 'Create a room')).find((b) => b.buttonText === 'Create a room')
		await create.clickCb()
		expect(spies.createRoomFlow).toHaveBeenCalled()
		const join = buttons(renderRow(tab, 'Join a room')).find((b) => b.buttonText === 'Join a room')
		await join.clickCb()
		expect(spies.joinRoomFlow).toHaveBeenCalled()
	})
	test('configured owner card has Copy invite string / Rebuild room / Leave room', () => {
		const { tab } = makeTab({ configured: true, owner: true })
		const labels = buttons(renderRow(tab, 'Room')).map((b) => b.buttonText)
		expect(labels).toContain('Copy invite string')
		expect(labels).toContain('Rebuild room')
		expect(labels).toContain('Leave room')
	})
	test('configured non-member card hides owner-only actions', () => {
		const { tab } = makeTab({ configured: true, owner: false })
		const labels = buttons(renderRow(tab, 'Room')).map((b) => b.buttonText)
		expect(labels).not.toContain('Copy invite string')
		expect(labels).not.toContain('Rebuild room')
		expect(labels).toContain('Leave room')
	})
	test('card actions call their host methods', async () => {
		const { tab, spies } = makeTab({ configured: true, owner: true })
		const bs = buttons(renderRow(tab, 'Room'))
		await bs.find((b) => b.buttonText === 'Copy invite string').clickCb()
		expect(spies.copyInviteString).toHaveBeenCalled()
		await bs.find((b) => b.buttonText === 'Rebuild room').clickCb()
		expect(spies.rebuildRoomFlow).toHaveBeenCalled()
		await bs.find((b) => b.buttonText === 'Leave room').clickCb()
		expect(spies.leaveRoom).toHaveBeenCalled()
	})
})

describe('member X semantics: owner kicks, non-owner forgets', () => {
	test('owner X confirms then kicks the member', async () => {
		const { tab, spies, settings } = makeTab({ configured: true, owner: true, members: [{ personId: 'p-abcd', name: 'Alice' }] })
		settings.knownContacts['p-abcd'] = 'Alice'
		const x = buttons(renderRow(tab, 'Alice')).find((b) => b.icon === 'x')
		expect(x).toBeTruthy()
		await x.clickCb()
		const modal = (ConfirmModal as any).last
		expect(modal.text).toContain('7 days')
		expect(modal.text).not.toMatch(/ban/i)
		modal.onYes()
		expect(spies.kickMember).toHaveBeenCalledWith('p-abcd')
	})
	test('non-owner X forgets the contact locally (no kick)', async () => {
		const { tab, spies, settings } = makeTab({ configured: true, owner: false, members: [{ personId: 'p-abcd', name: 'Alice' }] })
		settings.knownContacts['p-abcd'] = 'Alice'
		const x = buttons(renderRow(tab, 'Alice')).find((b) => b.icon === 'x')
		await x.clickCb()
		;(ConfirmModal as any).last.onYes()
		expect(spies.kickMember).not.toHaveBeenCalled()
		expect(settings.knownContacts['p-abcd']).toBeUndefined()
	})
})

describe('owner roster rows (unbound seats only, no ban rows)', () => {
	test('unbound seat row revokes; no Banned row or Allow again button anywhere', async () => {
		// legacy bans in a stale host cache must not resurrect ban rows (model B)
		const seats = { seats: [{ seatId: 'seatabcd', personId: null, revoked: false }], bans: ['banwxyz'] } as any
		const { tab, spies } = makeTab({ configured: true, owner: true, seats })
		const names = rows(tab).map((d: any) => d.name)
		expect(names.some((n: string) => n.startsWith('Unbound seat'))).toBe(true)
		expect(names.some((n: string) => n.startsWith('Banned'))).toBe(false)
		const unboundName = names.find((n: string) => n.startsWith('Unbound seat'))
		const x = buttons(renderRow(tab, unboundName)).find((b) => b.icon === 'x')
		await x.clickCb()
		;(ConfirmModal as any).last.onYes()
		expect(spies.revokeSeat).toHaveBeenCalledWith('seatabcd')
		for (const d of rows(tab)) {
			if (typeof d.render !== 'function') continue
			const setting = new Setting({} as any)
			d.render(setting, {} as any)
			expect(buttons(setting).some((b) => b.buttonText === 'Allow again')).toBe(false)
		}
	})
	test('non-owner sees no roster admin rows', () => {
		const seats = { seats: [{ seatId: 'seatabcd', personId: null, revoked: false }] }
		const { tab } = makeTab({ configured: true, owner: false, seats })
		const names = rows(tab).map((d: any) => d.name)
		expect(names.some((n: string) => n.startsWith('Unbound seat'))).toBe(false)
		expect(names.some((n: string) => n.startsWith('Banned'))).toBe(false)
	})
})

describe('member button row slimmed', () => {
	test('only Test connection remains; no Copy/Paste button (join is the Join a room entry); aliases keep pairing', () => {
		const { tab } = makeTab({ configured: true })
		const pairing = rows(tab).find((d: any) => d.aliases)
		expect(pairing.aliases).toContain('pairing')
		const setting = new Setting({} as any)
		pairing.render(setting, {} as any)
		const labels = buttons(setting).map((b) => b.buttonText)
		expect(labels).toEqual(['Test connection'])
	})
	test('unconfigured button row also only Test connection', () => {
		const { tab } = makeTab()
		const pairing = rows(tab).find((d: any) => d.aliases)
		const setting = new Setting({} as any)
		pairing.render(setting, {} as any)
		expect(buttons(setting).map((b) => b.buttonText)).toEqual(['Test connection'])
	})
})