import type {
	Anchor,
	InterruptionNote,
	Phase,
	RestartResolution,
	SessionRecord,
	TimerConfig,
	TimerEvent,
	TimerEventType,
	TimerSnapshot,
} from '../types'
type Listener = (event: TimerEvent) => void

const MINUTE_MS = 60_000

/**
 * Pure timer state machine (focus/break cycles). Zero obsidian imports — all time comes from an
 * injectable `now()` so tests drive a fake clock.
 *
 * Invariants:
 * - running === true  → endsAtMs is the absolute end moment, remainingMs is null
 * - running === false, phase !== 'idle' → remainingMs holds the remaining (or full,
 *   for a not-yet-started break) milliseconds, endsAtMs is null
 * - illegal calls are silent no-ops (never throw)
 */
export class TimerEngine {
	private config: TimerConfig
	private now: () => number
	private listeners = new Set<Listener>()

	private phase: Phase = 'idle'
	private running = false
	private endsAtMs: number | null = null
	private remainingMs: number | null = null
	private startedAtMs: number | null = null
	private cycleIndex = 0
	/** abandoned focuses in the current cycle — resets exactly where cycleIndex does */
	private cycleFallen = 0
	private title = ''
	private anchor: Anchor | null = null
	private interruptions = 0
	/** quick-note 一期：已提交的中断速记；随快照存活重启 */
	private interruptionNotes: InterruptionNote[] = []
	/** 一次性速记槽位：registerInterruption 记下点击时刻，noteInterruption 消耗它 */
	private pendingNoteAtMs: number | null = null

	/** title/anchor of the last COMPLETED focus — inherited by auto-started focuses */
	private lastCompleted: { title: string; anchor: Anchor | null } | null = null
	/** planned length of the current phase (focus or break) as fixed when it began
	 *  (immune to later setConfig, which only affects subsequent phases);
	 *  a waiting break's planned length follows editPendingDuration overrides */
	private sessionTotalMs = 0
	/** one-shot override for the NEXT focus, set while idle; consumed by startFocus */
	private pendingFocusMs: number | null = null
	/** false while a break sits un-started; decides 'break-started' vs 'resumed' */
	private hasStartedCurrentPhase = false

	constructor(config: TimerConfig, now: () => number = Date.now) {
		this.config = config
		this.now = now
	}

	on(cb: Listener): () => void {
		this.listeners.add(cb)
		return () => {
			this.listeners.delete(cb)
		}
	}

	startFocus(opts: { title?: string; anchor?: Anchor | null }): void {
		if (this.phase !== 'idle') return
		const now = this.now()
		this.phase = 'focus'
		this.running = true
		this.startedAtMs = now
		this.sessionTotalMs = this.pendingFocusMs ?? this.config.focusMinutes * MINUTE_MS
		this.pendingFocusMs = null
		this.endsAtMs = now + this.sessionTotalMs
		this.remainingMs = null
		this.title = opts.title ?? ''
		this.anchor = opts.anchor ?? null
		this.interruptions = 0
		this.interruptionNotes = []
		this.pendingNoteAtMs = null
		this.hasStartedCurrentPhase = true
		this.emit('focus-started')
	}

	/** resume a paused phase, or begin a break that is waiting to start */
	start(): void {
		if (this.running || this.phase === 'idle' || this.remainingMs === null) return
		this.endsAtMs = this.now() + this.remainingMs
		this.remainingMs = null
		this.running = true
		const resuming = this.hasStartedCurrentPhase
		this.hasStartedCurrentPhase = true
		this.emit(resuming ? 'resumed' : 'break-started')
	}

	pause(): void {
		if (!this.running || this.endsAtMs === null) return
		this.remainingMs = Math.max(0, this.endsAtMs - this.now())
		this.endsAtMs = null
		this.running = false
		this.emit('paused')
	}

	abandon(): void {
		if (this.phase !== 'focus') return
		const now = this.now()
		const remaining = this.running && this.endsAtMs !== null
			? Math.max(0, this.endsAtMs - now)
			: this.remainingMs ?? this.sessionTotalMs
		const activeMs = Math.max(0, this.sessionTotalMs - remaining)
		const record = this.buildRecord('abandoned', now, Math.floor(activeMs / MINUTE_MS))
		this.cycleFallen++
		this.resetToIdle()
		this.emit('focus-abandoned', record)
	}

