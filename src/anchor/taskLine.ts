export interface ParsedTaskLine {
	indent: string
	bullet: string
	checked: boolean
	text: string
	blockId: string | null
}

const TASK_LINE_RE = /^(\s*)([-*+])\s+\[([ xX])\]\s+(.*?)(?:\s+\^([a-zA-Z0-9-]+))?\s*$/
const FENCE_RE = /^\s*(```|~~~)/
const BLOCK_ID_CHARSET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** parse a markdown checkbox line; anything that is not a task line returns null */
export function parseTaskLine(line: string): ParsedTaskLine | null {
	const m = TASK_LINE_RE.exec(line)
	if (!m) return null
	return {
		indent: m[1],
		bullet: m[2],
		checked: m[3] !== ' ',
		text: m[4],
		blockId: m[5] ?? null,
	}
}

/** true when the line opens or closes a ``` / ~~~ code fence */
export function isFenceLine(line: string): boolean {
	return FENCE_RE.test(line)
}

/** true when an odd number of fence markers precede this position (Review Focus 2) */
export function isInsideCodeFence(linesBefore: string[]): boolean {
	let fences = 0
	for (const line of linesBefore) {
		if (isFenceLine(line)) fences++
	}
	return fences % 2 === 1
}

export interface CollectedTaskLine {
	lineNo: number
	parsed: ParsedTaskLine
}

/**
 * Single-pass collection of every task line in a document, skipping lines
 * inside ``` / ~~~ code fences. O(n) — safe for huge notes (review I4).
 */
export function collectTaskLines(lines: string[]): CollectedTaskLine[] {
	const out: CollectedTaskLine[] = []
	let fences = 0
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]
		if (isFenceLine(line)) {
			fences++
			continue
		}
		if (fences % 2 === 1) continue
		const parsed = parseTaskLine(line)
		if (parsed) out.push({ lineNo: i, parsed })
	}
	return out
}

/** 'apple-' + 6 chars of [a-z0-9]; rng injectable for deterministic tests */
export function newBlockId(rng: () => number = Math.random): string {
	let id = ''
	for (let i = 0; i < 6; i++) {
		id += BLOCK_ID_CHARSET[Math.floor(rng() * BLOCK_ID_CHARSET.length)]
	}
	return `apple-${id}`
}

const SPACE_INDENT_LIST_RE = /^( *)(?:[-*+]|\d+[.)])\s/

/**
 * Indent for a child line inserted under `taskLine`: the parent's own indent
 * plus one level. Tab-style parents get one more tab; space-style parents get
 * the note's space step (smallest positive space indent among list lines
 * outside code fences). With no indent evidence anywhere, falls back to a
 * single tab (the historical convention for top-level tasks).
 */
export function childIndentFor(taskLine: string, content: string): string {
	const parentIndent = /^[ \t]*/.exec(taskLine)?.[0] ?? ''
	if (parentIndent.includes('\t')) return `${parentIndent}\t`
	let step = 0
	let fences = 0
	for (const line of content.split('\n')) {
		if (isFenceLine(line)) {
			fences++
			continue
		}
		if (fences % 2 === 1) continue
		const m = SPACE_INDENT_LIST_RE.exec(line)
		if (m && m[1].length > 0 && (step === 0 || m[1].length < step)) {
			step = m[1].length
		}
	}
	return parentIndent + (step > 0 ? ' '.repeat(step) : '\t')
}

/**
 * Ensure the task line carries a block reference, appending ` ^<genId()>` when
 * it has none. Lines with an existing reference (pomo or foreign) are returned
 * unchanged. Non-task lines are returned unchanged as well.
 */
export function ensureBlockId(
	line: string,
	genId: () => string
): { line: string; blockId: string; changed: boolean } {
	const parsed = parseTaskLine(line)
	if (!parsed) {
		return { line, blockId: '', changed: false }
	}
	if (parsed.blockId !== null) {
		return { line, blockId: parsed.blockId, changed: false }
	}
	const blockId = genId()
	return {
		line: `${line.replace(/\s+$/, '')} ^${blockId}`,
		blockId,
		changed: true,
	}
}
