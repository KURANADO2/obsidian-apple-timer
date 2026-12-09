import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8'))

test('versions.json carries an entry for the current manifest version (repo release convention)', () => {
	expect(versions[manifest.version]).toBe(manifest.minAppVersion)
})