	skipBreak(autoStart = true): void {
		if (this.phase !== 'shortBreak' && this.phase !== 'longBreak') return
		const wasLong = this.phase === 'longBreak'
		this.resetToIdle()
		if (wasLong) {
			this.cycleIndex = 0
			this.cycleFallen = 0
		}
		this.emit('break-skipped')
		// an immediate anchored start (right-click during a break) suppresses
		// the inherited auto-start, which would steal the new session
		if (autoStart) this.autoStartFocusIfEnabled()
	}

	registerInterruption(): void {
		if (this.phase !== 'focus') return
		this.interruptions++
		this.pendingNoteAtMs = this.now()
		this.emit('interruption')
	}

	/**
	 * Attach an optional quick-note to the LAST counted interruption. One-shot:
	 * the click opened exactly one slot, so a second submit (e.g. two panels
	 * racing) is a silent no-op. The note keeps the CLICK instant, not the
	 * submit instant. Illegal calls are silent no-ops.
	 */
	noteInterruption(text: string, type: 'internal' | 'external' | null): void {
		if (this.phase !== 'focus' || this.pendingNoteAtMs === null) return
		const trimmed = text.trim()
		// degenerate submit (no text, no type) = count-only skip: consume the slot,
		// add nothing, emit nothing (spec §4.5; design 2026-12-17 §7 minor 1).
		// sanitizeTitle never empties non-whitespace, so trim alone decides emptiness.
		if (trimmed === '' && type === null) {
			this.pendingNoteAtMs = null
			return
		}
		this.interruptionNotes.push({ text: trimmed, type, atMs: this.pendingNoteAtMs })
		this.pendingNoteAtMs = null
		this.emit('interruption-noted')
	}

	setTitle(title: string): void {
		this.title = title
	}

	/** affects subsequent phases only — the running one keeps its schedule */
	setConfig(config: TimerConfig): void {
		this.config = config
	}

	/**
	 * One-shot override of the pending phase's length (ring-clock click edit / wheel).
	 * Editable only while idle (next focus) or a break waiting to start; running and
	 * paused phases keep their schedule. Range clamping is the view's job — the engine
	 * only guards positive finite values. Illegal calls are silent no-ops.
	 */
	editPendingDuration(ms: number): void {
		if (!Number.isFinite(ms) || ms <= 0) return
		if (this.phase === 'idle') {
			this.pendingFocusMs = ms
		} else if (this.isDurationEditable()) {
			this.remainingMs = ms
			this.sessionTotalMs = ms
		} else {
			return
		}
		this.emit('duration-edited')
	}

	/** true in the two waiting windows: idle, or a break that has never started */
	isDurationEditable(): boolean {
		return this.phase === 'idle'
			|| ((this.phase === 'shortBreak' || this.phase === 'longBreak')
				&& !this.running && !this.hasStartedCurrentPhase)
	}

	/** planned length of the phase the ring shows — override-aware (idle: next focus) */
	plannedTotalMs(): number {
		return this.phase === 'idle'
			? this.pendingFocusMs ?? this.config.focusMinutes * MINUTE_MS
			: this.sessionTotalMs
	}

	/** called every second by main; completes the phase when due (running only) */
	tick(): void {
		if (!this.running || this.endsAtMs === null) return
		if (this.now() < this.endsAtMs) return
		if (this.phase === 'focus') {
			this.completeFocus()
		} else {
			this.completeBreak()
		}
	}

	getSnapshot(): TimerSnapshot {
		return {
			phase: this.phase,
			running: this.running,
			endsAtMs: this.endsAtMs,
			remainingMs: this.remainingMs,
			startedAtMs: this.startedAtMs,
			cycleIndex: this.cycleIndex,
			cycleFallen: this.cycleFallen,
			title: this.title,
			anchor: this.anchor ? { ...this.anchor } : null,
			interruptions: this.interruptions,
			...(this.interruptionNotes.length > 0
				? { interruptionNotes: this.interruptionNotes.map((n) => ({ ...n })) }
				: {}),
			// optional fields stay absent when unset so idle/legacy snapshot shapes
			// are byte-identical to the pre-override format
			...(this.sessionTotalMs > 0 ? { sessionTotalMs: this.sessionTotalMs } : {}),
			...(this.pendingFocusMs !== null ? { pendingFocusMs: this.pendingFocusMs } : {}),
		}
	}

