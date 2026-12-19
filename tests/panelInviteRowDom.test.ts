/**
 * Invite row DOM suite (sync-focus design 2026-12-18 §5.4) — drives the REAL
 * createInviteRowComponent against the shared rich DOM stub: five kinds build
 * the right text/buttons, onSecond patches ONLY the clock node, kind changes
 * rebuild, null leaves zero UI trace, clicks route to ctx.syncInviteAction.
 */
import { describe, expect, test } from 'vitest'
import { createInviteRowComponent } from '../src/ui/panel/inviteRow'
import type { PanelComponent } from '../src/ui/panel/types'
import type { InviteRowModel } from '../src/presence/invite'
import { countTextWrites, findAll, findOne, makePanelEl, makePanelState } from './panelDomStub'

function model(over: Partial<InviteRowModel> = {}): InviteRowModel {
	return {
		kind: 'offer',
		inviteId: 'p1-1',
		inviterName: 'Alice',
		remainingMs: 300_000,
		focusMs: 1_500_000,
		joinerCount: 0,
		participantCount: 0,
		canJoin: true,
		costWarningMs: null,
		costWarningKind: null,
		participantNames: [],
		releaseReason: null,
		joinedOnOtherDevice: false,
		...over,
	}
}

function textOf(el: any): string {
	return (el.text ?? '') + (el.children ?? []).map(textOf).join('')
}

function mountRow(): { comp: PanelComponent; host: any; actions: string[] } {
	const host = makePanelEl()
	const actions: string[] = []
	const comp = createInviteRowComponent()
	comp.mount(host, {
		syncInviteAction: (a: string) => actions.push(a),
		openInviteModal: () => actions.push('modal'),
	} as any)
	return { comp, host, actions }
}

const structure = (comp: PanelComponent, m: InviteRowModel | null): void => {
	comp.onStructure!(makePanelState({ syncInvite: m }))
}
const second = (comp: PanelComponent, m: InviteRowModel | null): void => {
	comp.onSecond!(makePanelState({ syncInvite: m }))
}

