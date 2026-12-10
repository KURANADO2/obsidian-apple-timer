import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import { globalIgnores, defineConfig } from 'eslint/config';

export default defineConfig(
	globalIgnores([
		'node_modules',
		'dist',
		'dev-vault',
		'esbuild.config.mjs',
		'vitest.config.ts',
		'main.js',
		'package.json',
		'package-lock.json',
		'tsconfig.json',
		'manifest.json',
		'versions.json',
	]),
	{
		languageOptions: {
			globals: {
				...globals.browser,
			},
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	...obsidianmd.configs.recommended,
	{
		rules: {
			// the plugin talks to the Obsidian DOM/Vault APIs; console.warn is the
			// sanctioned channel for non-fatal playback/IO warnings
			'no-console': ['error', { allow: ['warn'] }],
			// UI copy deliberately keeps the brand's capitals ("Apple Timer") and
			// proper nouns naming other settings/sections ("Author name", "Peers").
			// The rule wants "Apple timer" / "author name" and offers no allowlist,
			// so it is off project-wide rather than suppressed line by line.
			'obsidianmd/ui/sentence-case': 'off',
		},
	},
	{
		// test doubles mirror the Obsidian API structurally — deliberate `any`.
		// tests run in Node (vitest), not the Obsidian runtime: node builtins,
		// fetch, process and the fixed-path dynamic import of relay-core.mjs are
		// legitimate here — the obsidianmd/no-unsanitized rules target plugin code.
		files: ['tests/**/*.ts'],
		rules: {
			'@typescript-eslint/no-explicit-any': 'off',
			'@typescript-eslint/no-unsafe-assignment': 'off',
			'@typescript-eslint/no-unsafe-return': 'off',
			'@typescript-eslint/no-unsafe-member-access': 'off',
			'@typescript-eslint/no-unsafe-argument': 'off',
			'@typescript-eslint/no-unsafe-call': 'off',
			'obsidianmd/no-nodejs-modules': 'off',
			'obsidianmd/prefer-window-timers': 'off',
			'no-restricted-globals': 'off',
			'no-undef': 'off',
			'no-unsanitized/method': 'off',
		},
	},
);
