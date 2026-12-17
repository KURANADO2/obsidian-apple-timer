/**
 * Pure vault-wide open-task collection (start-anywhere spec §5.3).
 * Zero obsidian imports — the glue layer feeds file contents (live editor
 * buffer for open notes, cachedRead otherwise); merging/filtering lives here.
 * Only standard unchecked checkboxes qualify: the shared parser (taskLine)
 * knows [ ]/[x]/[X] only, and the cache filter upstream uses the same rule.
 */

import { collectTaskLines, ParsedTaskLine } from './taskLine'

export interface VaultTaskItem {
	path: string
	lineNo: number
	parsed: ParsedTaskLine
}

export function buildVaultTaskItems(files: { path: string; content: string }[]): VaultTaskItem[] {
	const out: VaultTaskItem[] = []
	for (const f of files) {
		for (const { lineNo, parsed } of collectTaskLines(f.content.split('\n'))) {
			if (!parsed.checked) out.push({ path: f.path, lineNo, parsed })
		}
	}
	return out
}