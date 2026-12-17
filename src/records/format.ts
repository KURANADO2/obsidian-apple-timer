import { formatDateTime, formatDateTimeOffset, formatTimeOfDay, parseDateTime } from '../format/time'
import type { Rotation } from '../settings'
import type { InterruptionNote, SessionRecord } from '../types'

/** vault-relative log file path for a rotation strategy; date taken in local time */
export function rotationFilePath(folder: string, rotation: Rotation, dateMs: number): string {
	const d = new Date(dateMs)
	const year = d.getFullYear()
	const month = String(d.getMonth() + 1).padStart(2, '0')
	const day = String(d.getDate()).padStart(2, '0')
	switch (rotation) {
		case 'daily':
			return `${folder}/${year}-${month}-${day}.md`
		case 'monthly':
			return `${folder}/${year}-${month}.md`
		case 'yearly':
			return `${folder}/${year}.md`
		case 'none':
			return `${folder}/apple-log.md`
	}
}

/** H1 written when a log file is created */
export function fileHeaderLine(rotation: Rotation, dateMs: number): string {
	const d = new Date(dateMs)
	const year = d.getFullYear()
	const month = String(d.getMonth() + 1).padStart(2, '0')
	const day = String(d.getDate()).padStart(2, '0')
	switch (rotation) {
		case 'daily':
			return `# Apple Timer Log ${year}-${month}-${day}`
		case 'monthly':
			return `# Apple Timer Log ${year}-${month}`
		case 'yearly':
			return `# Apple Timer Log ${year}`
		case 'none':
			return '# Apple Timer Log'
	}
}

/** `Projects/X.md` → `Projects/X`; with block id → `Projects/X#^apple-xxx` */
export function taskLink(path: string, blockId: string | null): string {
	const withoutExt = path.endsWith('.md') ? path.slice(0, -'.md'.length) : path
	return blockId ? `${withoutExt}#^${blockId}` : withoutExt
}

/**
 * `::` would be misread by dataview as a field marker; `)` would terminate a
 * paren-wrapped inline field early — both defused (parens to full-width for
 * visual symmetry), then trim.
 */
export function sanitizeTitle(title: string): string {
	return title
		.replace(/::/g, ': ')
		.replace(/\(/g, '（')
		.replace(/\)/g, '）')
		.trim()
}

// new rows: `YYYY-MM-DDTHH:mm:ss±HH:mm` (design §5.7); legacy rows wrote
// `YYYY-MM-DD HH:mm` (or T-separated) without seconds/offset and keep parsing
const DATE_TIME = '\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(:\\d{2})?([+-]\\d{2}:\\d{2}|Z)?'
const FIELDS_TAIL =
	`\\(start:: (?<start>${DATE_TIME})\\)`
	+ `\\s*\\(end:: (?<end>${DATE_TIME})\\)`
	+ '\\s*\\(dur:: (?<dur>\\d+)\\)'
	+ '\\s*\\(status:: (?<status>done|abandoned)\\)'
	+ '(?<rest>.*)$'
// current form: title is an inline field too, so every row starts with chips
// and the reading-view spacing after the marker stays uniform
const FIELD_TITLE_LINE = new RegExp(`^- (?<marker>🍎|🍏) ?\\(title:: (?<title>[^)]*)\\) ?${FIELDS_TAIL}`)
// legacy form: plain-text title (or none) before the first field
const PLAIN_TITLE_LINE = new RegExp(`^- (?<marker>🍎|🍏)(?<title>.*?) ?${FIELDS_TAIL}`)

function parseTaskLink(link: string): { path: string; blockId: string | null } {
	const hash = link.indexOf('#^')
	if (hash >= 0) {
		return { path: `${link.slice(0, hash)}.md`, blockId: link.slice(hash + 2) }
	}
	return { path: `${link}.md`, blockId: null }
}

