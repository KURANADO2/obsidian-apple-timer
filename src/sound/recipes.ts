/**
 * Pure builtin sound recipes — zero obsidian imports (design 2026-12-20).
 * Short sounds stay within 0.5–2s; school chimes run ~9.6s (two Westminster
 * phrases with a two-beat rest between), hard cap 12s. Distinct timbres,
 * envelopes avoid clicks.
 */

export type BuiltinSoundId = 'chime' | 'bell' | 'marimba' | 'digital' | 'soft' | 'schoolEnd' | 'schoolStart'

export const BUILTIN_SOUNDS: { id: BuiltinSoundId; label: string }[] = [
	{ id: 'chime', label: 'Chime' },
	{ id: 'bell', label: 'Bell' },
	{ id: 'marimba', label: 'Marimba' },
	{ id: 'digital', label: 'Digital' },
	{ id: 'soft', label: 'Soft' },
	{ id: 'schoolEnd', label: 'School chime (class end)' },
	{ id: 'schoolStart', label: 'School chime (class start)' },
]

export function isBuiltinSoundId(id: string): id is BuiltinSoundId {
	return BUILTIN_SOUNDS.some((b) => b.id === id)
}

export interface ToneSpec {
	type: OscillatorType
	freq: number
	start: number
	attack: number
	decay: number
	peak: number
	lowpassHz?: number
}

// Westminster quarters in E — the public-domain school chime (design 2026-12-20)
const B3 = 246.94, E4 = 329.63, Fs4 = 369.99, Gs4 = 415.30
export const SCHOOL_END_NOTES = [Gs4, E4, Fs4, B3, Gs4, Fs4, E4, B3]   // quarter 4 → 1
export const SCHOOL_START_NOTES = [E4, Gs4, Fs4, B3, E4, Fs4, Gs4, E4] // quarter 2 → 3
const NOTE_GAP_SEC = 0.8
/** two empty beats between the phrases: 噔～噔～噔～噔～ 空两拍 噔～噔～噔～噔～ (user listening feedback 2026-12-20) */
const PHRASE_REST_BEATS = 2

/** note onset rounded to ms so 0.8s steps stay exact decimals (0.8*3 drifts in FP) */
function noteStart(i: number): number {
	const beat = i + (i >= 4 ? PHRASE_REST_BEATS : 0)
	return Math.round(beat * NOTE_GAP_SEC * 1000) / 1000
}

/** one bright tubular-bell strike: fundamental + strengthened octave/twelfth +
 * 4.2f body shimmer + crisp 6.5f strike transient (user feedback 2026-12-21:
 * the old fundamental-heavy balance sounded muffled) */
export function bellNote(freq: number, start: number): ToneSpec[] {
	return [
		{ type: 'sine', freq, start, attack: 0.005, decay: 2.4, peak: 0.4 },
		{ type: 'sine', freq: freq * 2, start, attack: 0.005, decay: 1.4, peak: 0.22 },
		{ type: 'sine', freq: freq * 3, start, attack: 0.005, decay: 0.8, peak: 0.14 },
		{ type: 'sine', freq: freq * 4.2, start, attack: 0.003, decay: 0.35, peak: 0.08 },
		{ type: 'sine', freq: freq * 6.5, start, attack: 0.002, decay: 0.12, peak: 0.07 },
	]
}

export const RECIPES: Record<BuiltinSoundId, ToneSpec[]> = {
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
	schoolEnd: SCHOOL_END_NOTES.flatMap((f, i) => bellNote(f, noteStart(i))),
	schoolStart: SCHOOL_START_NOTES.flatMap((f, i) => bellNote(f, noteStart(i))),
}