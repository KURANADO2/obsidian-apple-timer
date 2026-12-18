import { App, ItemView, Platform, TFile, WorkspaceLeaf } from 'obsidian'
import type { PresencePanelState } from '../presence/peerStore'
import type { InviteRowModel } from '../presence/invite'
import type { ReasonChip } from '../records/interruptions'
import type { Settings } from '../settings'
import type { SoundPlayer } from '../sound/sound'
import { clampDurationMs, durationStepMs, wheelSteps } from '../timer/duration'
import type { TimerEngine } from '../timer/engine'
import type { Anchor, TimerSnapshot } from '../types'
import { durationEditWhich, msToNextSecondBoundary, resolveRemaining } from './viewHelpers'
import { PanelDispatcher } from './panel/dispatcher'
import { createRingComponent } from './panel/ring'
import { createClockComponent } from './panel/clock'
import type { ClockComponent } from './panel/clock'
import { createPeersComponent } from './panel/peers'
import { createInviteRowComponent } from './panel/inviteRow'
import { createInteractionState } from './panel/interaction'
import type { InteractionState } from './panel/interaction'
import {
	createAnchorComponent,
	createApplesComponent,
	createButtonsComponent,
	createNoteComponent,
	createPhaseComponent,
	createStatsComponent,
	createTitleComponent,
	createWrapUpComponent,
} from './panel/structure'
import type { NoteComponent, TitleComponent } from './panel/structure'
import type { DispatcherSeams, PanelComponent, PanelCtx, PanelState } from './panel/types'

export const VIEW_TYPE = 'apple-timer-view'

export interface TimerViewCtx {
	engine: TimerEngine
	sound: SoundPlayer
	getSettings: () => Settings
	getTodayStats: () => { count: number; minutes: number }
	pickTaskAnchor(): Promise<Anchor | null>
	getActiveFileAnchor(): Anchor | null
	/** null = presence off (or watch off) → the peers section is not rendered */
	getPresence?: () => PresencePanelState | null
	/** sync-focus (design 2026-12-18): slim invite row state + actions from main */
	getSyncInvite?: () => InviteRowModel | null
	syncInviteAction?: (action: 'join' | 'leave' | 'ignore' | 'cancel') => void
	openInviteModal?: () => void
	/** wrap-up note (design 2026-12-17): pending flag + submit/dismiss actions from main */
	getWrapUpPending?: () => boolean
	submitWrapUp?: (text: string) => void
	dismissWrapUp?: () => void
	/** recent-reason chips (design 2026-12-17 §6): main reads the record index */
	getRecentReasons?: () => Promise<ReasonChip[]>
}

/** open (or focus) the timer panel in the right sidebar */
export async function activateTimerView(app: App): Promise<void> {
	const { workspace } = app
	let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0]
	if (!leaf) {
		const rightLeaf = workspace.getRightLeaf(false)
		if (!rightLeaf) return
		leaf = rightLeaf
		await leaf.setViewState({ type: VIEW_TYPE, active: true })
	}
	await workspace.revealLeaf(leaf)
}

export class TimerView extends ItemView {
	private ctx: TimerViewCtx

	// view-owned layout (not component DOM): the root carries the phase classes,
	// the ring center carries the dimmed class and the center-wide wheel gesture.
	// Null once torn down — renderStructure is inert on a closed view.
	private rootEl: HTMLElement | null = null
	private centerEl: HTMLElement | null = null

