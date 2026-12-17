import { beforeEach, describe, expect, test, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/settings'
import { createWrapUpComponent } from '../src/ui/panel/structure'
import { findAll, findOne, makePanelEl, makePanelState } from './panelDomStub'

const enter = { key: 'Enter', isComposing: false, keyCode: 13, preventDefault: () => {} }
const escape = { key: 'Escape', isComposing: false, keyCode: 27, preventDefault: () => {} }
const imeEnter = { key: 'Enter', isComposing: true, keyCode: 229, preventDefault: () => {} }

describe('wrap-up note component (design 2026-12-17 §7.2)', () => {
	let host: any
	let comp: any
	// standalone mocks (not object properties) so expect() never detaches a method
	let submitMock: ReturnType<typeof vi.fn>
	let dismissMock: ReturnType<typeof vi.fn>

	beforeEach(() => {
		host = makePanelEl('div')
		submitMock = vi.fn()
		dismissMock = vi.fn()
		const ctx = {
			engine: {} as any,
			getSettings: () => DEFAULT_SETTINGS,
			interaction: {} as any,
			submitWrapUp: submitMock,
			dismissWrapUp: dismissMock,
		}
		comp = createWrapUpComponent()
		comp.mount(host, ctx)
	})

	const row = () => findOne(host, 'at-wrapup-row')
	const input = () => findOne(host, 'at-wrapup-input')
	const open = () => comp.onStructure(makePanelState({ wrapUpPending: true, phase: 'shortBreak' }))
	const keydown = (e: any) => input().listeners.keydown[0](e)

	test('row hidden at mount; opens on wrapUpPending in break phase', () => {
		expect(row().classes.has('at-wrapup-open')).toBe(false)
		open()
		expect(row().classes.has('at-wrapup-open')).toBe(true)
	})
	test('closes and clears input when pending drops', () => {
		open()
		input().value = '半句'
		comp.onStructure(makePanelState({ wrapUpPending: false, phase: 'shortBreak' }))
		expect(row().classes.has('at-wrapup-open')).toBe(false)
		expect(input().value).toBe('')
	})
	test('defensive hide during focus phase even if pending', () => {
		comp.onStructure(makePanelState({ wrapUpPending: true, phase: 'focus' }))
		expect(row().classes.has('at-wrapup-open')).toBe(false)
	})
	test('input value survives repeated structure dispatches while open', () => {
		open()
		input().value = '打字中'
		open()
		expect(input().value).toBe('打字中')
	})
	test('Enter with text submits; empty Enter and Esc dismiss', () => {
		open()
		input().value = '句子'
		keydown(enter)
		expect(submitMock).toHaveBeenCalledWith('句子')
		input().value = ''
		keydown(enter)
		expect(dismissMock).toHaveBeenCalledTimes(1)
		keydown(escape)
		expect(dismissMock).toHaveBeenCalledTimes(2)
	})
	test('IME composition keys never act', () => {
		open()
		input().value = '句子'
		keydown(imeEnter)
		keydown({ key: 'Enter', isComposing: false, keyCode: 229, preventDefault: () => {} })
		expect(submitMock).not.toHaveBeenCalled()
		expect(dismissMock).not.toHaveBeenCalled()
	})
	test('Save button submits, Skip button dismisses', () => {
		open()
		input().value = '按钮提交'
		const btns = findAll(host, 'at-wrapup-btn')
		const save = btns.find((b: any) => b.text === 'Save')
		const skip = btns.find((b: any) => b.text === 'Skip')
		save.listeners.click[0]()
		expect(submitMock).toHaveBeenCalledWith('按钮提交')
		skip.listeners.click[0]()
		expect(dismissMock).toHaveBeenCalledTimes(1)
	})
	test('never auto-focuses the input', () => {
		const focusMock = vi.fn()
		input().focus = focusMock
		open()
		expect(focusMock).not.toHaveBeenCalled()
	})
	test('empty Save dismisses instead of submitting (no misleading notice)', () => {
		open()
		input().value = ''
		const save = findAll(host, 'at-wrapup-btn').find((b: any) => b.text === 'Save')
		save.listeners.click[0]()
		expect(submitMock).not.toHaveBeenCalled()
		expect(dismissMock).toHaveBeenCalledTimes(1)
	})
	test('submit keeps input text until the window closes (IO-failure retry-safe)', () => {
		open()
		input().value = '句子'
		const save = findAll(host, 'at-wrapup-btn').find((b: any) => b.text === 'Save')
		save.listeners.click[0]()
		expect(submitMock).toHaveBeenCalledWith('句子')
		expect(input().value).toBe('句子')
		comp.onStructure(makePanelState({ wrapUpPending: false, phase: 'shortBreak' }))
		expect(input().value).toBe('')
	})
})