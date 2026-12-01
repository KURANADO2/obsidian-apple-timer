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
	},
})
