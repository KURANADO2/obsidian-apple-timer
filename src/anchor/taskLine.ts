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

// ---- estimate field (est-vs-actual design §4–§5) ----

/** any `(est:: …)` occurrence, valid or not, with its leading whitespace.
 * est③: the space after `est::` is optional so the hand-written compact
 * variant `(est::2)` is normalized too (otherwise re-estimating leaves the
 * old field beside the new one). Exported so badgeReading reuses one source. */
export const EST_FIELD_RE = /\s*\(est::[^)]*\)/g
/** well-formed integer estimate; value validation (≥1) happens in the loop.
 * est③: whitespace after `est::` is optional so the compact `(est::2)` parses
 * too — otherwise reading view strips it (EST_FIELD_RE) but shows no 🎯 badge,
 * leaving the estimate invisible. Kept in step with EST_FIELD_RE's tolerance. */
const EST_VALID_RE = /\(est::\s*(\d+)\)/g

/** first valid `(est:: N)` (integer ≥ 1) in the task text, else null */
export function parseTaskEstimate(text: string): number | null {
	for (const m of text.matchAll(EST_VALID_RE)) {
		const n = Number(m[1])
		if (n >= 1) return n
	}
	return null
}

/** remove every `(est:: …)` (invalid values included); other inline fields stay */
export function stripTaskEstimate(text: string): string {
	return text.replace(EST_FIELD_RE, '').replace(/\s+$/, '')
}

/**
 * Write/replace/clear the estimate on a task line. String surgery, never a
 * rebuild: checkbox case, indent and bullet survive byte-for-byte. The field
 * lands after the text and before ` ^blockId` (dataview contract). Non-task
 * lines and non-positive n are handled as documented in the design.
 */
export function setTaskEstimate(line: string, n: number | null): { line: string; changed: boolean } {
	const parsed = parseTaskLine(line)
	if (!parsed) return { line, changed: false }
	const value = n !== null && Number.isInteger(n) && n >= 1 ? n : null
	let next = line.replace(EST_FIELD_RE, '').replace(/\s+$/, '')
	if (value !== null) {
		// re-parse the CLEANED line: a hand-written est after the block id
		// (`t ^apple-x (est:: 2)`) hides the id from the original parse;
		// inserting on the stale parse would append a second ^id and orphan
		// the task's history (final review Important 1)
		const reparsed = parseTaskLine(next)
		next = reparsed?.blockId != null
			? next.replace(/\s*\^([a-zA-Z0-9-]+)$/, ` (est:: ${value}) ^$1`)
			: `${next} (est:: ${value})`
	}
	return { line: next, changed: next !== line }
}