	static restore(
		snap: TimerSnapshot | null,
		config: TimerConfig,
		nowMs: number
	): { engine: TimerEngine; resolution: RestartResolution } {
		const engine = new TimerEngine(config)
		if (!snap || snap.phase === 'idle') {
			// an idle snapshot may carry a one-shot focus override — it survives restart
			// (resolution stays 'none': nothing to rule on, no modal)
			if (snap?.pendingFocusMs != null) engine.pendingFocusMs = snap.pendingFocusMs
			return { engine, resolution: { action: 'none' } }
		}

		const unexpired = snap.running && snap.endsAtMs !== null && snap.endsAtMs > nowMs
		if (!snap.running || unexpired) {
			engine.loadSnapshot(snap)
			return { engine, resolution: { action: 'restored' } }
		}

		// Expired while Obsidian was closed.
		if (snap.phase === 'focus') {
			const endMs = snap.endsAtMs ?? nowMs
			// a running focus always persists its planned total; an edited length must
			// rule as itself, not the config default (spec goal 4). Legacy snapshots
			// without the field fall back to config. Counters stay fresh-engine (0).
			const totalMs = snap.sessionTotalMs ?? config.focusMinutes * MINUTE_MS
			const startMs = snap.startedAtMs ?? endMs - totalMs
			const record: SessionRecord = {
				kind: 'focus',
				title: snap.title,
				startMs,
				endMs,
				// M6: the backfilled length is the ACTIVE duration, never the current
				// config. Prefer the persisted sessionTotalMs (what completeFocus
				// writes) — the wall span endMs-startMs includes any pause gap and
				// would inflate the log. The span is only the legacy-snapshot fallback
				// (no sessionTotalMs), where it still beats the possibly-changed config.
				durationMinutes: Math.floor((snap.sessionTotalMs ?? (endMs - startMs)) / MINUTE_MS),
				status: 'done', // provisional — the user rules done/abandoned in the modal
				interruptions: snap.interruptions,
				...(snap.interruptionNotes && snap.interruptionNotes.length > 0
					? { interruptionNotes: snap.interruptionNotes.map((n) => ({ ...n })) }
					: {}),
				taskPath: snap.anchor?.path ?? null,
				taskBlockId: snap.anchor?.blockId ?? null,
				author: config.author,
			}
			return { engine, resolution: { action: 'prompt-expired-focus', record } }
		}
		return { engine, resolution: { action: 'silent-idle' } }
	}

	// ---- internals ----

	private loadSnapshot(snap: TimerSnapshot): void {
		this.phase = snap.phase
		this.running = snap.running
		this.endsAtMs = snap.endsAtMs
		this.remainingMs = snap.remainingMs
		this.startedAtMs = snap.startedAtMs
		this.cycleIndex = snap.cycleIndex
		this.cycleFallen = snap.cycleFallen ?? 0
		this.title = snap.title
		this.anchor = snap.anchor ? { ...snap.anchor } : null
		this.interruptions = snap.interruptions
		this.interruptionNotes = (snap.interruptionNotes ?? []).map((n) => ({ ...n }))
		// pendingNoteAtMs is NOT restored: an unsubmitted note dies with the restart,
		// the count survives

		if (snap.phase === 'focus') {
			this.sessionTotalMs = snap.sessionTotalMs ?? this.config.focusMinutes * MINUTE_MS
			this.hasStartedCurrentPhase = true
		} else {
			const full = (snap.phase === 'longBreak'
				? this.config.longBreakMinutes
				: this.config.shortBreakMinutes) * MINUTE_MS
			if (snap.sessionTotalMs !== undefined) {
				// precise: a never-started break waits at exactly its planned total,
				// so a pre-start edit (longer OR shorter) survives restart unmangled
				this.sessionTotalMs = snap.sessionTotalMs
				this.hasStartedCurrentPhase = snap.running
					|| (snap.remainingMs !== null && snap.remainingMs < snap.sessionTotalMs)
			} else {
				// legacy snapshot: a never-started break waits at its full duration; one
				// paused at exactly 0s is indistinguishable — this only decides whether
				// the next start() emits 'break-started' or 'resumed'.
				const started = snap.running || (snap.remainingMs ?? full) < full
				this.hasStartedCurrentPhase = started
				this.sessionTotalMs = started ? full : (snap.remainingMs ?? full)
			}
		}
		this.pendingFocusMs = snap.pendingFocusMs ?? null
	}

