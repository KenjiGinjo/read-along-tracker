import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { downloadVerified } from './download.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runtime = path.join(root, 'runtime')
const dataName = 'sherpa-onnx-wasm-main-asr.en-68.data'
const jsName = 'sherpa-onnx-wasm-main-asr.en-68.js'
const dataPath = path.join(runtime, dataName)
const jsPath = path.join(runtime, jsName)
const originalJs = path.join(runtime, 'sherpa-onnx-wasm-main-asr.js')
const originalData = path.join(runtime, 'sherpa-onnx-wasm-main-asr.data')
const url =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-en-2023-06-26.tar.bz2'
const sha256 = '639e25b578e9e997131402199419c13a941f8e4e198e2da1ce57dbf5cf401282'

const tarPath = path.join(os.tmpdir(), 'sherpa-onnx-streaming-zipformer-en-2023-06-26.tar.bz2')
const extractDir = path.join(os.tmpdir(), 'sherpa-onnx-streaming-zipformer-en-2023-06-26')

await stat(originalJs)
await stat(originalData)

await downloadVerified(url, tarPath, sha256)

await rm(extractDir, { recursive: true, force: true })
await mkdir(extractDir, { recursive: true })
await run('tar', ['-xjf', tarPath, '-C', extractDir])

const modelDir = await findModelDir(extractDir)
if (!modelDir) throw new Error('model directory not found in the archive')
const encoder = path.join(modelDir, 'encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx')
const decoder = path.join(modelDir, 'decoder-epoch-99-avg-1-chunk-16-left-128.onnx')
const joiner = path.join(modelDir, 'joiner-epoch-99-avg-1-chunk-16-left-128.int8.onnx')
const tokens = path.join(modelDir, 'tokens.txt')
const encoderSize = (await stat(encoder)).size
if (encoderSize < 50_000_000 || encoderSize > 80_000_000) {
  throw new Error(`unexpected int8 encoder size: ${encoderSize}`)
}

const readme = Buffer.from(
  'sherpa-onnx-streaming-zipformer-en-2023-06-26\nint8 encoder, fp32 decoder, int8 joiner\n',
)
const parts = [
  { filename: '/.gitignore', data: Buffer.alloc(0) },
  { filename: '/README.md', data: readme },
  { filename: '/decoder.onnx', file: decoder },
  { filename: '/encoder.onnx', file: encoder },
  { filename: '/joiner.onnx', file: joiner },
  { filename: '/tokens.txt', file: tokens },
]

const files = []
let offset = 0
const out = createWriteStream(dataPath)
for (const part of parts) {
  const size = part.data ? part.data.length : (await stat(part.file)).size
  files.push({ filename: part.filename, start: offset, end: offset + size })
  if (part.data) out.write(part.data)
  else await pipeline(createReadStream(part.file), out, { end: false })
  offset += size
}
await new Promise((resolve, reject) => {
  out.end(() => resolve())
  out.on('error', reject)
})

const metadata = JSON.stringify({ files, remote_package_size: offset })
const source = await readFile(originalJs, 'utf8')
const patched = source
  .replace(
    'var REMOTE_PACKAGE_BASE="sherpa-onnx-wasm-main-asr.data"',
    `var REMOTE_PACKAGE_BASE="${dataName}"`,
  )
  .replace(/loadPackage\(\{.*?\}\)/, `loadPackage(${metadata})`)
if (patched === source || !patched.includes(dataName) || !patched.includes('"remote_package_size":' + offset)) {
  throw new Error('failed to patch the wasm loader')
}
await writeFile(jsPath, patched)

const packed = await stat(dataPath)
const kept = await stat(originalData)
console.log(`en-68 data ${packed.size} bytes`)
console.log(`en-179 data kept ${kept.size} bytes`)
console.log(`loader ${jsPath}`)

function exists(file) {
  return stat(file).then(() => true, () => false)
}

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

async function findModelDir(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const full = path.join(dir, entry.name)
    if (await exists(path.join(full, 'tokens.txt'))) return full
    const nested = await findModelDir(full)
    if (nested) return nested
  }
  return null
}
