import { spawn } from 'node:child_process'
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { downloadVerified } from './download.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runtime = path.join(root, 'runtime')
const marker = path.join(runtime, 'sherpa-onnx-wasm-main-asr.js')
const url =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.22/sherpa-onnx-wasm-simd-v1.12.22-en-asr-zipformer.tar.bz2'
const sha256 = 'a3daf421c9da723efdb35e8a274cc57e3b48dfbc84094ae90bf83ba4ad511b6f'

try {
  await stat(marker)
  console.log('runtime already present')
  process.exit(0)
} catch {
  // download below
}

const tarPath = path.join(os.tmpdir(), 'sherpa-onnx-wasm-simd-v1.12.22-en-asr-zipformer.tar.bz2')
const extractDir = path.join(os.tmpdir(), 'sherpa-onnx-wasm-en-asr')

await downloadVerified(url, tarPath, sha256)
await rm(extractDir, { recursive: true, force: true })
await mkdir(extractDir, { recursive: true })
await run('tar', ['-xjf', tarPath, '-C', extractDir])

const source = await findRuntime(extractDir)
if (!source) throw new Error('sherpa-onnx-wasm-main-asr.js not found in the package')

await rm(runtime, { recursive: true, force: true })
await mkdir(path.dirname(runtime), { recursive: true })
await cp(source, runtime, { recursive: true })
console.log(`runtime ready at ${runtime}`)

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exited ${code}`))
    })
  })
}

async function findRuntime(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const found = await findRuntime(full)
      if (found) return found
    } else if (entry.name === 'sherpa-onnx-wasm-main-asr.js') {
      return dir
    }
  }
  return null
}
