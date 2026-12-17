import { describe, expect, test } from 'vitest'
import { TFile } from 'obsidian'
import {
	anchorFromActiveFile,
	anchorFromTask,
	appendBlockIdViaVault,
	getTaskContextAtCursor,
} from '../src/anchor/editor'
import { parseTaskLine } from '../src/anchor/taskLine'
import { TaskSuggestModal } from '../src/ui/taskPicker'

/** structural fake of the parts of Editor we use */
function fakeEditor(lines: string[], cursorLine: number) {
	return {
		getCursor: () => ({ line: cursorLine, ch: 0 }),
		getLine: (n: number) => lines[n] ?? '',
	}
}

function fakeApp(activeFile: { path: string; basename: string; extension: string } | null) {
	return { workspace: { getActiveFile: () => activeFile } } as never
}

describe('getTaskContextAtCursor', () => {
	test('returns line number and parsed task when the cursor is on a task line', () => {
		const editor = fakeEditor(['# Note', '', '- [ ] Buy milk'], 2)
		const ctx = getTaskContextAtCursor(editor as never)
		expect(ctx).not.toBeNull()
		expect(ctx!.lineNo).toBe(2)
		expect(ctx!.parsed.text).toBe('Buy milk')
		expect(ctx!.inCodeFence).toBe(false)
	})

	test('flags a task line inside a code fence (Review Focus 2)', () => {
		const editor = fakeEditor(['```md', '- [ ] fake task', '```'], 1)
		const ctx = getTaskContextAtCursor(editor as never)
		expect(ctx).not.toBeNull()
		expect(ctx!.inCodeFence).toBe(true)
	})

	test('fence closed before the cursor → not inside', () => {
		const editor = fakeEditor(['```', 'code', '```', '- [ ] real task'], 3)
		expect(getTaskContextAtCursor(editor as never)!.inCodeFence).toBe(false)
	})

	test('non-task line → null', () => {
		const editor = fakeEditor(['- plain item'], 0)
		expect(getTaskContextAtCursor(editor as never)).toBeNull()
	})
})

describe('anchorFromTask', () => {
	test('builds a task anchor carrying the block id', () => {
		const parsed = parseTaskLine('- [ ] Write docs')!
		expect(anchorFromTask('Projects/X.md', parsed, 'pomo-abc123')).toEqual({
			kind: 'task',
			path: 'Projects/X.md',
			blockId: 'pomo-abc123',
			display: 'Write docs',
		})
	})

	test('null block id becomes undefined (note-less task anchor)', () => {
		const parsed = parseTaskLine('- [ ] Write docs')!
		expect(anchorFromTask('Projects/X.md', parsed, null)).toEqual({
			kind: 'task',
			path: 'Projects/X.md',
			blockId: undefined,
			display: 'Write docs',
		})
	})

	test('strips the estimate field from the anchor display', () => {
		const parsed = parseTaskLine('- [ ] Write docs (est:: 3)')!
		expect(anchorFromTask('Projects/X.md', parsed, null).display).toBe('Write docs')
	})

	test('picker list text strips the estimate field', () => {
		const item = { path: 'X.md', lineNo: 0, parsed: parseTaskLine('- [ ] Write docs (est:: 3) (due:: Fri)')! }
		// getItemText does not use this — call it on the prototype, no Modal construction
		expect(TaskSuggestModal.prototype.getItemText.call(null as never, item))
			.toBe('Write docs (due:: Fri)')
	})
})

describe('anchorFromActiveFile', () => {
	test('active markdown file → note anchor with basename display', () => {
		const anchor = anchorFromActiveFile(fakeApp({ path: 'Notes/Deep Note.md', basename: 'Deep Note', extension: 'md' }))
		expect(anchor).toEqual({ kind: 'note', path: 'Notes/Deep Note.md', display: 'Deep Note' })
	})

	test('no active file → null', () => {
		expect(anchorFromActiveFile(fakeApp(null))).toBeNull()
	})

	test('non-markdown file → null', () => {
		expect(anchorFromActiveFile(fakeApp({ path: 'img.png', basename: 'img', extension: 'png' }))).toBeNull()
	})
})

describe('appendBlockIdViaVault', () => {
	function fakeVault(content: string) {
		const file = new TFile()
		file.path = 'Projects/X.md'
		let current = content
		return {
			vault: {
				getAbstractFileByPath: () => file,
				read: async () => current,
				modify: async (_f: unknown, next: string) => {
					current = next
				},
			} as never,
			content: () => current,
		}
	}

	test('appends the block reference to the given line', async () => {
		const { vault, content } = fakeVault('# Projects\n\n- [ ] Write the thing\n')
		const ok = await appendBlockIdViaVault(vault, 'Projects/X.md', 2, 'pomo-x1y2z3')
		expect(ok).toBe(true)
		expect(content()).toBe('# Projects\n\n- [ ] Write the thing ^pomo-x1y2z3\n')
	})

	test('line that already has a block reference is untouched', async () => {
		const { vault, content } = fakeVault('- [ ] Task ^pomo-old\n')
		const ok = await appendBlockIdViaVault(vault, 'Projects/X.md', 0, 'pomo-new')
		expect(ok).toBe(false)
		expect(content()).toBe('- [ ] Task ^pomo-old\n')
	})

	test('non-task line is untouched', async () => {
		const { vault, content } = fakeVault('- plain item\n')
		const ok = await appendBlockIdViaVault(vault, 'Projects/X.md', 0, 'pomo-new')
		expect(ok).toBe(false)
		expect(content()).toBe('- plain item\n')
	})

	test('line number out of range → false', async () => {
		const { vault } = fakeVault('- [ ] Task\n')
		expect(await appendBlockIdViaVault(vault, 'Projects/X.md', 99, 'pomo-new')).toBe(false)
	})
})
