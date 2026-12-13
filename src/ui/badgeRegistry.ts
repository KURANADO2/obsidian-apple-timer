import { App, MarkdownView } from 'obsidian'
import type { EditorView } from '@codemirror/view'
import { buildBadgeModel, noteBadgeText, noteBadgeTooltip } from '../records/badges'
import type { BadgeModel } from '../records/badges'
import type { RecordIndex } from '../records/index'
import type { Settings } from '../settings'
import { badgeRefreshEffect } from './badgeEditor'
import type { BadgeViewRegistry } from './badgeEditor'
import { readingPass, removeReadingBadges } from './badgeReading'

export interface BadgeRegistryDeps {
	app: App
	index: RecordIndex
	getSettings: () => Settings
}

/** coalesce bursts, same cadence as the apple-stats blocks */
const DEBOUNCE_MS = 500
/** reading-view inline title mounts late after a leaf switch (spike 2026-12-13) */
const TITLE_DELAY_MS = 300
const BODY_CLASS = 'at-badges-on'
const TITLE_VAR = '--at-badge-content'

/**
 * Owns the attention-badge lifecycle (design §6.5): one shared RecordIndex
 * aggregation per dirty flush, pushed three ways — CM editors via effect,
 * reading view via badgeReading (wired in Task 5), titles via CSS var.
 * Dirty sources mirror apple-stats: record writes, vault changes in the log
 * folder, settings saves. NOT midnight: badges are all-time totals.
 */
export class BadgeRegistry implements BadgeViewRegistry {
	private lastModel: BadgeModel | null = null
	private views = new Set<EditorView>()
	private dirtyTimerId: number | null = null
	private titleTimerId: number | null = null
	private titleTimer2Id: number | null = null
	private observers = new Map<MarkdownView, MutationObserver>()

	constructor(private deps: BadgeRegistryDeps) {}

	markDirty(): void {
		if (this.dirtyTimerId !== null) window.clearTimeout(this.dirtyTimerId)
		this.dirtyTimerId = window.setTimeout(() => {
			this.dirtyTimerId = null
			void this.flush()
		}, DEBOUNCE_MS)
	}

	/** ViewPlugin lifecycle: a fresh editor gets the cached model immediately.
	    The dispatch MUST be deferred: add() runs inside the ViewPlugin
	    constructor, i.e. during a CM state update, where a reentrant dispatch
	    throws and kills the plugin instance (GUI verification 2026-12-13) */
	add(view: EditorView): void {
		this.views.add(view)
		const model = this.enabled() ? this.lastModel : null
		queueMicrotask(() => {
			if (this.views.has(view)) view.dispatch({ effects: badgeRefreshEffect.of(model) })
		})
	}

	remove(view: EditorView): void {
		this.views.delete(view)
	}

	currentModel(): BadgeModel | null {
		return this.lastModel
	}

	scheduleTitlePass(): void {
		if (this.titleTimerId !== null) window.clearTimeout(this.titleTimerId)
		if (this.titleTimer2Id !== null) window.clearTimeout(this.titleTimer2Id)
		// two taps: the reading view's title and sections mount late after a
		// leaf switch (spike 2026-12-13); the second tap catches slow renders
		this.titleTimerId = window.setTimeout(() => {
			this.titleTimerId = null
			this.viewPass()
		}, TITLE_DELAY_MS)
		this.titleTimer2Id = window.setTimeout(() => {
			this.titleTimer2Id = null
			this.viewPass()
		}, TITLE_DELAY_MS * 4)
	}

	/** titles + reading badges for the current leaves, without re-reading the index */
	private viewPass(): void {
		this.titlePass()
		void readingPass(this.deps.app, this.lastModel, this.enabled())
		this.watchPreviews()
	}

