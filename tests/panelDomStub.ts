/**
 * Shared rich DOM stub for panel component/view tests (extracted from
 * panelWiring.test.ts so the peers DOM regression suite can reuse it).
 *
 * The shared obsidian-stub makeStubEl lacks createSvg, class tracking,
 * remove() and sibling navigation, which the ring/twig/peers components
 * need. This stub tracks identity (children arrays + parent links), classes,
 * attributes and text, and supports insertBefore MOVES — the exact surface
 * the peers reorder/diff path (reorderCards + applyCard) exercises.
 */
import { DEFAULT_SETTINGS } from '../src/settings'
import type { PanelState } from '../src/ui/panel/types'

export function makePanelEl(tag = 'div', opts: { cls?: string; text?: string } = {}): any {
	const el: any = {
		tag,
		cls: opts.cls ?? '',
		text: opts.text ?? '',
		textContent: '',
		value: '',
		style: {},
		attrs: {} as Record<string, string>,
		classes: new Set<string>((opts.cls ?? '').split(/\s+/).filter(Boolean)),
		children: [] as any[],
		parent: null as any,
		listeners: {} as Record<string, Array<(e?: any) => void>>,
		// null defaultView → the dispatcher seams fall back to the (shimmed)
		// global window, whose timers vitest fakes
		ownerDocument: { defaultView: null },
		setText(t: string) { el.text = t; return el },
		getText() { return el.text },
		setAttribute(k: string, v: any) { el.attrs[k] = String(v); return el },
		addClass(...cs: string[]) { for (const c of cs) el.classes.add(c); return el },
		removeClass(...cs: string[]) { for (const c of cs) el.classes.delete(c); return el },
		toggleClass(c: string, on: boolean) { if (on) el.classes.add(c); else el.classes.delete(c); return el },
		hasClass(c: string) { return el.classes.has(c) },
		empty() { for (const ch of el.children) ch.parent = null; el.children.length = 0; return el },
		appendChild(child: any) { if (child.parent) child.remove(); child.parent = el; el.children.push(child); return child },
		insertBefore(node: any, ref: any) {
			if (node.parent) node.remove()
			node.parent = el
			const i = ref ? el.children.indexOf(ref) : -1
			if (i < 0) el.children.push(node)
			else el.children.splice(i, 0, node)
			return node
		},
		remove() {
			if (!el.parent) return
			const i = el.parent.children.indexOf(el)
			if (i >= 0) el.parent.children.splice(i, 1)
			el.parent = null
		},
		addEventListener(type: string, fn: (e?: any) => void) { (el.listeners[type] ??= []).push(fn) },
		removeEventListener(type: string, fn: (e?: any) => void) {
			el.listeners[type] = (el.listeners[type] ?? []).filter((f: any) => f !== fn)
		},
		createEl(t: string, o?: { cls?: string; text?: string }) { return el.appendChild(makePanelEl(t, o)) },
		createDiv(o?: { cls?: string; text?: string }) { return el.createEl('div', o) },
		createSpan(o?: { cls?: string; text?: string }) { return el.createEl('span', o) },
		createSvg(t: string) { return el.appendChild(makePanelEl(t)) },
		getClientRects() { return [{ width: 300, height: 600 }] },
		focus() { /* no-op */ },
		classList: {
			add: (c: string) => el.classes.add(c),
			remove: (c: string) => el.classes.delete(c),
		},
	}
	Object.defineProperty(el, 'firstElementChild', { get: () => el.children[0] ?? null })
	Object.defineProperty(el, 'nextElementSibling', {
		get: () => {
			if (!el.parent) return null
			const i = el.parent.children.indexOf(el)
			return el.parent.children[i + 1] ?? null
		},
	})
	return el
}

// structure.ts (title) and orchardShared (mk) read the Obsidian activeDocument
// global; node has none. createElementNS feeds the same rich stub so the twig
// SVG builders run unmodified.
;(globalThis as any).activeDocument = {
	activeElement: null,
	createElementNS: (_ns: string, tag: string) => makePanelEl(tag),
}

export function findAll(root: any, cls: string): any[] {
	const out: any[] = []
	const walk = (el: any): void => {
		if (el.classes?.has(cls)) out.push(el)
		for (const ch of el.children ?? []) walk(ch)
	}
	walk(root)
	return out
}

export function findOne(root: any, cls: string): any {
	const all = findAll(root, cls)
	if (all.length !== 1) throw new Error(`expected exactly one .${cls}, found ${all.length}`)
	return all[0]
}

/** wrap a stub element's setText with a write counter — lets diff/gate tests
 * hard-assert that an unchanged field costs ZERO DOM text writes */
export function countTextWrites(el: any): () => number {
	let writes = 0
	const orig = el.setText.bind(el)
	el.setText = (t: string) => { writes++; return orig(t) }
	return () => writes
}

/** full dispatched PanelState with inert defaults — peers/structure tests
 * override only the slice they exercise (same shape the view assembles) */
export function makePanelState(over: Partial<PanelState> = {}): PanelState {
	return {
		phase: 'idle',
		running: false,
		endsAtMs: null,
		remainingMs: 25 * 60_000,
		totalMs: 25 * 60_000,
		remainingDisplayMs: 25 * 60_000,
		interruptions: 0,
		cycleIndex: 0,
		cycleFallen: 0,
		title: '',
		anchor: null,
		settings: { ...DEFAULT_SETTINGS },
		presence: null,
		syncInvite: null,
		durationEditable: true,
		today: { count: 0, minutes: 0 },
		wrapUpPending: false,
		...over,
	}
}
