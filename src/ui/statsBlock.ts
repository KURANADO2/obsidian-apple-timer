import { App, MarkdownRenderChild, TFile } from 'obsidian'
import { rotationFilePath } from '../records/format'
import {
	buildHeatmapModel,
	heatmapCellTooltip,
	parseStatsBlockParams,
} from '../records/heatmap'
import type { HeatmapCell, HeatmapModel } from '../records/heatmap'
import { buildOrchardModel, lruSet } from '../records/orchard'
import { buildWeekOrchardModel } from '../records/weekOrchard'
import { buildCalibrationModel } from '../records/calibration'
import { buildInterruptionsModel } from '../records/interruptions'
import { anchorPaths } from '../records/taskFacts'
import type { TaskFactIndex } from '../records/taskFacts'
import type { RecordIndex } from '../records/index'
import type { Settings } from '../settings'
import { renderOrchardDom } from './orchardBlock'
import type { OrchardPrev } from './orchardBlock'
import { renderWeekOrchardDom } from './weekOrchardBlock'
import type { WeekPrev } from './weekOrchardBlock'
import { renderCalibrationDom } from './calibrationBlock'
import { renderInterruptionsDom } from './interruptionsBlock'
import { capWarnings } from './viewHelpers'

export interface StatsBlockDeps {
	app: App
	index: RecordIndex
	taskFacts: TaskFactIndex
	getSettings: () => Settings
}

/** coalesce bursts (a write fires both the explicit dirty and the vault event) */
const DEBOUNCE_MS = 500
/** bound the cross-mount animation cache so a long session cannot leak (design §9.4) */
const ANIM_CACHE_MAX = 64
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

interface LiveBlock {
	source: string
	el: HTMLElement
	/** what THIS mount last rendered (D1 fix): reading + live-preview copies of
	 * the same source each diff against their own previous frame, so the first
	 * render cannot consume the other copy's pop animation. Undefined on a
	 * fresh mount → inherits the shared per-source cache (design §9.4 remount
	 * memory). The view is fixed by source, so the union never mixes in practice */
	prev?: OrchardPrev | WeekPrev
}

/**
 * Owns every mounted `apple-stats` block (design §7.3–§7.4): renders from the
 * shared RecordIndex and re-renders on dirty — record write, vault change in
 * the log folder, settings save, midnight rollover — behind one debounce.
 * Blocks whose element left the DOM are pruned lazily on the next flush;
 * the MarkdownRenderChild lifecycle drives attach/detach.
 */
export class StatsBlockRegistry {
	private live = new Set<LiveBlock>()
	private dirtyTimerId: number | null = null
	/** per-block-source animation memory, survives CodeMirror widget remounts (design §9.4) */
	private animCache = new Map<string, OrchardPrev>()
	/** week-orchard counterpart — separate type, never mixed with the year cache (design §6.5) */
	private weekAnimCache = new Map<string, WeekPrev>()

	constructor(private deps: StatsBlockDeps) {}

	mount(source: string, el: HTMLElement): MarkdownRenderChild {
		return new StatsBlockChild(el, this, source)
	}

	/** internal: called from the StatsBlockChild lifecycle */
	attach(block: LiveBlock): void {
		this.live.add(block)
		void this.render(block)
	}

	/** internal: called from the StatsBlockChild lifecycle */
	detach(block: LiveBlock): void {
		this.live.delete(block)
	}

	markDirty(): void {
		if (this.dirtyTimerId !== null) window.clearTimeout(this.dirtyTimerId)
		this.dirtyTimerId = window.setTimeout(() => {
			this.dirtyTimerId = null
			for (const block of [...this.live]) {
				if (!block.el.isConnected) {
					this.live.delete(block)
					continue
				}
				void this.render(block)
			}
		}, DEBOUNCE_MS)
	}

	dispose(): void {
		if (this.dirtyTimerId !== null) {
			window.clearTimeout(this.dirtyTimerId)
			this.dirtyTimerId = null
		}
		this.animCache.clear()
		this.weekAnimCache.clear()
	}

	private async render(block: LiveBlock): Promise<void> {
		try {
			const records = await this.deps.index.getAllRecords()
			// the block may have unmounted while the index was reading
			if (!block.el.isConnected) return
			const params = parseStatsBlockParams(block.source)
			if (params.view === 'orchard') {
				const model = buildOrchardModel(params, records, this.deps.getSettings())
				const prev = (block.prev as OrchardPrev | undefined) ?? this.animCache.get(block.source) ?? null
				const next = renderOrchardDom(block.el, model, prev, (dayKey, sourcePath) => {
					void openDayLogAt(this.deps, dayKey, sourcePath).catch(warnOpenFailure)
				})
				block.prev = next
				lruSet(this.animCache, block.source, next, ANIM_CACHE_MAX)
				return
			}
			if (params.view === 'week') {
				const model = buildWeekOrchardModel(records, this.deps.getSettings(), Date.now())
				model.warnings = [...params.warnings, ...model.warnings]
				const prev = (block.prev as WeekPrev | undefined) ?? this.weekAnimCache.get(block.source) ?? null
				const next = renderWeekOrchardDom(block.el, model, prev, (dayKey, sourcePath) => {
					void openDayLogAt(this.deps, dayKey, sourcePath).catch(warnOpenFailure)
				})
				block.prev = next
				lruSet(this.weekAnimCache, block.source, next, ANIM_CACHE_MAX)
				return
			}
			if (params.view === 'calibration') {
				const facts = await this.deps.taskFacts.getFacts(anchorPaths(records))
				// the block may have unmounted while task files were read
				if (!block.el.isConnected) return
				const model = buildCalibrationModel(records, facts, this.deps.getSettings().author)
				renderCalibrationDom(block.el, model, params.warnings)
				return
			}
			if (params.view === 'interruptions') {
				const model = buildInterruptionsModel(params, records, Date.now())
				renderInterruptionsDom(block.el, model, params.warnings)
				return
			}
			const model = buildHeatmapModel(params, records, this.deps.getSettings(), Date.now())
			block.el.empty()
			renderStatsDom(block.el, model, (cell) => {
				void openDayLog(this.deps, cell).catch(warnOpenFailure)
			})
		} catch (e) {
			// a broken block shows a quiet line — it must never throw into the
			// markdown renderer and take the note down with it (anti-goal 3)
			console.warn('Apple Timer: stats block render failed', e)
			if (!block.el.isConnected) return
			block.el.empty()
			block.el.createDiv({ cls: 'at-stats-warn', text: 'Apple Timer: could not render stats' })
		}
	}
}