/** extract every `- 🍎 …` record line from file content; non-matching lines are skipped.
 * Indented interruption child lines (quick-note phase 1) attach to the preceding
 * successfully parsed record; a record-shaped line that fails to parse breaks the
 * chain so later children are never misattributed to an older record. */
export function parseRecordLines(content: string): SessionRecord[] {
	const records: SessionRecord[] = []
	let lastRecord: SessionRecord | null = null
	for (const line of content.split('\n')) {
		const trimmed = line.trimEnd()
		const m = FIELD_TITLE_LINE.exec(trimmed) ?? PLAIN_TITLE_LINE.exec(trimmed)
		if (!m?.groups) {
			if (/^- (🍎|🍏)/.test(trimmed)) lastRecord = null
			else {
				attachInterruptionChild(trimmed, lastRecord)
				attachNoteChild(trimmed, lastRecord)
			}
			continue
		}
		const { title, start, end, dur, status, rest } = m.groups
		const startMs = parseDateTime(start)
		const endMs = parseDateTime(end)
		if (startMs === null || endMs === null) {
			lastRecord = null
			continue
		}

		const interruptions = /\(interruptions:: (\d+)\)/.exec(rest)?.[1]
		// `anchor::` is the current key; `task::` rows predate the rename and
		// still parse (dataview reserves `task` on list items, hence the rename)
		const taskMatch = (/\(anchor:: \[\[([^\]]*)\]\]\)/.exec(rest) ?? /\(task:: \[\[([^\]]*)\]\]\)/.exec(rest))?.[1]
		const author = /\(author:: (.*)\)$/.exec(rest)?.[1]
		const task = taskMatch !== undefined ? parseTaskLink(taskMatch) : null

		const record: SessionRecord = {
			kind: m.groups.marker === '🍏' ? 'break' : 'focus',
			title: (title ?? '').trim(),
			startMs,
			endMs,
			durationMinutes: Number(dur),
			status: status as 'done' | 'abandoned',
			interruptions: interruptions !== undefined ? Number(interruptions) : 0,
			taskPath: task?.path ?? null,
			taskBlockId: task?.blockId ?? null,
			author: author ?? '',
		}
		records.push(record)
		lastRecord = record
	}
	return records
}

/**
 * One interruption child line: `\t- (distraction:: …) (type:: …) (at:: HH:mm)`.
 * distraction/type are omitted when empty/unclassified; at is always written.
 * Text is sanitized like titles (:: and half-width parens defused).
 */
export function formatInterruptionChildLines(r: SessionRecord): string[] {
	return (r.interruptionNotes ?? [])
		// degenerate notes (no text, no type) never produce a bare `(at:: …)` line
		// (spec §4.5; design 2026-12-17 §7 minor 1) — covers legacy-snapshot restore
		.filter((n) => !(sanitizeTitle(n.text) === '' && n.type === null))
		.map((n) => {
			const parts: string[] = []
			const text = sanitizeTitle(n.text)
			if (text !== '') parts.push(`(distraction:: ${text})`)
			if (n.type !== null) parts.push(`(type:: ${n.type})`)
			parts.push(`(at:: ${formatTimeOfDay(n.atMs)})`)
			return `\t- ${parts.join(' ')}`
		})
}

/**
 * The wrap-up note child line (design 2026-12-17 §5.1): `\t- (note:: text)`.
 * Text is sanitized like titles (:: and half-width parens defused). Returns
 * null when the sanitized text is empty — no child line is produced.
 */
export function formatNoteChildLine(note: string): string | null {
	const text = sanitizeTitle(note)
	return text === '' ? null : `\t- (note:: ${text})`
}

const CHILD_AT = /\(at:: (\d{2}:\d{2})\)/

/**
 * Attach an indented `- … (at:: HH:mm)` child line to the last parsed record.
 * atMs is rebuilt from the record's local start date + HH:mm; an instant earlier
 * than startMs rolls to the next day (a session crossing midnight). Anything
 * else (user's own nested bullets, orphans, malformed times) is ignored.
 */
