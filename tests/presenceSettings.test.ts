import { describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS, resetToDefaults, type Settings } from '../src/settings'

describe('presence settings defaults (design §10)', () => {
	test('all presence fields ship with the specified defaults', () => {
		expect(DEFAULT_SETTINGS).toMatchObject({
			enablePresence: false,
			relayUrl: '',
			roomToken: '',
			presenceName: '',
			broadcastMyPresence: true,
			watchPeers: true,
			pollIntervalSec: 3,
			shareTitleWith: {},
			knownContacts: {},
			shareRecordsWith: {},
			copyPeerLogFrom: {},
		})
	})
	test('roomKey defaults empty and survives factory reset (E2E design §6.4)', () => {
		expect(DEFAULT_SETTINGS.roomKey).toBe('')
		const reset = resetToDefaults({ ...DEFAULT_SETTINGS, roomKey: 'k', relayUrl: 'u', roomToken: 't' })
		expect(reset.roomKey).toBe('k')
		expect(reset.relayUrl).toBe('u')
		expect(reset.roomToken).toBe('t')
	})
	test('seat + owner fields default empty and survive factory reset (room-ux spec §6.1)', () => {
		expect(DEFAULT_SETTINGS.ownerToken).toBe('')
		expect(DEFAULT_SETTINGS.seatId).toBe('')
		expect(DEFAULT_SETTINGS.seatSecret).toBe('')
		expect(DEFAULT_SETTINGS.seatTicket).toBe('')
		const current = { ...DEFAULT_SETTINGS, ownerToken: 'o', seatId: 's', seatSecret: 'ss', seatTicket: '1.m' }
		const reset = resetToDefaults(current)
		expect(reset.ownerToken).toBe('o')
		expect(reset.seatId).toBe('s')
		expect(reset.seatSecret).toBe('ss')
		expect(reset.seatTicket).toBe('1.m')
	})
})

describe('record settings deep-copy guard (applied in main.ts onload, Task 8)', () => {
	test('Object.assign shares record references — the deep copy must break the sharing', () => {
		// this is exactly what onload does: shallow-merge defaults, then re-copy
		// the record fields so writes never land on DEFAULT_SETTINGS itself
		const merged: Settings = Object.assign({}, DEFAULT_SETTINGS, {})
		merged.shareTitleWith = { ...merged.shareTitleWith }
		merged.knownContacts = { ...merged.knownContacts }
		merged.shareRecordsWith = { ...merged.shareRecordsWith }
		merged.copyPeerLogFrom = { ...merged.copyPeerLogFrom }

		merged.shareTitleWith['peer1'] = true
		merged.knownContacts['peer1'] = 'Alice'
		merged.shareRecordsWith['peer1'] = true
		merged.copyPeerLogFrom['peer1'] = true

		expect(DEFAULT_SETTINGS.shareTitleWith).toEqual({})
		expect(DEFAULT_SETTINGS.knownContacts).toEqual({})
		expect(DEFAULT_SETTINGS.shareRecordsWith).toEqual({})
		expect(DEFAULT_SETTINGS.copyPeerLogFrom).toEqual({})
	})

	test('without the deep copy the pollution WOULD happen (documents the hazard)', () => {
		const merged: Settings = Object.assign({}, DEFAULT_SETTINGS, {})
		// no re-copy here: merged.shareTitleWith IS DEFAULT_SETTINGS.shareTitleWith
		expect(merged.shareTitleWith).toBe(DEFAULT_SETTINGS.shareTitleWith)
	})
})

describe('sync-focus settings (design 2026-12-18 §6.13)', () => {
	test('receiveInvites ships enabled by default', () => {
		expect(DEFAULT_SETTINGS.receiveInvites).toBe(true)
	})

	test('factory reset restores receiveInvites (behavior setting, not pairing data)', async () => {
		const { resetToDefaults } = await import('../src/settings')
		const current: Settings = { ...DEFAULT_SETTINGS, receiveInvites: false, presenceName: 'keep-me' }
		const reset = resetToDefaults(current)
		expect(reset.receiveInvites).toBe(true)
		expect(reset.presenceName).toBe('keep-me')
	})
})
