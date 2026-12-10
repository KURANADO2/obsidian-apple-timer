/**
 * The plugin runs in a browser, so src/ uses `window.setTimeout` /
 * `window.clearTimeout` (obsidianmd/prefer-window-timers: bare timers are bound
 * to the main window and misbehave for views in a popout window).
 *
 * vitest runs in the node environment, which has no `window`. Without a shim,
 * tests/snapshotPersistence.test.ts — which drives SnapshotPersistence's
 * trailing write through vi.useFakeTimers() — would throw
 * "window is not defined".
 *
 * Aliasing `window` to globalThis (rather than copying timer functions onto a
 * fresh object) matters: `window.setTimeout` then resolves globalThis.setTimeout
 * at call time, so when sinon replaces that property the faked timer is picked
 * up and vi.advanceTimersByTimeAsync() still fires the trailing write. A
 * `setTimeout.bind(globalThis)` snapshot taken here would capture the real
 * timer before fake timers are installed and silently hang those two tests.
 */
if (typeof globalThis.window === 'undefined') {
	// tests/** has @typescript-eslint/no-explicit-any off; this is a deliberate
	// structural lie — the plugin only ever reaches for timers on it.
	;(globalThis as any).window = globalThis
}

export {}