function attachInterruptionChild(line: string, last: SessionRecord | null): void {
	if (!last || !/^[ \t]+- /.test(line)) return
	const at = CHILD_AT.exec(line)?.[1]
	if (at === undefined) return
	const [h, min] = at.split(':').map(Number)
	if (h > 23 || min > 59) return
	const text = /\(distraction:: ([^)]*)\)/.exec(line)?.[1] ?? ''
	const type = (/\(type:: (internal|external)\)/.exec(line)?.[1] ?? null) as InterruptionNote['type']
	const d = new Date(last.startMs)
	let atMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min).getTime()
	// calendar day, not +24h: across a DST switch night the wall gap is 23 or 25
	// hours, and a fixed offset would rebuild the wrong instant (review fix 2)
	if (atMs < last.startMs) atMs = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, h, min).getTime()
	;(last.interruptionNotes ??= []).push({ text, type, atMs })
}

/**
 * One wrap-up note child line (design 2026-12-17 §5): `\t- (note:: …)`, hung
 * under the record line after any interruption children. Deliberately carries
 * no `at::` field — a line with both note:: and at:: is an interruption child
 * (at:: wins, the existing path above handles it). First note wins; empty
 * handwritten notes are skipped; orphans and broken chains never misattach.
 */
function attachNoteChild(line: string, last: SessionRecord | null): void {
	if (!last || !/^[ \t]+- /.test(line)) return
	if (/\(at:: /.test(line)) return
	const text = /\(note:: ([^)]*)\)/.exec(line)?.[1]
	if (text === undefined || text.trim() === '') return
	if (last.note !== undefined) return
	last.note = text
}

/**
 * the record line written into the log file (field order fixed, optional
 * fields omitted). Fields are space-separated: live dataview testing showed
 * adjacent parens drop every second field. Times are timezone-aware
 * `YYYY-MM-DDTHH:mm:ss±HH:mm` (design §5.7): dataview parses them as date
 * objects, sorts/compares by true instant and renders them in the viewer's
 * local zone once Date + Time Format is configured (README obligation).
 */
export function formatRecordLine(r: SessionRecord): string {
	const title = sanitizeTitle(r.title)
	const marker = r.kind === 'break' ? '🍏' : '🍎'
	// title is an inline field as well, so titled and untitled rows both start
	// with a dataview chip and the reading-view spacing stays uniform
	let line = `- ${marker}`
	if (title) line += ` (title:: ${title})`
	line += ` (start:: ${formatDateTimeOffset(r.startMs)})`
	line += ` (end:: ${formatDateTimeOffset(r.endMs)})`
	line += ` (dur:: ${r.durationMinutes})`
	line += ` (status:: ${r.status})`
	// kind is always written so every row shares the same column prefix;
	// dataview cannot see the emoji marker, so queries filter on this field
	line += ` (kind:: ${r.kind})`
	if (r.interruptions > 0) line += ` (interruptions:: ${r.interruptions})`
	if (r.taskPath) line += ` (anchor:: [[${taskLink(r.taskPath, r.taskBlockId)}]])`
	if (r.author) line += ` (author:: ${r.author})`
	return line
}

/**
 * The child line inserted under an anchored task. The leading tab is the
 * default for top-level tasks; RecordStore re-indents it to nest one level
 * below the actual parent task line (childIndentFor).
 */
export function formatTaskChildLine(r: SessionRecord): string {
	return `\t- [🍎:: ${r.durationMinutes}m] (from:: ${formatDateTime(r.startMs)}) - (to:: ${formatDateTime(r.endMs)})`
}

/** true for the apple summary child line under an anchored task (polish
    design 2026-12-13): render-only tagging, the format contract is untouched */
export function isAppleChildLine(line: string): boolean {
	return /^\s*-\s+\[🍎::/.test(line)
}