	private unsubscribe: (() => void) | null = null
	// every panel region is a component now (Tasks 2–5): ring animates on the frame
	// cadence, clock digits flip on the aligned second chain, peers recompute + diff
	// per second/structure, and the structural regions (buttons/apples/anchor/title/
	// stats/phase/note) update on the structure cadence. The dispatcher routes all three.
	private ringComponent: PanelComponent | null = null
	private clockComponent: ClockComponent | null = null
	private peersComponent: PanelComponent | null = null
	private inviteRowComponent: PanelComponent | null = null
	private phaseComponent: PanelComponent | null = null
	private anchorComponent: PanelComponent | null = null
	private titleComponent: TitleComponent | null = null
	private buttonsComponent: PanelComponent | null = null
	private noteComponent: NoteComponent | null = null
	private wrapUpComponent: PanelComponent | null = null
	private applesComponent: PanelComponent | null = null
	private statsComponent: PanelComponent | null = null
	private dispatcher: PanelDispatcher | null = null
	/** visibility signal (ruling R-d): re-arms the frame loop when a folded
	 * sidebar returns — without it the ring would stay frozen after the first hide */
	private visibilityObserver: IntersectionObserver | null = null
	/** the ownerDocument the cadences/observer were last bound to — a popout
	 * move swaps it under us with NO lifecycle callback (§8 R3③) */
	private seamsDoc: Document | null = null
	/** cached panel visibility (§8 R3②): the IntersectionObserver callback owns
	 * updates; the per-frame seam reads this boolean instead of getClientRects(),
	 * which forced a layout flush on EVERY frame while the DOM was dirty (the
	 * per-second setText writes). Seeded once from rects in observeVisibility
	 * for the gap before the first IO callback lands. */
	private panelVisible = true
	/** thin view-level interaction layer (§8 R4): shared flags + click-time DOM
	 * reads. The DOM getters stay live across a skeleton rebuild (popout/leaf reuse),
	 * so the layer always reaches the CURRENT title/note nodes.
	 *
	 * The non-null assertions encode a teardown invariant (T6 carry): these
	 * getters are only reached from click/keydown handlers on MOUNTED component
	 * DOM, and every such handler null-guards its component ctx before touching
	 * the layer. teardownPanel stops the dispatcher first, then disposes the
	 * components, which removes their DOM — detached nodes never fire click —
	 * so a getter can never run against a torn-down view. */
	private readonly interaction: InteractionState = createInteractionState({
		titleInput: () => this.titleComponent!.inputEl!,
		noteInput: () => this.noteComponent!.inputEl!,
		noteRow: () => this.noteComponent!.rowEl!,
		requestRender: () => this.requestRender(),
	})
	/** wheel delta accumulator — trackpad floods small deltas, notch fires past threshold */
	private wheelAcc = 0

	constructor(leaf: WorkspaceLeaf, ctx: TimerViewCtx) {
		super(leaf)
		this.ctx = ctx
	}

	getViewType(): string {
		return VIEW_TYPE
	}

	getDisplayText(): string {
		return 'Apple Timer'
	}

	getIcon(): string {
		return 'timer'
	}

	async onOpen(): Promise<void> {
		this.buildSkeleton()
		this.unsubscribe = this.ctx.engine.on(() => this.renderStructure())
		// countdown refresh aligned to the whole-second boundaries of the remaining
		// time, so the digit flips on the boundary and stray renders (presence
		// polls, engine events) can never advance it early; engine events still
		// refresh immediately. The timeout handle lives in the dispatcher (seams)
		this.scheduleClockTick()
		this.register(() => {
			this.teardownPanel()
		})
		this.renderStructure()
	}

	async onClose(): Promise<void> {
		this.teardownPanel()
		this.unsubscribe?.()
		this.unsubscribe = null
	}

	/** self-rescheduling tick: each fire lands on the next MM:SS flip boundary.
	 * The timer is parked behind the dispatcher's seams (dispose clears it);
	 * the fire assembles PanelState and routes the SECOND cadence only —
	 * structure follows discrete events (engine/presence/settings/workspace/
	 * day-change/UI actions), never the clock chain (design §5.3, T6) */
	private scheduleClockTick(): void {
		const snap = this.ctx.engine.getSnapshot()
		const delay = snap.running && snap.endsAtMs !== null
			? msToNextSecondBoundary(snap.endsAtMs - Date.now())
			: 1000 // idle/paused: nothing flips, keep the cheap 1s cadence
		this.dispatcher?.scheduleSecond(delay, () => this.onSecondFire())
	}

	private onSecondFire(): void {
		// a popout move may have happened since the last fire — the second chain
		// itself keeps firing from the old window (timers survive minimization),
		// so this is the fallback detection point when no structure event landed
		this.rebindOnWindowChange()
		const snap = this.ctx.engine.getSnapshot()
		const settings = this.ctx.getSettings()
		const total = this.ctx.engine.plannedTotalMs()
		const remaining = resolveRemaining(snap, total, Date.now())
		const stats = this.ctx.getTodayStats()
		// time cadence only: clock digits + peers model recompute/diff (R1).
		// No structure dispatch here — the components' change-detection gates
		// remain as defense, but the per-second path no longer touches them.
		this.dispatcher?.tickSecond(this.buildPanelState(snap, settings, total, remaining, stats))
		this.scheduleClockTick()
	}

