import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
	resolve: {
		alias: {
			// obsidian npm 包只有类型没有运行时代码；测试时用最小 stub 顶替
			obsidian: fileURLToPath(new URL('./tests/obsidian-stub.ts', import.meta.url)),
		},
	},
	test: {
		environment: 'node',
		include: ['tests/**/*.test.ts'],
		// DST cases need a process-startup TZ (worker threads cache the zone);
		// they run via vitest.dst.config.ts inside `npm test`
		exclude: ['tests/dst/**', 'node_modules/**'],
		// src/ uses window.setTimeout and window.activeDocument; the node
		// environment has no window, so shim it before test files load.
		setupFiles: ['./tests/setupBrowserGlobals.ts'],
		// record-format fixtures build instants from local wall-clock components
		// (`new Date(2026, 11, 1, 10, 0)`), and formatRecordLine renders them back
		// in the writer's local zone — which is the intended contract, since the
		// record line is what dataview and the README examples read. The contract
		// assertions therefore pin literal `+08:00` offsets, matching the README.
		// Without a fixed TZ those literals only hold on a UTC+8 machine: the
		// suite passes locally and fails on CI's UTC runners. Pin the zone so the
		// assertions are deterministic everywhere. Node >= 13 applies a runtime
		// process.env.TZ to Dates created afterwards, which vitest sets up before
		// importing test files.
		env: { TZ: 'Asia/Shanghai' },
	},
})
