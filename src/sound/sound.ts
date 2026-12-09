import type { App, TFile, Vault } from 'obsidian'
import type { Settings } from '../settings'
import { DEFAULT_GAP_SEC, clampGap, clampRepeat, maxToneEnd, repeatOffsets } from './schedule'

export type BuiltinSoundId = 'chime' | 'bell' | 'marimba' | 'digital' | 'soft'

export const BUILTIN_SOUNDS: { id: BuiltinSoundId; label: string }[] = [
	{ id: 'chime', label: 'Chime' },
	{ id: 'bell', label: 'Bell' },
	{ id: 'marimba', label: 'Marimba' },
	{ id: 'digital', label: 'Digital' },
	{ id: 'soft', label: 'Soft' },
]

export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'm4a', 'webm']

export function listAudioFiles(vault: Vault): TFile[] {
	return vault.getFiles().filter((f) => AUDIO_EXTENSIONS.includes(f.extension.toLowerCase()))
}

export function isBuiltinSoundId(id: string): id is BuiltinSoundId {
	return BUILTIN_SOUNDS.some((b) => b.id === id)
}

function getAudioContextCtor(): (typeof AudioContext) | null {
	if (typeof window === 'undefined') return null
	const w = window as unknown as {
		AudioContext?: typeof AudioContext
		webkitAudioContext?: typeof AudioContext
	}
	return w.AudioContext ?? w.webkitAudioContext ?? null
}

function clampVolume(volumePct: number): number {
	return Math.min(1, Math.max(0, volumePct / 100))
}

interface ToneSpec {
	type: OscillatorType
	freq: number
	start: number
	attack: number
	decay: number
	peak: number
	lowpassHz?: number
}

// Each recipe stays within 0.5–2s, distinct in timbre, envelopes avoid clicks (spec §13.1).
const RECIPES: Record<BuiltinSoundId, ToneSpec[]> = {
	chime: [
		{ type: 'sine', freq: 880.0, start: 0, attack: 0.01, decay: 1.2, peak: 0.5 },
		{ type: 'sine', freq: 1318.5, start: 0.02, attack: 0.01, decay: 0.9, peak: 0.22 },
	],
	bell: [
		{ type: 'sine', freq: 659.25, start: 0, attack: 0.005, decay: 1.8, peak: 0.45 },
		{ type: 'sine', freq: 1648.1, start: 0, attack: 0.005, decay: 0.8, peak: 0.12 },
		{ type: 'sine', freq: 2637.0, start: 0, attack: 0.005, decay: 0.4, peak: 0.06 },
	],
	marimba: [
		{ type: 'triangle', freq: 392.0, start: 0, attack: 0.005, decay: 0.35, peak: 0.6 },
		{ type: 'sine', freq: 784.0, start: 0, attack: 0.005, decay: 0.25, peak: 0.15 },
	],
	digital: [
		{ type: 'square', freq: 987.77, start: 0.0, attack: 0.005, decay: 0.1, peak: 0.14, lowpassHz: 3000 },
		{ type: 'square', freq: 987.77, start: 0.18, attack: 0.005, decay: 0.1, peak: 0.14, lowpassHz: 3000 },
		{ type: 'square', freq: 1318.5, start: 0.36, attack: 0.005, decay: 0.16, peak: 0.14, lowpassHz: 3000 },
	],
	soft: [
		{ type: 'sine', freq: 523.25, start: 0, attack: 0.12, decay: 1.0, peak: 0.35 },
		{ type: 'sine', freq: 659.25, start: 0.04, attack: 0.12, decay: 1.0, peak: 0.2 },
	],
}

export class SoundPlayer {
	private ctx: AudioContext | null = null
	private activeMaster: GainNode | null = null

	constructor(private app: App) {}

	/** idempotent; call inside a user gesture so desktop autoplay rules allow later playback */
	unlock(): void {
		const ctx = this.ensureContext()
		if (!ctx) return
		if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
	}

	async playBuiltin(id: BuiltinSoundId, volumePct: number, repeat = 1, gapSec = DEFAULT_GAP_SEC): Promise<void> {
		try {
			const ctx = await this.readyContext()
			if (!ctx) return
			// all rounds pre-scheduled on the AudioContext clock (spec 2026-12-09 §6)
			const duration = maxToneEnd(RECIPES[id])
			const offsets = repeatOffsets(duration, gapSec, repeat)
			this.cancelPrevious()
			const master = ctx.createGain()
			master.gain.value = clampVolume(volumePct)
			master.connect(ctx.destination)
			this.activeMaster = master
			const t0 = ctx.currentTime + 0.02
			for (const offset of offsets) {
				for (const spec of RECIPES[id]) {
					this.scheduleTone(ctx, master, spec, t0 + offset)
				}
			}
		} catch (e) {
			console.warn('Apple Timer: builtin sound playback failed', id, e)
		}
	}