	/** the discrete structure entry main.ts drives (requestRender): engine /
	 * persistence events, presence arrivals, settings saves, workspace anchor
	 * changes, day rollover — plus this view's own engine subscription and UI
	 * actions (Pick task) */
	requestRender(): void {
		this.renderStructure()
	}

	focusTitle(): void {
		this.titleComponent?.inputEl?.focus()
	}

	// ---- DOM skeleton (built once; components own their regions) ----

	private buildSkeleton(): void {
		// §8 R3③: a rebuild can land on a live instance (popout / leaf reuse) —
		// tear down the old dispatcher (kills its rAF loop) and components BEFORE
		// mounting fresh ones; the seams are re-created below so rAF rebinds to the
		// (possibly new) ownerDocument's window
		this.teardownPanel()
		const container = this.contentEl
		container.empty()
		// a rebuild can land on a live instance: a dangling editor field would blank
		// the clock and wedge click/wheel, and an armed note row would reopen on a
		// fresh skeleton — reset the shared flags (same rationale as 6c592bb).
		// pendingAnchor deliberately survives a rebuild (it is consumed by the next
		// Start, not tied to the DOM). Each component's mount resets its own caches.
		this.interaction.clockEditing = false
		this.interaction.noteArmed = false
		this.wheelAcc = 0
		container.addClass('at-panel')
		this.rootEl = container.createDiv({ cls: 'at-root' })

		// 1. progress ring — the SVG belongs to the continuous ring component;
		// the wrap layout stays view-owned. The dispatcher drives its frame cadence.
		const ringWrap = this.rootEl.createDiv({ cls: 'at-ring-wrap' })
		this.ringComponent = createRingComponent()
		this.ringComponent.mount(ringWrap, this.makePanelCtx())
		this.dispatcher = new PanelDispatcher(this.makeDispatcherSeams())
		this.seamsDoc = this.contentEl.ownerDocument
		this.dispatcher.register(this.ringComponent)
		this.observeVisibility()

		this.centerEl = ringWrap.createDiv({ cls: 'at-ring-center' })
		// 2. clock digits + in-place editor (per-second component); 3. phase label
		// (structure component). The center-wide wheel gesture stays view-owned: it
		// spans the whole center (not just the digits) and registerDomEvent ties it to
		// the ItemView lifecycle; it reads the shared clockEditing flag. Wheel needs
		// passive:false to preventDefault.
		this.clockComponent = createClockComponent()
		this.clockComponent.mount(this.centerEl, this.makePanelCtx())
		this.dispatcher.register(this.clockComponent)
		this.phaseComponent = createPhaseComponent()
		this.phaseComponent.mount(this.centerEl, this.makePanelCtx())
		this.dispatcher.register(this.phaseComponent)
		this.registerDomEvent(this.centerEl, 'wheel', (e) => this.onClockWheel(e), { passive: false })

		// sync-focus slim row directly under the ring (design 2026-12-18 §5.4)
		this.inviteRowComponent = createInviteRowComponent()
		this.inviteRowComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.inviteRowComponent)

