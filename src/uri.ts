/**
 * Pure URI start-param parsing — the boundary sanitization layer for
 * obsidian://apple-timer (start-anywhere spec §5.1). Zero obsidian imports.
 *
 * title is flattened here because the URI is the first multi-line-capable
 * title entry point and the record line is a single-line contract
 * (sanitizeTitle in records/format does not flatten newlines).
 */

export interface StartParams {
	minutes: number | null
	title: string
}

/** minutes: positive integers only (clamping is the glue layer's job);
 *  title: control chars (incl. newlines) collapsed to single spaces, trimmed */
export function parseStartParams(params: Record<string, string>): StartParams {
	const raw = params.minutes ?? ''
	const minutes = /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : null
	// eslint-disable-next-line no-control-regex -- flattening control chars (newlines, NUL) is this layer's job: the record line is a single-line contract
	const title = (params.title ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim()
	return { minutes, title }
}