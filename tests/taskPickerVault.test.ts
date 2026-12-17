import { describe, expect, test } from 'vitest'
import { MarkdownView, TFile } from 'obsidian'
import { TaskSuggestModal, pickTaskAnchorVaultWide } from '../src/ui/taskPicker'
import type { Settings } from '../src/settings'

const SETTINGS = { autoBlockId: true } as Settings

function makeFile(path: string): TFile {
	const f = new TFile()
	f.path = path
	f.basename = path.replace(/\.md$/, '')
	f.extension = 'md'
	return f
}

/** fake markdown view: getMode decides source/preview; editor spies record writes */
function makeView(file: TFile, mode: 'source' | 'preview', lines: string[], getLineThrows = false) {
	const view: any = Object.create(MarkdownView.prototype)
	view.file = file
	view.getMode = () => mode
	const store = [...lines]
	const calls = { setLine: 0 }
	view.editor = {
		getValue: () => store.join('\n'),
		getLine: (n: number) => {
			if (getLineThrows) throw new Error('leaf detached')
			return store[n]
		},
		setLine: (n: number, t: string) => { calls.setLine++; store[n] = t },
	}
	return { view, calls }
}

function makeApp(opts: {
	file: TFile
	diskContent: string
	views?: () => any[]
	readThrows?: boolean
}) {
	const calls = { modify: [] as string[] }
	const app: any = {
		vault: {
			getMarkdownFiles: () => [opts.file],
			getAbstractFileByPath: (p: string) => (p === opts.file.path ? opts.file : null),
			cachedRead: async () => opts.diskContent,
			read: async () => {
				if (opts.readThrows) throw new Error('disk IO failure')
				return opts.diskContent
			},
			modify: async (_f: TFile, content: string) => { calls.modify.push(content) },
		},
		metadataCache: { getFileCache: () => ({ listItems: [{ task: ' ' }] }) },
		workspace: {
			iterateAllLeaves: (cb: (leaf: any) => void) => {
				for (const v of opts.views?.() ?? []) cb({ view: v })
			},
		},
	}
	return { app, calls }
}

/** open the picker, pick the item whose text contains `match`, race against a hang */
async function pick(app: any, match: string) {
	const proto = TaskSuggestModal.prototype as any
	const ownOpen = Object.getOwnPropertyDescriptor(proto, 'open')
	let modal: any = null
	Object.defineProperty(proto, 'open', {
		// eslint-disable-next-line @typescript-eslint/no-this-alias -- test instrumentation: capture the modal instance the picker constructs
		value: function () { modal = this },
		configurable: true,
	})
	try {
		const promise = pickTaskAnchorVaultWide(app, SETTINGS)
		for (let i = 0; i < 100 && !modal; i++) await new Promise((r) => setTimeout(r, 5))
		if (!modal) throw new Error('modal never opened')
		const item = modal.getItems().find((i: any) => i.parsed.text.includes(match))
		expect(item).toBeTruthy()
		modal.selectSuggestion({ item }, {} as any)
		const anchor = await Promise.race([
			promise,
			new Promise((r) => setTimeout(() => r('HUNG'), 300)),
		])
		return anchor
	} finally {
		// open is inherited from Modal in the stub: no own descriptor → delete the override
		if (ownOpen) Object.defineProperty(proto, 'open', ownOpen)
		else delete proto.open
	}
}

describe('pickTaskAnchorVaultWide — review fixes', () => {
	test('reading-mode note takes the vault path: block id actually lands on disk', async () => {
		const file = makeFile('Read.md')
		const { view, calls } = makeView(file, 'preview', ['- [ ] stale buffer line'])
		const { app, calls: vaultCalls } = makeApp({
			file, diskContent: '- [ ] read task\n', views: () => [view],
		})
		const anchor: any = await pick(app, 'read task')
		expect(anchor).not.toBe('HUNG')
		expect(anchor.blockId).toMatch(/^apple-/)
		expect(calls.setLine).toBe(0)
		expect(vaultCalls.modify.length).toBe(1)
		expect(vaultCalls.modify[0]).toContain('^apple-')
	})

	test('source-mode note takes the live editor path', async () => {
		const file = makeFile('Edit.md')
		const { view, calls } = makeView(file, 'source', ['- [ ] live task'])
		const { app, calls: vaultCalls } = makeApp({
			file, diskContent: '- [ ] live task\n', views: () => [view],
		})
		const anchor: any = await pick(app, 'live task')
		expect(anchor).not.toBe('HUNG')
		expect(anchor.blockId).toMatch(/^apple-/)
		expect(calls.setLine).toBe(1)
		expect(vaultCalls.modify.length).toBe(0)
	})

	test('vault IO throw degrades to a no-blockId anchor instead of hanging', async () => {
		const file = makeFile('Gone.md')
		const { app } = makeApp({ file, diskContent: '- [ ] doomed task\n', readThrows: true })
		const anchor: any = await pick(app, 'doomed task')
		expect(anchor).not.toBe('HUNG')
		expect(anchor.kind).toBe('task')
		expect(anchor.blockId).toBeUndefined()
	})

	test('detached-editor throw degrades instead of hanging', async () => {
		const file = makeFile('Closed.md')
		const { view } = makeView(file, 'source', ['- [ ] closed task'], true)
		const { app } = makeApp({ file, diskContent: '- [ ] closed task\n', views: () => [view] })
		const anchor: any = await pick(app, 'closed task')
		expect(anchor).not.toBe('HUNG')
		expect(anchor.blockId).toBeUndefined()
	})

	test('editors map is rebuilt at pick time (note opened after the scan)', async () => {
		const file = makeFile('Late.md')
		const { view, calls } = makeView(file, 'source', ['- [ ] late task'])
		let scanDone = false
		const { app, calls: vaultCalls } = makeApp({
			file,
			diskContent: '- [ ] late task\n',
			views: () => {
				if (!scanDone) { scanDone = true; return [] }
				return [view]
			},
		})
		const anchor: any = await pick(app, 'late task')
		expect(anchor).not.toBe('HUNG')
		expect(anchor.blockId).toMatch(/^apple-/)
		expect(calls.setLine).toBe(1)
		expect(vaultCalls.modify.length).toBe(0)
	})
})