		// 4. anchor row, 5. title input, 6. buttons, 7. quick-note row, 8. apples,
		// 9. today summary — each a structure component owning its DOM. Mounted in
		// this order so the root children keep the legacy layout order.
		this.anchorComponent = createAnchorComponent({
			onJump: () => this.jumpToAnchor(),
			onPick: () => void this.pickTask(),
		})
		this.anchorComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.anchorComponent)

		this.titleComponent = createTitleComponent()
		this.titleComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.titleComponent)

		this.buttonsComponent = createButtonsComponent({
			unlockSound: () => this.ctx.sound.unlock(),
			getActiveFileAnchor: () => this.ctx.getActiveFileAnchor(),
		})
		this.buttonsComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.buttonsComponent)

		this.noteComponent = createNoteComponent()
		this.noteComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.noteComponent)

		// wrap-up note row (design 2026-12-17): main-driven pending, after the quick-note
		this.wrapUpComponent = createWrapUpComponent()
		this.wrapUpComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.wrapUpComponent)

		this.applesComponent = createApplesComponent()
		this.applesComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.applesComponent)

		this.statsComponent = createStatsComponent()
		this.statsComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.statsComponent)

		// 10. peers (presence) — owned by the peers component (Task 4, ruling R1):
		// per-second model recompute + DOM diff, driven by BOTH dispatcher cadences.
		// Mounted last so its .at-peers container stays the last root child.
		this.peersComponent = createPeersComponent()
		this.peersComponent.mount(this.rootEl, this.makePanelCtx())
		this.dispatcher.register(this.peersComponent)
	}

	// ---- render ----

	/**
	 * the anchor shown in the summary row — and the jump target when it is
	 * clicked. Display and click MUST resolve identically, otherwise the row
	 * shows one note and jumping goes elsewhere (or nowhere).
	 */
	private displayAnchor(): Anchor | null {
		return (
			this.interaction.pendingAnchor ??
			this.ctx.engine.getSnapshot().anchor ??
			this.ctx.getActiveFileAnchor()
		)
	}

	/** assemble the dispatch snapshot and route the STRUCTURE cadence, then apply
	 * the view-owned layout (root phase classes + center dimmed). Every region's
	 * DOM is owned by its component and written in onStructure; the clock/ring
	 * components also refresh once here (ruling R-c) so a structure event never
	 * leaves the time display a beat behind. Inert once torn down. */
	private renderStructure(): void {
		const root = this.rootEl
		const center = this.centerEl
		if (!root || !center) return
		// popout moves fire workspace events → this is the immediate detection
		// point (the second chain is the ≤1s fallback)
		this.rebindOnWindowChange()
		const snap = this.ctx.engine.getSnapshot()
		const settings = this.ctx.getSettings()

		// a non-editable phase resets the wheel accumulator; the editor itself is
		// closed by the clock component's onStructure when durationEditable drops
		if (!this.ctx.engine.isDurationEditable()) this.wheelAcc = 0

		const total = this.ctx.engine.plannedTotalMs()
		const remaining = resolveRemaining(snap, total, Date.now())
		const stats = this.ctx.getTodayStats()
		this.dispatcher?.setFrameActive(snap.running)
		this.dispatcher?.dispatchStructure(this.buildPanelState(snap, settings, total, remaining, stats))

		// view-owned layout: phase classes on the root, dimmed on the ring center
		root.removeClass('at-phase-idle', 'at-phase-focus', 'at-phase-break')
		root.addClass(
			snap.phase === 'focus'
				? 'at-phase-focus'
				: snap.phase === 'idle'
					? 'at-phase-idle'
					: 'at-phase-break'
		)
		const dimmed = !snap.running && snap.phase !== 'idle'
		center.toggleClass('at-dimmed', dimmed)
	}

	// ---- panel component plumbing ----

	/** assemble the dispatch snapshot (§5.2). remainingDisplayMs carries what
	 * the digits show: the resolved remaining, or the live in-place edit value
	 * while the editor is open (unparseable half-typed text falls back to the
	 * resolved remaining — the digits themselves keep the raw text either way,
	 * the clock component's edit guard skips the write). */
	private buildPanelState(
		snap: TimerSnapshot,
		settings: Settings,
		totalMs: number,
		remainingMs: number,
		today: { count: number; minutes: number },
	): PanelState {
		return {
			phase: snap.phase,
			running: snap.running,
			endsAtMs: snap.endsAtMs,
			remainingMs,
			totalMs,
			remainingDisplayMs: this.interaction.clockEditing
				? (this.clockComponent?.editValueMs() ?? remainingMs)
				: remainingMs,
			interruptions: snap.interruptions,
			cycleIndex: snap.cycleIndex,
			cycleFallen: snap.cycleFallen,
			title: snap.title,
			anchor: this.displayAnchor(),
			settings,
			presence: this.ctx.getPresence?.() ?? null,
			syncInvite: this.ctx.getSyncInvite?.() ?? null,
			durationEditable: this.ctx.engine.isDurationEditable(),
			today,
			wrapUpPending: this.ctx.getWrapUpPending?.() ?? false,
		}
	}

	private makePanelCtx(): PanelCtx {
		return {
			engine: this.ctx.engine,
			getSettings: () => this.ctx.getSettings(),
			interaction: this.interaction,
			submitWrapUp: this.ctx.submitWrapUp,
			dismissWrapUp: this.ctx.dismissWrapUp,
			getRecentReasons: this.ctx.getRecentReasons,
			syncInviteAction: this.ctx.syncInviteAction,
			openInviteModal: this.ctx.openInviteModal,
		}
	}

	/** seams resolved against the view's CURRENT window (§8 R3①/③):
	 * moveLeafToPopout reuses this instance WITHOUT a skeleton rebuild and
	 * adopts contentEl into the popout document — a window captured here at
	 * build time would keep the rAF loop on the (possibly minimized) main
	 * window and freeze the popout ring. Every call lazily reads the live
	 * ownerDocument (detached / closed window falls back to the global one).
	 * Cancel calls target the ISSUING window: rAF/timeout ids are only valid in
	 * the window that produced them, and the dispatcher holds at most one
	 * pending handle per kind, so one tracked window per kind suffices. */
	private makeDispatcherSeams(): DispatcherSeams {
		const win = (): Window => this.contentEl.ownerDocument.defaultView ?? window
		let rafWin: Window | null = null
		let timeoutWin: Window | null = null
		return {
			now: () => Date.now(),
			raf: (cb) => { const w = win(); rafWin = w; return w.requestAnimationFrame(cb) },
			cancelRaf: (id) => { (rafWin ?? win()).cancelAnimationFrame(id); rafWin = null },
			setTimeout: (cb, ms) => { const w = win(); timeoutWin = w; return w.setTimeout(cb, ms) },
			clearTimeout: (id) => { (timeoutWin ?? win()).clearTimeout(id); timeoutWin = null },
			isVisible: () => this.isPanelVisible(),
		}
	}

	/** per-frame visibility seam (§8 R3②) — reads the IO-cached boolean, never
	 * geometry: a getClientRects() probe here forced a layout flush every frame
	 * while the DOM was dirty. R-d semantics unchanged: hidden stops the loop,
	 * the IO callback re-arms it (gated on running) when the sidebar unfolds. */
	private isPanelVisible(): boolean {
		return this.panelVisible
	}

	/** one-off geometry read, used ONLY to seed panelVisible at mount: a folded
	 * sidebar hides the container (no client rects, or zero size) */
	private panelRectsVisible(): boolean {
		const rects = this.containerEl.getClientRects()
		return rects.length > 0 && rects[0].width > 0 && rects[0].height > 0
	}

	/** §8 R3③ popout-move rebinding: moveLeafToPopout adopts contentEl into a
	 * new document on the SAME view instance (no buildSkeleton re-run, no
	 * lifecycle callback). Cheap identity check on every structure dispatch and
	 * second fire; on a swap:
	 * 1. rebuild the visibility observer — an IntersectionObserver belongs to
	 *    its creating window's realm, and observing a node adopted into another
	 *    document is unreliable (the folded-sidebar signal could go dead), so
	 *    re-create it against the new window; observeVisibility also re-seeds
	 *    the panelVisible cache from rects (the old realm's cache is stale)
	 * 2. re-arm both cadences on the new window: setFrameActive(false→running)
	 *    cancels the pending frame ON ITS ISSUING WINDOW (tracked in the seams)
	 *    and schedules on the current one; scheduleClockTick likewise moves the
	 *    second chain. Without the cancel-and-rearm, a frame parked on the
	 *    minimized main window would never fire, and armFrame would see the
	 *    stale pending handle and refuse to schedule on the new window. */
	private rebindOnWindowChange(): void {
		const doc = this.contentEl.ownerDocument
		if (doc === this.seamsDoc) return
		this.seamsDoc = doc
		this.visibilityObserver?.disconnect()
		this.visibilityObserver = null
		this.observeVisibility()
		const running = this.ctx.engine.getSnapshot().running
		this.dispatcher?.setFrameActive(false)
		this.dispatcher?.setFrameActive(running && this.isPanelVisible())
		this.scheduleClockTick()
	}

	/** ruling R-d: the dispatcher stops self-scheduling while hidden; this
	 * observer is the signal that re-arms the loop when the view becomes
	 * visible again (unfolded sidebar, restored popout). Its callback also
	 * maintains the panelVisible cache the per-frame seam reads. */
	private observeVisibility(): void {
		const win = this.contentEl.ownerDocument.defaultView ?? window
		this.panelVisible = this.panelRectsVisible()
		if (typeof win.IntersectionObserver !== 'function') {
			// Theoretical-only fallback: Obsidian always runs on Chromium, where
			// IntersectionObserver exists. If it were truly missing, visibility
			// stays constant true and the frame loop simply follows running
			// (setFrameActive) — a folded sidebar would burn frames, but no
			// secondary recovery signal is worth building for a path that cannot
			// occur in practice (YAGNI).
			this.panelVisible = true
			return
		}
		this.visibilityObserver = new win.IntersectionObserver((entries) => {
			this.panelVisible = entries.some((e) => e.isIntersecting)
			const running = this.ctx.engine.getSnapshot().running
			this.dispatcher?.setFrameActive(running && this.panelVisible)
		})
		this.visibilityObserver.observe(this.containerEl)
	}

	/** dispose order: visibility signal first, then the dispatcher (cancels any
	 * pending rAF AND the second-chain timeout), then the components (remove
	 * their DOM). Idempotent — safe from buildSkeleton re-entry, onClose and the
	 * registered unload hook alike. */
	private teardownPanel(): void {
		this.visibilityObserver?.disconnect()
		this.visibilityObserver = null
		this.dispatcher?.dispose()
		this.dispatcher = null
		this.seamsDoc = null
		// the layout refs go too: renderStructure is inert on a closed view
		// (a late refreshUI from main must not write detached nodes)
		this.rootEl = null
		this.centerEl = null
		this.ringComponent?.dispose()
		this.ringComponent = null
		this.clockComponent?.dispose()
		this.clockComponent = null
		this.peersComponent?.dispose()
		this.peersComponent = null
		this.phaseComponent?.dispose()
		this.phaseComponent = null
		this.anchorComponent?.dispose()
		this.anchorComponent = null
		this.titleComponent?.dispose()
		this.titleComponent = null
		this.buttonsComponent?.dispose()
		this.buttonsComponent = null
		this.noteComponent?.dispose()
		this.noteComponent = null
		this.wrapUpComponent?.dispose()
		this.wrapUpComponent = null
		this.applesComponent?.dispose()
		this.applesComponent = null
		this.statsComponent?.dispose()
		this.statsComponent = null
	}

	// ---- interactions (obsidian glue stays in the view; components own the DOM) ----

	/** wheel over the ring center in a waiting window → notch the duration directly */
	private onClockWheel(e: WheelEvent): void {
		if (this.interaction.clockEditing || !this.ctx.engine.isDurationEditable()) return
		e.preventDefault()
		// normalize line/page delta modes to pixels so the threshold means one gesture
		const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY
		const { acc, steps } = wheelSteps(this.wheelAcc, dy)
		this.wheelAcc = acc
		if (steps === 0) return
		const which = durationEditWhich(this.ctx.engine.getSnapshot().phase)
		const secondsMode = this.ctx.getSettings().secondsMode
		// Platform-aware so PHYSICAL scroll-up lengthens on both defaults (user
		// feedback 2026-12-14): Mac natural scrolling reports physical-up as
		// deltaY>0 (steps>0), Windows traditional reports it as deltaY<0 (steps<0).
		// Users who invert their OS scrolling setting will feel the opposite.
		const dir = Platform.isMacOS ? 1 : -1
		const next = clampDurationMs(
			this.ctx.engine.plannedTotalMs() + dir * steps * durationStepMs(which, secondsMode),
			which,
			secondsMode
		)
		this.ctx.engine.editPendingDuration(next)
	}

	private jumpToAnchor(): void {
		const anchor = this.displayAnchor()
		if (!anchor) return
		if (anchor.kind === 'task' && anchor.blockId) {
			const link = `${anchor.path.replace(/\.md$/, '')}#^${anchor.blockId}`
			void this.app.workspace.openLinkText(link, anchor.path, false)
			return
		}
		const file = this.app.vault.getAbstractFileByPath(anchor.path)
		if (file instanceof TFile) {
			void this.app.workspace.getLeaf(false).openFile(file)
		}
	}

	/** public: the pick-task command drives the same path as the panel button */
	async pickTask(): Promise<void> {
		const snap = this.ctx.engine.getSnapshot()
		if (snap.phase === 'focus') return
		const anchor = await this.ctx.pickTaskAnchor()
		if (!anchor) return
		this.interaction.pendingAnchor = anchor
		this.renderStructure()
	}
}