describe('invite row kinds', () => {
	test('null model → zero UI trace', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		structure(comp, null)
		expect(findAll(host, 'at-invite-row')).toHaveLength(0)
	})

	test('offer (idle receiver): invitation text, clock, Join + Ignore, no warning', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		const row = findOne(host, 'at-invite-row')
		expect(textOf(row)).toContain('Alice invites you to focus together')
		expect(findOne(host, 'at-invite-clock').text).toBe('05:00')
		const btns = findAll(host, 'at-invite-btn')
		expect(btns.map((b: any) => b.text)).toEqual(['Join', 'Ignore'])
		expect(btns[0].disabled).toBe(false)
		expect(textOf(row)).not.toContain('fallen')
	})

	test('offer (busy receiver): cost warning shows minutes left and fallen consequence', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ costWarningMs: 420_000 }))
		const text = textOf(findOne(host, 'at-invite-row'))
		expect(text).toContain('7m left')
		expect(text).toContain('fallen')
	})

	test('break receiver warning says skipped, never fallen (I4)', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ costWarningMs: 180_000, costWarningKind: 'break' }))
		const text = textOf(findOne(host, 'at-invite-row'))
		expect(text).toContain('3m left')
		expect(text).toContain('skipped')
		expect(text).not.toContain('fallen')
	})

	test('offer past start → Join disabled', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ canJoin: false, remainingMs: 0 }))
		expect(findAll(host, 'at-invite-btn')[0].disabled).toBe(true)
	})

	test('joined: countdown text + Leave', () => {
		const { comp, host, actions } = mountRow()
		structure(comp, model({ kind: 'joined' }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('Starting with Alice in')
		const btns = findAll(host, 'at-invite-btn')
		expect(btns.map((b: any) => b.text)).toEqual(['Leave'])
		btns[0].listeners.click[0]()
		expect(actions).toEqual(['leave'])
	})

	test('joined on another device: informational text, no buttons (Review Focus 4)', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ kind: 'joined', joinedOnOtherDevice: true }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('Joined on another device')
		expect(findAll(host, 'at-invite-btn')).toHaveLength(0)
	})

	test('host: countdown + joiner count + Cancel', () => {
		const { comp, host, actions } = mountRow()
		structure(comp, model({ kind: 'host', inviterName: '', joinerCount: 2 }))
		const text = textOf(findOne(host, 'at-invite-row'))
		expect(text).toContain('Focus together')
		expect(text).toContain('2 joined')
		const btns = findAll(host, 'at-invite-btn')
		expect(btns.map((b: any) => b.text)).toEqual(['Cancel'])
		btns[0].listeners.click[0]()
		expect(actions).toEqual(['cancel'])
	})

	test('synced: names of companions, no countdown, Leave to exit the group (UX 2)', () => {
		const { comp, host, actions } = mountRow()
		structure(comp, model({ kind: 'synced', participantNames: ['Alice'], participantCount: 2 }))
		const text = textOf(findOne(host, 'at-invite-row'))
		expect(text).toContain('Focusing with Alice')
		expect(findAll(host, 'at-invite-clock')).toHaveLength(0)
		const btns = findAll(host, 'at-invite-btn')
		expect(btns.map((b: any) => b.text)).toEqual(['Leave'])
		btns[0].listeners.click[0]()
		expect(actions).toEqual(['leave'])
	})
	test('synced: two names shown, rest as +N', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ kind: 'synced', participantNames: ['Alice', 'Bob', 'Carol'], participantCount: 4 }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('Focusing with Alice, Bob +1')
	})
	test('synced: no names propagated yet → plain fallback', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ kind: 'synced', participantNames: [], participantCount: 1 }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('Focusing together')
	})
	test('offer and host countdowns read "starts in" (UX 3)', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('starts in')
		structure(comp, model({ kind: 'host', inviterName: '', joinerCount: 1 }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('starts in')
	})

	test('released: reason text, no buttons', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ kind: 'released', releaseReason: 'inviter-left', inviterName: '' }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('Inviter left')
		expect(findAll(host, 'at-invite-btn')).toHaveLength(0)
	})

	test('released: revoked reads neutral, not "inviter left"', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ kind: 'released', releaseReason: 'revoked', inviterName: '' }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('Invite is no longer active')
	})

	test('released: unreachable names the network, not a departure', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ kind: 'released', releaseReason: 'unreachable', inviterName: '' }))
		expect(textOf(findOne(host, 'at-invite-row'))).toContain('Inviter unreachable — invite released')
	})

	test('Join and Ignore clicks route to ctx actions', () => {
		const { comp, host, actions } = mountRow()
		structure(comp, model())
		const btns = findAll(host, 'at-invite-btn')
		btns[0].listeners.click[0]()
		btns[1].listeners.click[0]()
		expect(actions).toEqual(['join', 'ignore'])
	})

	test('onSecond disables Join once canJoin flips (relay down at 00:00)', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		expect(findAll(host, 'at-invite-btn')[0].disabled).toBe(false)
		second(comp, model({ canJoin: false, remainingMs: 0 }))
		expect(findAll(host, 'at-invite-btn')[0].disabled).toBe(true)
	})
})

describe('invite row cadences', () => {
	test('onSecond patches ONLY the clock node — structure nodes keep identity', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		const row = findOne(host, 'at-invite-row')
		const kids = [...row.children]
		const clock = findOne(host, 'at-invite-clock')
		second(comp, model({ remainingMs: 299_000 }))
		expect(clock.text).toBe('04:59')
		expect(findOne(host, 'at-invite-row')).toBe(row)
		expect(row.children).toEqual(kids)
	})

	test('unchanged countdown costs zero text writes', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		const clock = findOne(host, 'at-invite-clock')
		const writes = countTextWrites(clock)
		second(comp, model())
		expect(writes()).toBe(0)
	})

	test('kind change rebuilds the row content', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		const before = findOne(host, 'at-invite-row').children[0]
		structure(comp, model({ kind: 'joined' }))
		expect(findOne(host, 'at-invite-row').children[0]).not.toBe(before)
	})

	test('dispose removes the row', () => {
		const { comp, host } = mountRow()
		structure(comp, model())
		comp.dispose()
		expect(findAll(host, 'at-invite-row')).toHaveLength(0)
	})
})
describe('synced row text for the host (names, no inviter name)', () => {
	test('host synced row lists joiner names, no dangling "with"', () => {
		const { comp, host } = mountRow()
		structure(comp, model({ kind: 'synced', inviterName: '', participantNames: ['Bob', 'Carol', 'Dan'], participantCount: 4 }))
		const text = textOf(findOne(host, 'at-invite-row'))
		expect(text).toContain('Focusing with Bob, Carol +1')
		expect(text).not.toContain('with  ')
		expect(findAll(host, 'at-invite-btn').map((b: any) => b.text)).toEqual(['Leave'])
	})
})
