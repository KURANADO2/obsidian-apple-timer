import { TFile, Vault } from 'obsidian'
import { childIndentFor } from '../anchor/taskLine'
import type { Settings } from '../settings'
import type { SessionRecord } from '../types'
import { fileHeaderLine, formatInterruptionChildLines, formatRecordLine, formatTaskChildLine, rotationFilePath } from './format'

/**
 * Thin IO seam so RecordStore logic is testable with an in-memory fake.
 * The production adapter wraps the Obsidian Vault/DataAdapter.
 */
export interface VaultIO {
	exists(path: string): Promise<boolean>
	mkdir(path: string): Promise<void>
	append(path: string, text: string): Promise<void>
	read(path: string): Promise<string | null> // null = does not exist
	modify(path: string, fn: (content: string) => string): Promise<boolean> // false = file does not exist
	/** every descendant `.md` file under folder, lexicographically sorted; [] when folder is missing */
	list(folder: string): Promise<string[]>
	/** `{ mtimeMs }` of a file, or null when it does not exist — the RecordIndex cache key */
	stat(path: string): Promise<{ mtimeMs: number } | null>
}

export function obsidianVaultIO(vault: Vault): VaultIO {
	return {
		async exists(path) {
			return vault.adapter.exists(path)
		},
		async mkdir(path) {
			await vault.adapter.mkdir(path)
		},
		async append(path, text) {
			await vault.adapter.append(path, text)
		},
		async read(path) {
			return (await vault.adapter.exists(path)) ? vault.adapter.read(path) : null
		},
		async modify(path, fn) {
			const file = vault.getAbstractFileByPath(path)
			if (!(file instanceof TFile)) return false
			const content = await vault.read(file)
			await vault.modify(file, fn(content))
			return true
		},
		async list(folder) {
			// adapter.list returns direct children only — walk the folder tree
			// with a queue; a missing/unreadable folder yields [] (the heatmap
			// must survive a vault where recordFolder was never created)
			const out: string[] = []
			const queue = [folder]
			try {
				while (queue.length > 0) {
					const dir = queue.shift()
					if (dir === undefined) break
					const listed = await vault.adapter.list(dir)
					for (const f of listed.files) {
						if (f.endsWith('.md')) out.push(f)
					}
					queue.push(...listed.folders)
				}
			} catch {
				return []
			}
			return out.sort()
		},
		async stat(path) {
			const st = await vault.adapter.stat(path)
			return st ? { mtimeMs: st.mtime } : null
		},
	}
}

export class RecordStore {
	constructor(
		private io: VaultIO,
		private getSettings: () => Settings
	) {}

	/**
	 * Persist one session record. Append-only (spec §5.2): the log file is
	 * never rewritten. IO errors propagate — the caller (main) surfaces them
	 * via Notice; nothing is swallowed here.
	 */
	async write(r: SessionRecord): Promise<void> {
		const s = this.getSettings()

		if (s.enableLogging) {
			const filePath = rotationFilePath(s.recordFolder, s.rotation, r.startMs)
			const dir = filePath.slice(0, filePath.lastIndexOf('/'))
			if (dir && !(await this.io.exists(dir))) {
				await this.io.mkdir(dir)
			}
			if (!(await this.io.exists(filePath))) {
				await this.io.append(filePath, `${fileHeaderLine(s.rotation, r.startMs)}\n\n`)
			}
			// record line + interruption children in ONE append: two appends could
			// interleave with a peer-copy write and orphan the children under
			// someone else's record (design review risk 2)
			let text = `${formatRecordLine(r)}\n`
			for (const line of formatInterruptionChildLines(r)) text += `${line}\n`
			await this.io.append(filePath, text)
		}

		// abandoned sessions and breaks never get a child line (spec §8.5.5)
		if (
			s.writeTaskChildLine
			&& r.kind === 'focus'
			&& r.taskPath
			&& r.taskBlockId
			&& r.status === 'done'
		) {
			await this.insertTaskChildLine(r.taskPath, r.taskBlockId, formatTaskChildLine(r))
		}
	}

	/**
	 * Insert `childLine` directly under the task line carrying `^blockId`,
	 * re-indented to nest one level below that task line (the caller's leading
	 * whitespace is replaced). Returns false (never throws) when the file or
	 * the block reference is absent.
	 */
	async insertTaskChildLine(taskPath: string, blockId: string, childLine: string): Promise<boolean> {
		// [ \t]* not \s*: \s would swallow the trailing newline when the task is
		// the file's last line, silently dropping the file-final newline
		const re = new RegExp(`^(.*\\^${blockId})[ \\t]*$`, 'm')
		const body = childLine.replace(/^[ \t]+/, '')
		let found = false
		const modified = await this.io.modify(taskPath, (content) => {
			if (!re.test(content)) return content
			found = true
			return content.replace(re, (_match, taskLine: string) =>
				`${taskLine}\n${childIndentFor(taskLine, content)}${body}`
			)
		})
		return modified && found
	}

	/** content of today's log file (per rotation settings); '' when it does not exist */
	async readToday(nowMs: number): Promise<string> {
		const s = this.getSettings()
		const content = await this.io.read(rotationFilePath(s.recordFolder, s.rotation, nowMs))
		return content ?? ''
	}
}
