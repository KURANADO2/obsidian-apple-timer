import { describe, expect, test, afterEach } from 'vitest'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, chmodSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSetupString } from '../src/presence/protocol'

const INSTALL = fileURLToPath(new URL('../relay/install.sh', import.meta.url))
const REAL_PATH = process.env.PATH ?? ''

const sandboxes: string[] = []
afterEach(() => { for (const d of sandboxes.splice(0)) rmSync(d, { recursive: true, force: true }) })

function sandbox() {
	const root = mkdtempSync(join(tmpdir(), 'at-install-'))
	sandboxes.push(root)
	const bin = join(root, 'bin')
	mkdirSync(bin)
	// stubs so the dry run never touches the real system; node stays real (later in PATH)
	writeFileSync(join(bin, 'hostname'), '#!/usr/bin/env bash\necho "100.64.0.1"\n')
	writeFileSync(join(bin, 'tailscale'), '#!/usr/bin/env bash\necho "100.64.0.1"\n')
	writeFileSync(join(bin, 'systemctl'), '#!/usr/bin/env bash\nexit 0\n')
	writeFileSync(join(bin, 'curl'), '#!/usr/bin/env bash\nexit 0\n')
	for (const f of ['hostname', 'tailscale', 'systemctl', 'curl']) chmodSync(join(bin, f), 0o755)
	const paths = {
		RELAY_APP_DIR: join(root, 'app'),
		RELAY_CONF_DIR: join(root, 'conf'),
		RELAY_UNIT_FILE: join(root, 'unit', 'relay.service'),
		RELAY_STATE_DIR: join(root, 'state'),
	}
	return { root, bin, paths, envFile: join(paths.RELAY_CONF_DIR, 'token.env') }
}

function runInstall(sb: ReturnType<typeof sandbox>, extra: Record<string, string> = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
	return new Promise((resolve) => {
		const child = spawn('bash', [INSTALL], {
			env: { PATH: `${sb.bin}:${REAL_PATH}`, RELAY_DRY_RUN: '1', ...sb.paths, ...extra },
			stdio: ['ignore', 'pipe', 'pipe'],
		})
		let stdout = '', stderr = ''
		child.stdout.on('data', (c) => { stdout += String(c) })
		child.stderr.on('data', (c) => { stderr += String(c) })
		child.on('exit', (code) => resolve({ code, stdout, stderr }))
	})
}

function envValue(file: string, key: string): string {
	const m = new RegExp(`^${key}=(.*)$`, 'm').exec(readFileSync(file, 'utf8'))
	return m ? m[1] : ''
}
function setupString(stdout: string): string | null {
	const m = /apple-presence:setup:v1:[A-Za-z0-9_-]+/.exec(stdout)
	return m ? m[0] : null
}

describe('install.sh syntax', () => {
	test('bash -n passes', async () => {
		const child = spawn('bash', ['-n', INSTALL])
		const code = await new Promise<number | null>((r) => child.on('exit', r))
		expect(code).toBe(0)
	})
})

describe('install.sh dry run', () => {
	test('fresh install generates both tokens, creates the state dir, prints a parseable setup string', async () => {
		const sb = sandbox()
		const res = await runInstall(sb)
		expect(res.code).toBe(0)
		const room = envValue(sb.envFile, 'RELAY_TOKEN')
		const owner = envValue(sb.envFile, 'RELAY_OWNER_TOKEN')
		expect(room).toMatch(/^[0-9a-f]{64}$/)
		expect(owner).toMatch(/^[0-9a-f]{64}$/)
		expect(existsSync(sb.paths.RELAY_STATE_DIR)).toBe(true)
		const s = setupString(res.stdout)
		expect(s).not.toBeNull()
		const parsed = parseSetupString(s!)
		expect(parsed).not.toBeNull()
		expect(parsed!.token).toBe(room)
		expect(parsed!.ownerToken).toBe(owner)
		expect(parsed!.url).toContain('100.64.0.1')
		// the three relay modules are installed (shell now imports seat-store.mjs)
		expect(existsSync(join(sb.paths.RELAY_APP_DIR, 'seat-store.mjs'))).toBe(true)
	})
	test('re-run is idempotent: both tokens survive', async () => {
		const sb = sandbox()
		await runInstall(sb)
		const room1 = envValue(sb.envFile, 'RELAY_TOKEN')
		const owner1 = envValue(sb.envFile, 'RELAY_OWNER_TOKEN')
		const res = await runInstall(sb)
		expect(res.code).toBe(0)
		expect(envValue(sb.envFile, 'RELAY_TOKEN')).toBe(room1)
		expect(envValue(sb.envFile, 'RELAY_OWNER_TOKEN')).toBe(owner1)
	})
	test('RELAY_ROTATE=1 rotates only the room token, owner token unchanged', async () => {
		const sb = sandbox()
		await runInstall(sb)
		const room1 = envValue(sb.envFile, 'RELAY_TOKEN')
		const owner1 = envValue(sb.envFile, 'RELAY_OWNER_TOKEN')
		const res = await runInstall(sb, { RELAY_ROTATE: '1' })
		expect(res.code).toBe(0)
		expect(envValue(sb.envFile, 'RELAY_TOKEN')).not.toBe(room1)
		expect(envValue(sb.envFile, 'RELAY_OWNER_TOKEN')).toBe(owner1)
	})
	test('RELAY_OWNER_TOKEN seeds the owner token', async () => {
		const sb = sandbox()
		const seed = 'b'.repeat(64)
		const res = await runInstall(sb, { RELAY_OWNER_TOKEN: seed })
		expect(res.code).toBe(0)
		expect(envValue(sb.envFile, 'RELAY_OWNER_TOKEN')).toBe(seed)
	})
	test('systemd unit grants write access to the (possibly custom) state dir', async () => {
		const sb = sandbox()
		await runInstall(sb)
		const unit = readFileSync(sb.paths.RELAY_UNIT_FILE, 'utf8')
		expect(unit).toContain(`ReadWritePaths=${sb.paths.RELAY_STATE_DIR}`)
	})
})