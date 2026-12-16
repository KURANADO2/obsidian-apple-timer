import { App, ItemView, Platform, TFile, WorkspaceLeaf } from 'obsidian'
import { formatClock } from '../format/time'
import type { PresencePanelState } from '../presence/peerStore'
import type { Settings } from '../settings'
import type { SoundPlayer } from '../sound/sound'
import { clampDurationMs, durationStepMs, parseDurationInput, wheelSteps } from '../timer/duration'
import type { TimerEngine } from '../timer/engine'
import type { Anchor, Phase, TimerSnapshot } from '../types'
import type { TwigPrev } from './twigBlock'
import { renderTwigDom } from './twigBlock'
import type { AppleRenderState, TwigRenderState } from './viewHelpers'
import { appleRow, appleRenderUnchanged, buttonsSignature, interruptButtonLabel, msToNextSecondBoundary, noteKeyAction, peerCardModel, resolveRemaining, twigLayout, twigRenderUnchanged, twigRow } from './viewHelpers'
import { PanelDispatcher } from './panel/dispatcher'
import { createRingComponent } from './panel/ring'
import type { DispatcherSeams, InteractionState, PanelComponent, PanelCtx, PanelState } from './panel/types'

export const VIEW_TYPE = 'apple-timer-view'

const PHASE_LABEL: Record<Phase, string> = {
	idle: 'Ready',
	focus: 'Focus',
	shortBreak: 'Short break',
	longBreak: 'Long break',
}

/** connection dot tooltips (design §9.5.4) */
const CONN_TOOLTIP: Record<'ok' | 'retrying' | 'failed', string> = {
	ok: 'Relay reachable',
	retrying: 'Retrying…',
	failed: 'Relay unreachable — check settings',
}

export interface TimerViewCtx {
	engine: TimerEngine
	sound: SoundPlayer
	getSettings: () => Settings
	getTodayStats: () => { count: number; minutes: number }
	pickTaskAnchor(): Promise<Anchor | null>
	getActiveFileAnchor(): Anchor | null
	/** null = presence off (or watch off) → the peers section is not rendered */
	getPresence?: () => PresencePanelState | null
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

	private clockEl!: HTMLElement
	private phaseEl!: HTMLElement
	private centerEl!: HTMLElement
	private anchorTextEl!: HTMLElement
	private pickBtnEl!: HTMLButtonElement
	private titleInputEl!: HTMLInputElement
	private buttonsEl!: HTMLElement
	private noteRowEl!: HTMLElement
	private noteInputEl!: HTMLInputElement
	/** quick-note row armed by an Interrupted +1 click; per-view, dropped on phase leave */
	private noteArmed = false
	private applesEl!: HTMLElement
	private todayEl!: HTMLElement
	private peersEl!: HTMLElement
	private rootEl!: HTMLElement

