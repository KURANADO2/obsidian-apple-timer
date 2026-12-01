import { TFile, Vault } from 'obsidian'
import type { Settings } from '../settings'
import type { SessionRecord } from '../types'
import { fileHeaderLine, formatRecordLine, formatTaskChildLine, rotationFilePath } from './format'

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
			await this.io.append(filePath, `${formatRecordLine(r)}\n`)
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
	 * Insert `childLine` directly under the task line carrying `^blockId`.
	 * Returns false (never throws) when the file or the block reference is absent.
	 */
	async insertTaskChildLine(taskPath: string, blockId: string, childLine: string): Promise<boolean> {
		const re = new RegExp(`^(.*\\^${blockId})\\s*$`, 'm')
		let found = false
		const modified = await this.io.modify(taskPath, (content) => {
			if (!re.test(content)) return content
			found = true
			return content.replace(re, (_match, taskLine: string) => `${taskLine}\n${childLine}`)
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