	async playFile(path: string, volumePct: number, repeat = 1, gapSec = DEFAULT_GAP_SEC): Promise<void> {
		try {
			const ctx = await this.readyContext()
			if (!ctx) return
			const data = await this.app.vault.adapter.readBinary(path)
			const audio = await ctx.decodeAudioData(data)
			// rounds spaced by the decoded duration so long files never overlap
			const offsets = repeatOffsets(audio.duration, gapSec, repeat)
			this.cancelPrevious()
			const gain = ctx.createGain()
			gain.gain.value = clampVolume(volumePct)
			gain.connect(ctx.destination)
			this.activeMaster = gain
			const t0 = ctx.currentTime + 0.02
			for (const offset of offsets) {
				const source = ctx.createBufferSource()
				source.buffer = audio
				source.connect(gain)
				source.start(t0 + offset)
			}
		} catch (e) {
			// deleted file / unsupported codec must never throw to the caller
			console.warn('Apple Timer: audio file playback failed', path, e)
		}
	}

	async playSettingSound(s: Settings): Promise<void> {
		if (!s.enableSound) return
		await this.playSelected(s)
	}

	/** same as playSettingSound but ignores the enableSound master switch */
	async preview(s: Settings): Promise<void> {
		await this.playSelected(s)
	}

	/** silence everything immediately, including pre-scheduled future rounds (plugin unload) */
	stop(): void {
		this.cancelPrevious()
	}

	private async playSelected(s: Settings): Promise<void> {
		const repeat = clampRepeat(s.soundRepeat)
		const gap = clampGap(s.soundGapSec)
		if (isBuiltinSoundId(s.sound)) {
			await this.playBuiltin(s.sound, s.volume, repeat, gap)
		} else {
			await this.playFile(s.sound, s.volume, repeat, gap)
		}
	}

	/** disconnect the previous playback's master so overlapping triggers never stack (Review Focus 2) */
	private cancelPrevious(): void {
		try { this.activeMaster?.disconnect() } catch { /* already gone */ }
		this.activeMaster = null
	}

	private scheduleTone(ctx: AudioContext, dest: AudioNode, spec: ToneSpec, t0: number): void {
		const osc = ctx.createOscillator()
		osc.type = spec.type
		osc.frequency.value = spec.freq
		const env = ctx.createGain()
		const start = t0 + spec.start
		const end = start + spec.attack + spec.decay
		env.gain.setValueAtTime(0.0001, start)
		env.gain.linearRampToValueAtTime(spec.peak, start + spec.attack)
		env.gain.exponentialRampToValueAtTime(0.0001, end)

		let tail: AudioNode = env
		if (spec.lowpassHz !== undefined) {
			const filter = ctx.createBiquadFilter()
			filter.type = 'lowpass'
			filter.frequency.value = spec.lowpassHz
			env.connect(filter)
			tail = filter
		}
		osc.connect(env)
		tail.connect(dest)
		osc.start(start)
		osc.stop(end + 0.05)
	}

	private ensureContext(): AudioContext | null {
		const Ctor = getAudioContextCtor()
		if (!Ctor) return null // mobile/API-absent guard (Review Focus 5): silent no-op
		if (!this.ctx) {
			try {
				this.ctx = new Ctor()
			} catch {
				return null
			}
		}
		return this.ctx
	}

	private async readyContext(): Promise<AudioContext | null> {
		const ctx = this.ensureContext()
		if (!ctx) return null
		if (ctx.state === 'suspended') {
			try {
				await ctx.resume()
			} catch {
				return null
			}
		}
		return ctx
	}
}

/** desktop Notification with typeof guards — mobile simply gets nothing (spec §8.6.4) */
export function notifySystem(title: string, body: string): void {
	if (typeof Notification === 'undefined') return
	if (Notification.permission !== 'granted') return
	try {
		new Notification(title, { body })
	} catch (e) {
		console.warn('Apple Timer: system notification failed', e)
	}
}

/** ask for permission when the user turns the systemNotification setting on */
export function requestSystemNotificationPermission(): void {
	if (typeof Notification === 'undefined') return
	if (Notification.permission === 'default') {
		void Notification.requestPermission().catch(() => undefined)
	}
}