	/**
	 * Reading renders mount asynchronously (occluded windows throttle rAF);
	 * post-processor seeding and any timed pass can miss each other. A childList
	 * observer on each preview sizer fires whenever block wrappers mount or
	 * get replaced, guaranteeing a pass after the map is seeded. Badge spans
	 * live deeper than the sizer's direct children, so upserts never retrigger.
	 */
	private watchPreviews(): void {
		const live = new Set<MarkdownView>()
		for (const leaf of this.deps.app.workspace.getLeavesOfType('markdown')) {
			if (leaf.getRoot() !== this.deps.app.workspace.rootSplit) continue
			if (!(leaf.view instanceof MarkdownView)) continue
			if (leaf.view.getMode() !== 'preview') continue
			live.add(leaf.view)
			if (this.observers.has(leaf.view)) continue
			const sizer = leaf.view.containerEl.querySelector('.markdown-preview-sizer')
			if (sizer === null) continue
			const ob = new MutationObserver(() => this.scheduleTitlePass())
			ob.observe(sizer, { childList: true })
			this.observers.set(leaf.view, ob)
		}
		for (const [view, ob] of [...this.observers]) {
			if (!live.has(view)) {
				ob.disconnect()
				this.observers.delete(view)
			}
		}
	}

	dispose(): void {
		if (this.dirtyTimerId !== null) window.clearTimeout(this.dirtyTimerId)
		if (this.titleTimerId !== null) window.clearTimeout(this.titleTimerId)
		if (this.titleTimer2Id !== null) window.clearTimeout(this.titleTimer2Id)
		this.dirtyTimerId = null
		this.titleTimerId = null
		this.titleTimer2Id = null
		for (const doc of this.documents()) {
			doc.body.classList.remove(BODY_CLASS)
		}
		for (const view of this.markdownLeaves()) {
			const it = view.containerEl.querySelector<HTMLElement>('.inline-title')
			it?.style.removeProperty(TITLE_VAR)
			it?.removeAttribute('title')
			removeReadingBadges(view.containerEl)
		}
		for (const [view, ob] of [...this.observers]) {
			ob.disconnect()
			this.observers.delete(view)
		}
		for (const view of [...this.views]) {
			view.dispatch({ effects: badgeRefreshEffect.of(null) })
		}
		this.views.clear()
		this.lastModel = null
	}

	private enabled(): boolean {
		return this.deps.getSettings().showAttentionBadges
	}

	private async flush(): Promise<void> {
		try {
			const records = await this.deps.index.getAllRecords()
			const model = buildBadgeModel(records, this.deps.getSettings().author)
			this.lastModel = model
			this.syncBodyClass()
			const effective = this.enabled() ? model : null
			for (const view of [...this.views]) {
				view.dispatch({ effects: badgeRefreshEffect.of(effective) })
			}
			await readingPass(this.deps.app, model, this.enabled())
			this.titlePass()
			this.watchPreviews()
		} catch (e) {
			// a broken log folder must not take the editor down with it
			console.warn('Apple Timer: badge refresh failed', e)
		}
	}

	private syncBodyClass(): void {
		for (const doc of this.documents()) {
			doc.body.classList.toggle(BODY_CLASS, this.enabled())
		}
	}

	/** every window hosting a markdown leaf: popout windows have their own
	    document and need the body class too; with no leaf there is nothing
	    to decorate, so no seed document is required */
	private documents(): Document[] {
		const docs = new Set<Document>()
		for (const leaf of this.deps.app.workspace.getLeavesOfType('markdown')) {
			docs.add(leaf.view.containerEl.ownerDocument)
		}
		return [...docs]
	}

	/** root-split markdown leaves only: hover popovers are transient surfaces */
	private markdownLeaves(): MarkdownView[] {
		const out: MarkdownView[] = []
		for (const leaf of this.deps.app.workspace.getLeavesOfType('markdown')) {
			if (leaf.getRoot() !== this.deps.app.workspace.rootSplit) continue
			if (leaf.view instanceof MarkdownView) out.push(leaf.view)
		}
		return out
	}

	private titlePass(): void {
		this.syncBodyClass()
		const enabled = this.enabled()
		for (const view of this.markdownLeaves()) {
			const it = view.containerEl.querySelector<HTMLElement>('.inline-title')
			if (it === null) continue
			const entry = enabled && view.file !== null ? this.lastModel?.get(view.file.path) : undefined
			if (entry !== undefined) {
				it.style.setProperty(TITLE_VAR, JSON.stringify(noteBadgeText(entry)))
				it.setAttribute('title', noteBadgeTooltip(entry))
			} else {
				it.style.removeProperty(TITLE_VAR)
				it.removeAttribute('title')
			}
		}
	}
}