	private completeFocus(): void {
		const record = this.buildRecord('done', this.endsAtMs ?? this.now(), Math.floor(this.sessionTotalMs / MINUTE_MS))
		// the record took the notes; the break snapshot must not carry them (review risk 1)
		this.interruptionNotes = []
		this.pendingNoteAtMs = null
		this.lastCompleted = { title: this.title, anchor: this.anchor }
		this.cycleIndex++
		const longDue = this.cycleIndex % this.config.longBreakInterval === 0
		this.phase = longDue ? 'longBreak' : 'shortBreak'
		this.running = false
		this.endsAtMs = null
		this.remainingMs = (longDue ? this.config.longBreakMinutes : this.config.shortBreakMinutes) * MINUTE_MS
		this.sessionTotalMs = this.remainingMs // the break's planned total now has an owner
		this.startedAtMs = null
		this.hasStartedCurrentPhase = false
		this.emit('focus-completed', record)
		if (this.config.autoStartBreak) this.start()
	}

	private completeBreak(): void {
		const wasLong = this.phase === 'longBreak'
		// planned total, not the current config: a pre-start edit (or a config change
		// mid-break) must not rewrite the length actually rested
		const totalMs = this.sessionTotalMs
		const endMs = this.endsAtMs ?? this.now()
		// breaks are logged too — green apple rows (user decision 2026-12-01);
		// the rest window is the scheduled span, pauses excluded
		const record: SessionRecord = {
			kind: 'break',
			title: '',
			startMs: endMs - totalMs,
			endMs,
			durationMinutes: Math.floor(totalMs / MINUTE_MS),
			status: 'done',
			interruptions: 0,
			taskPath: null,
			taskBlockId: null,
			author: this.config.author,
		}
		this.resetToIdle()
		if (wasLong) {
			this.cycleIndex = 0
			this.cycleFallen = 0
		}
		this.emit('break-completed', record)
		this.autoStartFocusIfEnabled()
	}

	private autoStartFocusIfEnabled(): void {
		if (!this.config.autoStartFocus) return
		this.startFocus({
			title: this.lastCompleted?.title ?? '',
			anchor: this.lastCompleted?.anchor ?? null,
		})
	}

	private resetToIdle(): void {
		this.phase = 'idle'
		this.running = false
		this.endsAtMs = null
		this.remainingMs = null
		this.startedAtMs = null
		this.sessionTotalMs = 0
		// pendingFocusMs is NOT cleared here — it is consumed only by startFocus
		this.hasStartedCurrentPhase = false
		// idle shows a clean panel: the finished session's context must not linger
		// (auto-start inheritance reads lastCompleted, which stays untouched)
		this.title = ''
		this.anchor = null
		this.interruptions = 0
		this.interruptionNotes = []
		this.pendingNoteAtMs = null
	}

	private buildRecord(status: 'done' | 'abandoned', endMs: number, durationMinutes: number): SessionRecord {
		return {
			kind: 'focus',
			title: this.title,
			startMs: this.startedAtMs ?? endMs,
			endMs,
			durationMinutes,
			status,
			interruptions: this.interruptions,
			...(this.interruptionNotes.length > 0
				? { interruptionNotes: this.interruptionNotes.map((n) => ({ ...n })) }
				: {}),
			taskPath: this.anchor?.path ?? null,
			taskBlockId: this.anchor?.blockId ?? null,
			author: this.config.author,
		}
	}

	private emit(type: TimerEventType, record?: SessionRecord): void {
		const event: TimerEvent = record
			? { type, snapshot: this.getSnapshot(), record }
			: { type, snapshot: this.getSnapshot() }
		for (const cb of [...this.listeners]) cb(event)
	}
}
