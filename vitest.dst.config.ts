import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// DST rollover gate: the main suite pins Asia/Shanghai (no DST), and a runtime
// process.env.TZ change inside a vitest worker does NOT reach that worker's
// cached timezone — so DST cases must run in a process whose TZ is set at
// startup. `npm test` invokes this config with TZ=America/New_York.
export default defineConfig({
	resolve: {
		alias: {
			obsidian: fileURLToPath(new URL('./tests/obsidian-stub.ts', import.meta.url)),
		},
	},
	test: {
		environment: 'node',
		include: ['tests/dst/**/*.test.ts'],
		setupFiles: ['./tests/setupBrowserGlobals.ts'],
	},
})