/** lifecycle bridge: the renderer owns the block while its element is in a note */
class StatsBlockChild extends MarkdownRenderChild {
	private block: LiveBlock

	constructor(el: HTMLElement, private registry: StatsBlockRegistry, source: string) {
		super(el)
		this.block = { source, el }
	}

	onload(): void {
		this.registry.attach(this.block)
	}

	onunload(): void {
		this.registry.detach(this.block)
	}
}

/**
 * Build the block DOM from the pure model (design §8.2). Classes only — no
 * inline styles (obsidianmd/no-static-styles-assignment); every visual lives
 * in styles.css under the at-stats- prefix.
 */
function renderStatsDom(
	el: HTMLElement,
	model: HeatmapModel,
	onCellClick: (cell: HeatmapCell) => void
): void {
	const root = el.createDiv({ cls: 'at-stats' })
	root.createDiv({ cls: 'at-stats-head', text: model.summaryText })
	for (const warning of capWarnings(model.warnings)) {
		root.createDiv({ cls: 'at-stats-warn', text: warning })
	}
	if (model.empty) {
		root.createDiv({ cls: 'at-stats-empty', text: 'No focus sessions in this range' })
	}

	const body = root.createDiv({ cls: 'at-stats-body' })
	const days = body.createDiv({ cls: 'at-stats-days' })
	for (let i = 0; i < 7; i++) {
		// sparse weekday labels, GitHub style: only Mon/Wed/Fri rows
		days.createSpan({ text: i === 0 || i === 2 || i === 4 ? DAY_LABELS[i] : '' })
	}

	const scroll = body.createDiv({ cls: 'at-stats-scroll' })
	const grid = scroll.createDiv({ cls: 'at-stats-grid' })
	// grid-auto-flow: column fills column-first — one week per column, 7 rows
	for (const week of model.weeks) {
		for (const cell of week) {
			const clickable = cell.inRange && cell.count > 0
			const cellEl = grid.createDiv({
				cls: cell.inRange
					? `at-stats-cell at-stats-level-${cell.level}${clickable ? ' at-stats-clickable' : ''}`
					: 'at-stats-cell at-stats-out',
			})
			if (cell.inRange) {
				const tip = heatmapCellTooltip(cell)
				if (tip !== null) {
					cellEl.setAttribute('title', tip)
					cellEl.setAttribute('aria-label', tip)
				}
			}
			if (clickable) {
				cellEl.addEventListener('click', () => onCellClick(cell))
			}
		}
	}

	const months = scroll.createDiv({ cls: 'at-stats-months' })
	const labelByWeek = new Map(model.monthLabels.map((m) => [m.weekIndex, m.label]))
	for (let w = 0; w < model.weeks.length; w++) {
		months.createSpan({ cls: 'at-stats-month', text: labelByWeek.get(w) ?? '' })
	}
}

/**
 * Click a filled day → open its log (design §8.3): the canonical rotation
 * path first; when it is gone (the user changed rotation — mixed layouts),
 * fall back to the file the day's records actually came from. Empty and out
 * cells never respond.
 */
async function openDayLog(deps: StatsBlockDeps, cell: HeatmapCell): Promise<void> {
	if (!cell.inRange || cell.dateMs === null || cell.count === 0 || cell.dayKey === null) return
	await openDayLogAt(deps, cell.dayKey, cell.sourcePath)
}

/**
 * Open a day's log (heatmap cell click and orchard fruit click share this):
 * the canonical rotation path first; when it is gone (mixed layouts after a
 * rotation change), fall back to the file the records actually came from.
 */
async function openDayLogAt(deps: StatsBlockDeps, dayKey: string, sourcePath: string | null): Promise<void> {
	const settings = deps.getSettings()
	const dateMs = new Date(`${dayKey}T00:00:00`).getTime()
	const canonical = rotationFilePath(settings.recordFolder, settings.rotation, dateMs)
	let file = deps.app.vault.getAbstractFileByPath(canonical)
	if (!(file instanceof TFile) && sourcePath !== null) {
		file = deps.app.vault.getAbstractFileByPath(sourcePath)
	}
	if (file instanceof TFile) {
		await deps.app.workspace.getLeaf(false).openFile(file)
	}
}

/** apple-stats③: a fire-and-forget day-log open must not leave an unhandled
 * rejection when the file vanished between render and click (external delete,
 * sync race). Degrade to a quiet warning, consistent with the render catch. */
function warnOpenFailure(e: unknown): void {
	console.warn('Apple Timer: could not open the day log', e)
}
