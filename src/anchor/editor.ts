import { App, Editor, TFile, Vault } from 'obsidian'
import type { Anchor } from '../types'
import { isInsideCodeFence, parseTaskLine, ParsedTaskLine, stripTaskEstimate } from './taskLine'

export interface TaskContext {
	lineNo: number
	parsed: ParsedTaskLine
	inCodeFence: boolean
}

/**
 * Task context at the cursor, or null when the cursor is not on a task line.
 * inCodeFence marks fake task lines inside ``` / ~~~ fences (Review Focus 2).
 */
export function getTaskContextAtCursor(editor: Editor): TaskContext | null {
	const lineNo = editor.getCursor('from').line
	const parsed = parseTaskLine(editor.getLine(lineNo))
	if (!parsed) return null
	const linesBefore: string[] = []
	for (let i = 0; i < lineNo; i++) {
		linesBefore.push(editor.getLine(i))
	}
	return { lineNo, parsed, inCodeFence: isInsideCodeFence(linesBefore) }
}

export function anchorFromTask(path: string, parsed: ParsedTaskLine, blockId: string | null): Anchor {
	// the estimate is metadata, not task text: panel, picker and presence all
	// read display from here (est-vs-actual design §6)
	return { kind: 'task', path, blockId: blockId ?? undefined, display: stripTaskEstimate(parsed.text) }
}

/** note-level default anchor: the active markdown file, or null */
export function anchorFromActiveFile(app: App): Anchor | null {
	const file = app.workspace.getActiveFile()
	if (!file || file.extension !== 'md') return null
	return { kind: 'note', path: file.path, display: file.basename }
}

/**
 * Append ` ^blockId` to a task line via the vault (for the panel's task picker,
 * where the file may not be open in an editor). False when the file is missing,
 * the line is out of range, it is not a task line, or it already has a block id.
 */
export async function appendBlockIdViaVault(
	vault: Vault,
	path: string,
	lineNo: number,
	blockId: string
): Promise<boolean> {
	const file = vault.getAbstractFileByPath(path)
	if (!(file instanceof TFile)) return false
	const content = await vault.read(file)
	const lines = content.split('\n')
	if (lineNo < 0 || lineNo >= lines.length) return false
	const parsed = parseTaskLine(lines[lineNo])
	if (!parsed || parsed.blockId !== null) return false
	lines[lineNo] = `${lines[lineNo].replace(/\s+$/, '')} ^${blockId}`
	await vault.modify(file, lines.join('\n'))
	return true
}