	private unsubscribe: (() => void) | null = null
	/** continuous ring component + its dispatcher (Task 2 hybrid: the ring runs
	 * on the component cadences, everything else still lives in render();
	 * Tasks 3–6 migrate the remaining regions one by one) */
	private ringComponent: PanelComponent | null = null
	private dispatcher: PanelDispatcher | null = null
	/** visibility signal (ruling R-d): re-arms the frame loop when a folded
	 * sidebar returns — without it the ring would stay frozen after the first hide */
	private visibilityObserver: IntersectionObserver | null = null
	/** pending aligned countdown refresh (setTimeout chain, not a fixed-phase interval) */
	private clockTickId: number | null = null
	/** anchor picked while idle — consumed by the next Start */
	private pendingAnchor: Anchor | null = null
	/** true while the big clock digits are being edited in place (contenteditable) */
	private clockEditing = false
	/** wheel delta accumulator — trackpad floods small deltas, notch fires past threshold */
	private wheelAcc = 0
	/** twig animation diff baseline; null = first twig frame (no animation), reset when switching back to dots */
	private lastTwigState: TwigPrev | null = null
	/** last BUILT twig render state (full row + interval); equal state skips the DOM rebuild so in-flight animations survive same-tick re-renders (fix D1) */
	private lastTwigRender: TwigRenderState | null = null
	/** last BUILT dots render state (row + interval); equal state skips the DOM rebuild so the pulse animation keeps its own 1.2s cadence instead of restarting on every clock tick / presence poll */
	private lastAppleRender: AppleRenderState | null = null
	/** last BUILT button row signature + its container; equal signature on the SAME
	 * container skips the rebuild, so a click straddling a tick re-render keeps its
	 * mousedown target alive (a rebuilt button never receives that click). A fresh
	 * container (skeleton rebuild on popout/leaf reuse) always rebuilds. */
	private lastButtonsSig: string | null = null
	private lastButtonsHost: HTMLElement | null = null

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
		this.unsubscribe = this.ctx.engine.on(() => this.render())
		// countdown refresh aligned to the whole-second boundaries of the remaining
		// time, so the digit flips on the boundary and stray renders (presence
		// polls, engine events) can never advance it early; engine events still
		// refresh immediately
		this.scheduleClockTick()
		this.register(() => {
			this.clearClockTick()
			this.teardownPanel()
		})
		this.render()
	}

	async onClose(): Promise<void> {
		this.clearClockTick()
		this.teardownPanel()
		this.unsubscribe?.()
		this.unsubscribe = null
	}

	private clearClockTick(): void {
		if (this.clockTickId !== null) {
			window.clearTimeout(this.clockTickId)
			this.clockTickId = null
		}
	}

	/** self-rescheduling tick: each fire lands on the next MM:SS flip boundary */
	private scheduleClockTick(): void {
		const snap = this.ctx.engine.getSnapshot()
		const delay = snap.running && snap.endsAtMs !== null
			? msToNextSecondBoundary(snap.endsAtMs - Date.now())
			: 1000 // idle/paused: nothing flips, keep the cheap 1s cadence
		this.clockTickId = window.setTimeout(() => {
			this.clockTickId = null
			this.render()
			this.scheduleClockTick()
		}, delay)
	}

	/** Task 11 wiring calls this after engine/persistence events */
	requestRender(): void {
		this.render()
	}

	focusTitle(): void {
		this.titleInputEl?.focus()
	}

	// ---- DOM skeleton (built once; render() only updates values) ----

	private buildSkeleton(): void {
		// §8 R3③: a rebuild can land on a live instance (popout / leaf reuse) —
		// tear down the old dispatcher (kills its rAF loop) and ring component
		// BEFORE mounting fresh ones; the seams are re-created below so rAF
		// rebinds to the (possibly new) ownerDocument's window
		this.teardownPanel()
		const container = this.contentEl
		container.empty()
		// the skeleton rebuild wipes the twig/dots DOM, so the diff/render caches
		// must go too: otherwise an unchanged-state render would early-return via
		// twigRenderUnchanged/appleRenderUnchanged and leave the fresh row blank
		// until the next engine state change (no-op on first open — caches start null)
		this.lastTwigState = null
		this.lastTwigRender = null
		this.lastAppleRender = null
		// a rebuild can land on a live instance (popout / leaf reuse): a dangling
		// editor field would blank the clock and wedge click/wheel — reset alongside
		// the twig caches (same rationale as 6c592bb)
		this.clockEditing = false
		this.wheelAcc = 0
		this.noteArmed = false
		container.addClass('at-panel')
		this.rootEl = container.createDiv({ cls: 'at-root' })

		// 1. progress ring — the SVG belongs to the continuous ring component;
		// the wrap layout and the centered clock/phase stay view-owned (clock
		// migrates in Task 3). The dispatcher drives its frame cadence.
		const ringWrap = this.rootEl.createDiv({ cls: 'at-ring-wrap' })
		this.ringComponent = createRingComponent()
		this.ringComponent.mount(ringWrap, this.makePanelCtx())
		this.dispatcher = new PanelDispatcher(this.makeDispatcherSeams())
		this.dispatcher.register(this.ringComponent)
		this.observeVisibility()

		this.centerEl = ringWrap.createDiv({ cls: 'at-ring-center' })
		this.clockEl = this.centerEl.createDiv({ cls: 'at-clock' })
		this.phaseEl = this.centerEl.createDiv({ cls: 'at-phase' })
		// one-shot duration edit: click edits the big digits IN PLACE (contenteditable),
		// wheel notches adjust directly (design 2026-12-14, user feedback 2026-12-14).
		// Wheel needs passive:false to preventDefault.
		this.clockEl.addEventListener('click', () => this.openClockEditor())
		this.clockEl.addEventListener('keydown', (e) => this.onClockKeydown(e))
		this.clockEl.addEventListener('blur', () => this.commitClockEditor())
		this.registerDomEvent(this.centerEl, 'wheel', (e) => this.onClockWheel(e), { passive: false })

		// 3. anchor row (display + jump on text click, task picker button)
		const anchorRow = this.rootEl.createDiv({ cls: 'at-anchor-row' })
		this.anchorTextEl = anchorRow.createSpan({ cls: 'at-anchor-text' })
		this.anchorTextEl.addEventListener('click', () => this.jumpToAnchor())
		this.pickBtnEl = anchorRow.createEl('button', { cls: 'at-anchor-pick', text: 'Pick task' })
		this.pickBtnEl.addEventListener('click', () => void this.pickTask())

		// 4. title input (persists across renders — never rebuilt, keeps caret)
		this.titleInputEl = this.rootEl.createEl('input', { cls: 'at-title' })
		this.titleInputEl.type = 'text'
		this.titleInputEl.placeholder = 'What are you working on? (optional)'
		this.titleInputEl.addEventListener('input', () => {
			const phase = this.ctx.engine.getSnapshot().phase
			if (phase === 'idle' || phase === 'focus') {
				this.ctx.engine.setTitle(this.titleInputEl.value)
			}
		})

		// 5. buttons, 6. apples, 7. today summary, 8. peers (presence)
		this.buttonsEl = this.rootEl.createDiv({ cls: 'at-buttons' })
		// quick-note row (design 2026-12-15): lives in the once-built skeleton so the
		// per-second re-render never eats half-typed text; hidden until armed.
		// Two lines: the input owns the full row width so the placeholder stays
		// fully visible; the actions line carries a persistent skip hint
		this.noteRowEl = this.rootEl.createDiv({ cls: 'at-note-row' })
		const noteInputLine = this.noteRowEl.createDiv({ cls: 'at-note-line-input' })
		this.noteInputEl = noteInputLine.createEl('input', { cls: 'at-note-input' })
		this.noteInputEl.type = 'text'
		this.noteInputEl.placeholder = 'What pulled you away? (optional)'
		this.noteInputEl.addEventListener('keydown', (e) => this.onNoteKeydown(e))
		const noteActionsLine = this.noteRowEl.createDiv({ cls: 'at-note-line-actions' })
		const noteBtn = (label: string, tip: string, type: 'internal' | 'external'): void => {
			const btn = noteActionsLine.createEl('button', { cls: 'at-note-btn', text: label })
			btn.setAttribute('title', tip)
			btn.setAttribute('aria-label', tip)
			btn.addEventListener('click', () => {
				this.ctx.engine.noteInterruption(this.noteInputEl.value, type)
				this.disarmNote()
			})
		}
		noteBtn('Internal', 'I remembered something', 'internal')
		noteBtn('External', 'Someone interrupted me', 'external')
		noteActionsLine.createEl('span', { cls: 'at-note-hint', text: 'Esc = count only' })
		this.applesEl = this.rootEl.createDiv({ cls: 'at-apples' })
		this.todayEl = this.rootEl.createDiv({ cls: 'at-today' })
		this.peersEl = this.rootEl.createDiv({ cls: 'at-peers' })
	}

	// ---- render ----

	/**
	 * the anchor shown in the summary row — and the jump target when it is
	 * clicked. Display and click MUST resolve identically, otherwise the row
	 * shows one note and jumping goes elsewhere (or nowhere).
	 */
	private displayAnchor(): Anchor | null {
		return (
			this.pendingAnchor ??
			this.ctx.engine.getSnapshot().anchor ??
			this.ctx.getActiveFileAnchor()
		)
	}

	private render(): void {
		if (!this.rootEl) return
		const snap = this.ctx.engine.getSnapshot()
		const settings = this.ctx.getSettings()

		// the editor only lives in waiting windows; a phase change underneath it
		// (auto-start, another window) closes it without committing
		const editable = this.ctx.engine.isDurationEditable()
		if (this.clockEditing && !editable) this.cancelClockEdit()
		if (!editable) this.wheelAcc = 0

		// ring + clock + phase label — the planned total is override-aware, so an
		// edited waiting phase still shows a full ring
		const total = this.ctx.engine.plannedTotalMs()
		const remaining = resolveRemaining(snap, total, Date.now())
		const stats = this.ctx.getTodayStats()
		// the ring migrated to the continuous component (Task 2): the structure
		// dispatch sets the current offset once (ruling R-c — immediate sync,
		// running included) and the shared rAF loop animates it while running;
		// render() no longer touches the ring DOM. Hybrid cadence note: until
		// Task 3 splits the clock chain, every render (engine event OR 1s tick)
		// dispatches structure — the ring's one-shot write is idempotent with
		// its per-frame writes, so the per-second dispatch is harmless.
		this.dispatcher?.setFrameActive(snap.running)
		this.dispatcher?.dispatchStructure(this.buildPanelState(snap, settings, total, remaining, stats))
		if (!this.clockEditing) this.clockEl.setText(formatClock(remaining))
		this.clockEl.toggleClass('at-clock-editable', editable && !this.clockEditing)
		this.phaseEl.setText(PHASE_LABEL[snap.phase])

		this.rootEl.removeClass('at-phase-idle', 'at-phase-focus', 'at-phase-break')
		this.rootEl.addClass(
			snap.phase === 'focus'
				? 'at-phase-focus'
				: snap.phase === 'idle'
					? 'at-phase-idle'
					: 'at-phase-break'
		)
		// paused or waiting-to-start → dimmed
		const dimmed = !snap.running && snap.phase !== 'idle'
		this.centerEl.toggleClass('at-dimmed', dimmed)

		// anchor row — a freshly picked anchor wins over the finished session's
		// (during focus picking is disabled, so pendingAnchor is null then);
		// idle falls back to the active note, and clicking always jumps to
		// exactly what is displayed
		const anchor = this.displayAnchor()
		this.anchorTextEl.setText(anchor?.display ?? 'No anchor')
		this.anchorTextEl.toggleClass('at-clickable', anchor !== null)
		// a focus session in progress is never re-anchored (spec §8.5.4)
		this.pickBtnEl.disabled = snap.phase === 'focus'

		// title input: editable in idle and focus only
		this.titleInputEl.disabled = snap.phase !== 'idle' && snap.phase !== 'focus'
		// activeDocument, not document: this view can live in a popout window,
		// where the global document is the main window's and activeElement would
		// never match the title input (declared as a global by the obsidian typings)
		if (activeDocument.activeElement !== this.titleInputEl && this.titleInputEl.value !== snap.title) {
			this.titleInputEl.value = snap.title
		}

		this.renderButtons(snap)
		// quick-note row: armed only while focusing; a phase change underneath drops
		// uncommitted text (the count already lives in the engine)
		if (this.noteArmed && snap.phase !== 'focus') this.disarmNote()
		this.noteRowEl.toggleClass('at-note-open', this.noteArmed && snap.phase === 'focus')
		this.renderApples(snap, settings)

		this.todayEl.setText(`${stats.count} done · ${stats.minutes} min today`)

		this.renderPeers()
	}

	// ---- panel component plumbing (Task 2 hybrid; grows as Tasks 3–6 migrate) ----

	/** assemble the dispatch snapshot (§5.2). Only the ring consumes it so far;
	 * remainingDisplayMs mirrors remainingMs until Task 3 defines the in-place
	 * clock-edit display semantics. */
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
			remainingDisplayMs: remainingMs,
			interruptions: snap.interruptions,
			cycleIndex: snap.cycleIndex,
			cycleFallen: snap.cycleFallen,
			title: snap.title,
			anchor: this.displayAnchor(),
			settings,
			presence: this.ctx.getPresence?.() ?? null,
			durationEditable: this.ctx.engine.isDurationEditable(),
			today,
		}
	}

	private makePanelCtx(): PanelCtx {
		return {
			engine: this.ctx.engine,
			getSettings: () => this.ctx.getSettings(),
			// live read-through to the view's editor flag; Task 5 lands the full
			// shared interaction layer (pendingAnchor / noteArmed / …) here
			interaction: this.interactionReadThrough(this),
		}
	}

	/** this-as-argument (not a local alias) keeps the getter live: the object
	 * reads the view's CURRENT clockEditing, never a mount-time copy */
	private interactionReadThrough(view: TimerView): InteractionState {
		return {
			get clockEditing(): boolean {
				return view.clockEditing
			},
		}
	}

	/** seams bound to THIS view's own window (§8 R3①): a popout animates with
	 * its own rAF even while the main window is minimized. Re-created on every
	 * buildSkeleton — never a cached global window (ruling R-b). */
	private makeDispatcherSeams(): DispatcherSeams {
		const win = this.contentEl.ownerDocument.defaultView ?? window
		return {
			now: () => Date.now(),
			raf: (cb) => win.requestAnimationFrame(cb),
			cancelRaf: (id) => win.cancelAnimationFrame(id),
			setTimeout: (cb, ms) => win.setTimeout(cb, ms),
			clearTimeout: (id) => win.clearTimeout(id),
			isVisible: () => this.isPanelVisible(),
		}
	}

	/** lightweight per-frame visibility probe (§8 R3②): a folded sidebar hides
	 * the container (no client rects, or zero size) — cheap geometry read, no
	 * frames burned while hidden */
	private isPanelVisible(): boolean {
		const rects = this.containerEl.getClientRects()
		return rects.length > 0 && rects[0].width > 0 && rects[0].height > 0
	}

	/** ruling R-d: the dispatcher stops self-scheduling while hidden; this
	 * observer is the signal that re-arms the loop when the view becomes
	 * visible again (unfolded sidebar, restored popout). */
	private observeVisibility(): void {
		const win = this.contentEl.ownerDocument.defaultView ?? window
		if (typeof win.IntersectionObserver !== 'function') return
		this.visibilityObserver = new win.IntersectionObserver(() => {
			const running = this.ctx.engine.getSnapshot().running
			this.dispatcher?.setFrameActive(running && this.isPanelVisible())
		})
		this.visibilityObserver.observe(this.containerEl)
	}

	/** dispose order: visibility signal first, then the dispatcher (cancels any
	 * pending rAF), then the component (removes its SVG). Idempotent — safe from
	 * buildSkeleton re-entry, onClose and the registered unload hook alike. */
	private teardownPanel(): void {
		this.visibilityObserver?.disconnect()
		this.visibilityObserver = null
		this.dispatcher?.dispose()
		this.dispatcher = null
		this.ringComponent?.dispose()
		this.ringComponent = null
	}

	/**
	 * Peers section (design §9.5): one card per person, rebuilt every render —
	 * the 1s heartbeat re-calls this, so peer countdowns interpolate per second
	 * without waiting for the next poll. Master switch (or watch) off → the
	 * whole section disappears, zero UI trace.
	 */
	private renderPeers(): void {
		const state = this.ctx.getPresence?.() ?? null
		if (state === null) {
			this.peersEl.empty()
			this.peersEl.addClass('at-hidden')
			return
		}
		this.peersEl.removeClass('at-hidden')
		this.peersEl.empty()

		const head = this.peersEl.createDiv({ cls: 'at-peers-head' })
		head.createSpan({ cls: 'at-peers-title', text: 'Peers' })
		const conn = head.createSpan({ cls: `at-conn-dot at-conn-${state.connection}` })
		conn.setAttribute('aria-label', CONN_TOOLTIP[state.connection])
		conn.setAttribute('title', CONN_TOOLTIP[state.connection])

		if (state.persons.length === 0) {
			this.peersEl.createDiv({
				cls: 'at-peers-empty',
				text: 'No peers yet — share your pairing string from Settings',
			})
			return
		}

		for (const person of state.persons) {
			const model = peerCardModel(person)
			const card = this.peersEl.createDiv({ cls: 'at-peer-card' })
			if (person.stale) card.addClass('at-peer-stale')
			card.createSpan({ cls: `at-peer-dot ${model.dotClass}` })
			const nameEl = card.createSpan({ cls: 'at-peer-name', text: person.name })
			if (model.deviceHint !== null) {
				nameEl.createSpan({ cls: 'at-peer-devices', text: ` · ${model.deviceHint}` })
			}
			card.createSpan({ cls: 'at-peer-phase', text: model.phaseLabel })
			if (model.clockText !== '') {
				card.createSpan({ cls: 'at-peer-clock', text: model.clockText })
			}
			card.createDiv({ cls: 'at-peer-today', text: model.todayText })
			if (model.title !== null) {
				card.createDiv({ cls: 'at-peer-title', text: model.title })
			}
			if (model.task !== null) {
				card.createDiv({ cls: 'at-peer-task', text: model.task })
			}
			if (model.lastSeenText !== null) {
				card.createDiv({ cls: 'at-peer-lastseen', text: model.lastSeenText })
			}
		}
	}

	private renderButtons(snap: TimerSnapshot): void {
		// same row on the same container → keep the nodes; every handler reads live
		// state (title input, pendingAnchor, engine) at CLICK time, never at build time
		const sig = buttonsSignature(snap, this.ctx.engine.isDurationEditable())
		if (sig === this.lastButtonsSig && this.lastButtonsHost === this.buttonsEl) return
		this.lastButtonsSig = sig
		this.lastButtonsHost = this.buttonsEl
		this.buttonsEl.empty()
		const add = (label: string, cls: string, onClick: () => void): void => {
			const btn = this.buttonsEl.createEl('button', { cls: `at-btn ${cls}`, text: label })
			btn.addEventListener('click', onClick)
		}

		if (snap.phase === 'idle') {
			add('Start', 'at-primary', () => {
				this.ctx.sound.unlock()
				this.ctx.engine.startFocus({
					title: this.titleInputEl.value,
					anchor: this.pendingAnchor ?? this.ctx.getActiveFileAnchor(),
				})
				this.pendingAnchor = null
			})
			return
		}

		if (snap.phase === 'focus') {
			if (snap.running) {
				add('Pause', 'at-primary', () => this.ctx.engine.pause())
			} else {
				add('Resume', 'at-primary', () => {
					this.ctx.sound.unlock()
					this.ctx.engine.start()
				})
			}
			add('Abandon', 'at-danger', () => this.ctx.engine.abandon())
			add(interruptButtonLabel(snap.interruptions), '', () => {
				this.ctx.engine.registerInterruption()
				this.noteArmed = true
				this.noteInputEl.value = ''
				this.noteRowEl.addClass('at-note-open')
				this.noteInputEl.focus()
			})
			return
		}

		// break phases
		if (snap.running) {
			add('Pause', 'at-primary', () => this.ctx.engine.pause())
		} else if (snap.remainingMs !== null && this.ctx.engine.isDurationEditable()) {
			add('Start break', 'at-primary', () => {
				this.ctx.sound.unlock()
				this.ctx.engine.start()
			})
		} else {
			add('Resume', 'at-primary', () => {
				this.ctx.sound.unlock()
				this.ctx.engine.start()
			})
		}
		add('Skip break', '', () => this.ctx.engine.skipBreak())
	}

	/** collapse the quick-note row and clear its input (count stays in the engine) */
	private disarmNote(): void {
		this.noteArmed = false
		this.noteInputEl.value = ''
		this.noteRowEl.removeClass('at-note-open')
	}

	/** Enter with text = unclassified submit; empty Enter / Esc = count-only skip.
	 * IME composition keys never act — confirming/cancelling candidates belongs
	 * to the input method, and a wrong submit is permanent in the append-only log */
	private onNoteKeydown(e: KeyboardEvent): void {
		const action = noteKeyAction(e, this.noteInputEl.value)
		if (action === 'ignore') return
		e.preventDefault()
		if (action === 'submit') this.ctx.engine.noteInterruption(this.noteInputEl.value, null)
		this.disarmNote()
	}

	private renderApples(snap: TimerSnapshot, settings: Settings): void {
		if (settings.panelCycleStyle === 'twig') {
			// switching to twig replaces the dots DOM; reset the dots cache so a
			// later return to dots rebuilds (first frame, pulse starts fresh)
			this.lastAppleRender = null
			const state = twigRow(settings.longBreakInterval, snap.cycleIndex, snap.cycleFallen, snap.phase === 'focus' && snap.running)
			const render: TwigRenderState = { interval: settings.longBreakInterval, state }
			// full state unchanged → keep the mounted SVG and its in-flight
			// pop/drop/pulse animations; engine events, clock ticks and heartbeats
			// re-render several times per second boundary, and rebuilding here
			// used to kill the increment animations within milliseconds (D1)
			if (twigRenderUnchanged(this.lastTwigRender, render)) return
			const layout = twigLayout(settings.longBreakInterval)
			this.applesEl.empty()
			this.lastTwigState = renderTwigDom(this.applesEl, state, layout, this.lastTwigState)
			this.lastTwigRender = render
			return
		}
		// dots: pixel-identical legacy look; switching back resets both twig
		// caches so a later return to twig rebuilds calmly (first frame, no pop)
		this.lastTwigState = null
		this.lastTwigRender = null
		const state = appleRow(settings.longBreakInterval, snap.cycleIndex, snap.phase === 'focus' && snap.running)
		const render: AppleRenderState = { interval: settings.longBreakInterval, state }
		// full state unchanged → keep the mounted dots and their running pulse
		// animation; rebuilding on every clock tick (1s) and presence poll (3s)
		// restarted the 1.2s at-pulse from 0%, so the blink cadence followed the
		// render cadence — the mid-second poll split one gap into two fast blinks
		if (appleRenderUnchanged(this.lastAppleRender, render)) return
		this.applesEl.empty()
		for (let i = 0; i < settings.longBreakInterval; i++) {
			const apple = this.applesEl.createDiv({ cls: 'at-apple' })
			if (i < state.filled) apple.addClass('at-filled')
			if (state.pulsingIndex === i) apple.addClass('at-pulsing')
		}
		this.lastAppleRender = render
	}

	// ---- interactions ----

	/** which duration the waiting window edits: idle → next focus, break → this break */
	private editWhich(): 'focus' | 'break' {
		return this.ctx.engine.getSnapshot().phase === 'idle' ? 'focus' : 'break'
	}

	/** click on the clock in a waiting window → edit the big digits IN PLACE via
	 *  contenteditable: same metrics and same position, no separate narrow box
	 *  (user feedback 2026-12-14: the old appended input sat below and truncated) */
	private openClockEditor(): void {
		if (this.clockEditing || !this.ctx.engine.isDurationEditable()) return
		this.clockEditing = true
		this.clockEl.contentEditable = 'plaintext-only'
		this.clockEl.addClass('at-clock-editing')
		this.clockEl.focus()
		// select all so the first keystroke replaces the whole MM:SS
		const doc = this.clockEl.ownerDocument
		const sel = doc.defaultView?.getSelection()
		if (sel) {
			const range = doc.createRange()
			range.selectNodeContents(this.clockEl)
			sel.removeAllRanges()
			sel.addRange(range)
		}
	}

	private onClockKeydown(e: KeyboardEvent): void {
		if (!this.clockEditing) return
		if (e.key === 'Enter') {
			e.preventDefault()
			this.commitClockEditor()
		} else if (e.key === 'Escape') {
			e.preventDefault()
			this.cancelClockEdit()
		}
	}

	/** parse + clamp + hand to the engine; invalid input just restores the clock */
	private commitClockEditor(): void {
		if (!this.clockEditing) return
		const ms = parseDurationInput(this.clockEl.getText())
		this.endClockEdit()
		if (ms === null) {
			this.render()
			return
		}
		const which = this.editWhich()
		this.ctx.engine.editPendingDuration(clampDurationMs(ms, which, this.ctx.getSettings().secondsMode))
	}

	/** Esc or a phase change underneath: restore the clock, engine untouched */
	private cancelClockEdit(): void {
		if (!this.clockEditing) return
		this.endClockEdit()
		this.render()
	}

	/** teardown only; clears the flag FIRST so a trailing blur is inert (RF5) */
	private endClockEdit(): void {
		this.clockEditing = false
		this.clockEl.contentEditable = 'false'
		this.clockEl.removeClass('at-clock-editing')
	}

	/** wheel over the ring center in a waiting window → notch the duration directly */
	private onClockWheel(e: WheelEvent): void {
		if (this.clockEditing || !this.ctx.engine.isDurationEditable()) return
		e.preventDefault()
		// normalize line/page delta modes to pixels so the threshold means one gesture
		const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY
		const { acc, steps } = wheelSteps(this.wheelAcc, dy)
		this.wheelAcc = acc
		if (steps === 0) return
		const which = this.editWhich()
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

	private async pickTask(): Promise<void> {
		const snap = this.ctx.engine.getSnapshot()
		if (snap.phase === 'focus') return
		const anchor = await this.ctx.pickTaskAnchor()
		if (!anchor) return
		this.pendingAnchor = anchor
		this.render()
	}
}
