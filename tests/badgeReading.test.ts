/**
 * A3 (P4 polish): readingPass must skip the TreeWalker for items whose text
 * cannot contain an estimate field — the literal '(est::' prefix is invariant
 * in EST_FIELD_RE (compact variant included). The walker's own code/pre
 * rejection stays authoritative when the pre-filter lets an item through.
 *
 * node env has no DOM: this file builds ONLY the surface readingPass touches
 * (test-local mini fakes; back-filling the shared stubs is a separate,
 * out-of-scope ledger item).
 */
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { readingPass } from '../src/ui/badgeReading'
import { MarkdownView } from './obsidian-stub'
import { makePanelEl } from './panelDomStub'
import type { BadgeModel } from '../src/records/badges'

;(globalThis as any).NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
;(globalThis as any).createSpan = (o?: { cls?: string; text?: string }) => makePanelEl('span', o)

/** shared spy: one createTreeWalker per li that reaches stripEstimateText */
const walkerSpy = vi.fn((root: any, _what: number, filter: any) => {
	const accepted = (root.textNodes as any[]).filter((n) => filter.acceptNode(n) === 1)
	let i = -1
	return {
		nextNode(): any { i++; return i < accepted.length ? accepted[i] : null },
		get currentNode(): any { return accepted[i] ?? null },
	}
})

function makeLi(line: number, text: string, opts: { inCode?: boolean } = {}): any {
	const textNode = {
		nodeValue: text,
		parentElement: { closest: (_sel: string) => (opts.inCode ? {} : null) },
	}
	const li: any = {
		dataset: { line: String(line) },
		textContent: text,
		textNodes: [textNode],
		children: [] as any[],
		classList: { toggle: vi.fn() },
		querySelector(sel: string) {
			if (sel === ':scope > .at-badge-task') return li.children.find((c: any) => c.cls === 'at-badge-task') ?? null
			return null // ':scope > ul' and anything else: absent
		},
		appendChild(c: any) { li.children.push(c); return c },
		ownerDocument: { createTreeWalker: walkerSpy },
	}
	return li
}

function makeApp(lis: any[], lines: string[]): any {
	const wrapper = {
		className: 'el-ul',
		querySelector: () => null, // '.markdown-embed'
		querySelectorAll: (sel: string) => (sel === 'li.task-list-item' || sel === 'li' ? lis : []),
	}
	const sizer = { closest: () => null, children: [wrapper] }
	const containerEl = {
		closest: () => null, // '.hover-popover'
		querySelectorAll: (sel: string) => (sel === '.markdown-preview-sizer' ? [sizer] : []),
	}
	const view = new MarkdownView({} as never)
	;(view as any).containerEl = containerEl
	;(view as any).getMode = () => 'preview'
	view.file = { path: 'A.md' }
	return {
		workspace: { getLeavesOfType: () => [{ view }] },
		metadataCache: { getFileCache: () => ({ sections: [{ type: 'list', position: { start: { line: 0 } } }] }) },
		vault: { cachedRead: async () => lines.join('\n') },
	}
}

const EMPTY_MODEL: BadgeModel = new Map()

beforeEach(() => { walkerSpy.mockClear() })

describe('readingPass estimate-strip pre-filter (A3)', () => {
	test('li without estimate text never creates a TreeWalker', async () => {
		const lis = [makeLi(0, '- [ ] task (est:: 2)'), makeLi(1, '- [ ] plain')]
		const app = makeApp(lis, ['- [ ] task (est:: 2)', '- [ ] plain'])
		await readingPass(app, EMPTY_MODEL, true, 'multiplier')
		expect(walkerSpy).toHaveBeenCalledTimes(1)
	})

	test('estimate text still stripped and badge unchanged', async () => {
		const lis = [makeLi(0, '- [ ] task (est:: 2)')]
		const app = makeApp(lis, ['- [ ] task (est:: 2)'])
		await readingPass(app, EMPTY_MODEL, true, 'multiplier')
		expect(lis[0].textNodes[0].nodeValue).toBe('- [ ] task')
		const badge = lis[0].children.find((c: any) => c.cls === 'at-badge-task')
		expect(badge?.textContent).toBe('🎯 2')
	})

	test('compact (est::2) variant still stripped', async () => {
		const lis = [makeLi(0, '- [ ] task (est::2)')]
		const app = makeApp(lis, ['- [ ] task (est::2)'])
		await readingPass(app, EMPTY_MODEL, true, 'multiplier')
		expect(walkerSpy).toHaveBeenCalledTimes(1)
		expect(lis[0].textNodes[0].nodeValue).toBe('- [ ] task')
	})

	test('est inside code/pre is NOT stripped even when textContent matches', async () => {
		const lis = [makeLi(0, '- [ ] task (est:: 2)', { inCode: true })]
		const app = makeApp(lis, ['- [ ] task (est:: 2)'])
		await readingPass(app, EMPTY_MODEL, true, 'multiplier')
		expect(walkerSpy).toHaveBeenCalledTimes(1) // pre-filter lets it through…
		expect(lis[0].textNodes[0].nodeValue).toBe('- [ ] task (est:: 2)') // …walker REJECT stays authoritative
	})
})