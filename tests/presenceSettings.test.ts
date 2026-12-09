import { describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'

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
})

describe('record settings deep-copy guard (applied in main.ts onload, Task 8)', () => {
	test('Object.assign shares record references — the deep copy must break the sharing', () => {
		// this is exactly what onload does: shallow-merge defaults, then re-copy
		// the record fields so writes never land on DEFAULT_SETTINGS itself
		const merged = Object.assign({}, DEFAULT_SETTINGS, {}) as Settings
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
		const merged = Object.assign({}, DEFAULT_SETTINGS, {}) as Settings
		// no re-copy here: merged.shareTitleWith IS DEFAULT_SETTINGS.shareTitleWith
		expect(merged.shareTitleWith).toBe(DEFAULT_SETTINGS.shareTitleWith)
	})
})
