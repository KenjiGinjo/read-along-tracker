import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { chooseDirectory, pageUrl, resolveRuntimeDir } from '../scripts/fetch-runtime.mjs'

test('public/runtime maps to /runtime/', () => {
  const root = path.resolve('/proj')
  const dest = resolveRuntimeDir(root, 'public/runtime')
  assert.equal(dest, path.join(root, 'public', 'runtime'))
  assert.equal(pageUrl(root, dest), '/runtime/')
  assert.equal(pageUrl(root, resolveRuntimeDir(root, 'public/models/sherpa')), '/models/sherpa/')
})

test('other directories do not guess a page URL', () => {
  const root = path.resolve('/proj')
  assert.equal(pageUrl(root, resolveRuntimeDir(root, 'runtime')), null)
})

test('paths outside the project, the project root, all of public, and absolute paths are rejected', () => {
  const root = path.resolve('/proj')
  assert.throws(() => resolveRuntimeDir(root, '..'), /inside the project/)
  assert.throws(() => resolveRuntimeDir(root, '.'), /subdirectory/)
  assert.throws(() => resolveRuntimeDir(root, 'public'), /inside public/)
  assert.throws(() => resolveRuntimeDir(root, path.resolve(root, 'public/runtime')), /relative to the project/)
})

test('an argument or environment variable wins, and there is no prompt without a terminal', async () => {
  const ask = async () => 'from-prompt'
  assert.equal(
    await chooseDirectory({ argv: ['node', 'script', 'public/runtime'], env: {}, tty: false, ask }),
    'public/runtime',
  )
  assert.equal(
    await chooseDirectory({ argv: ['node', 'script'], env: { READ_ALONG_MODEL_RELATIVE_PATH: 'vendor/model' }, tty: false, ask }),
    'vendor/model',
  )
  assert.equal(
    await chooseDirectory({
      argv: ['node', 'script'],
      env: { npm_config_read_along_model_relative_path: 'public/runtime' },
      tty: false,
      ask,
    }),
    'public/runtime',
  )
  assert.equal(await chooseDirectory({ argv: ['node', 'script'], env: { CI: 'true' }, tty: true, ask }), null)
  assert.equal(await chooseDirectory({ argv: ['node', 'script'], env: {}, tty: false, ask }), null)
  assert.equal(await chooseDirectory({ argv: ['node', 'script'], env: {}, tty: true, ask }), 'from-prompt')
  assert.equal(
    await chooseDirectory({ argv: ['node', 'script'], env: {}, tty: true, ask: async () => '  ' }),
    null,
  )
})
