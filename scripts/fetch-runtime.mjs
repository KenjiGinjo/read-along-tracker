#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { accessSync, constants, createReadStream } from 'node:fs'
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { downloadVerified } from './download.mjs'

const FILES = [
  'sherpa-onnx-wasm-main-asr.js',
  'sherpa-onnx-wasm-main-asr.wasm',
  'sherpa-onnx-wasm-main-asr.data',
  'sherpa-onnx-asr.js',
]
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const archiveUrl =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.22/sherpa-onnx-wasm-simd-v1.12.22-en-asr-zipformer.tar.bz2'
const sha256 = 'a3daf421c9da723efdb35e8a274cc57e3b48dfbc84094ae90bf83ba4ad511b6f'

export async function chooseDirectory({ argv, env, tty, ask }) {
  const fromArg = argv[2] && String(argv[2]).trim()
  if (fromArg) return fromArg
  const fromEnv = env.READ_ALONG_MODEL_RELATIVE_PATH || env.npm_config_read_along_model_relative_path
  if (fromEnv && String(fromEnv).trim()) return String(fromEnv).trim()
  if (!tty || env.CI) return null
  const answer = String((await ask()) || '').trim()
  return answer || null
}

export function resolveRuntimeDir(projectRoot, input) {
  const raw = String(input || '').trim()
  if (!raw) throw new Error('a directory is required')
  if (path.isAbsolute(raw)) throw new Error('use a path relative to the project, such as public/runtime')
  const root = path.resolve(projectRoot)
  const dest = path.resolve(root, raw)
  const rel = path.relative(root, dest)
  if (!rel || rel === '.') throw new Error('choose a subdirectory, not the project root')
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('directory must stay inside the project')
  if (rel === 'public') throw new Error('choose a folder inside public, such as public/runtime')
  return dest
}

export function pageUrl(projectRoot, dir) {
  const rel = path.relative(path.resolve(projectRoot), path.resolve(dir)).split(path.sep).join('/')
  const parts = rel.split('/').filter(Boolean)
  if (parts[0] === 'public' && parts.length > 1) return `/${parts.slice(1).join('/')}/`
  return null
}

async function main() {
  const projectRoot = process.env.INIT_CWD || packageRoot
  const chosen = await chooseDirectory({
    argv: process.argv,
    env: process.env,
    tty: true,
    ask: () => askTerminal('Project-relative path for the speech model (~180 MB): '),
  })
  if (!chosen) {
    console.log('No directory given, so the speech model was not downloaded.')
    console.log('Set READ_ALONG_MODEL_RELATIVE_PATH to a project-relative model path, or run: npx read-along-fetch public/runtime')
    return
  }
  const dest = resolveRuntimeDir(projectRoot, chosen)
  if (await hasRuntime(dest)) {
    console.log(`runtime already present at ${showPath(projectRoot, dest)}`)
    printHint(projectRoot, dest)
    return
  }
  await installRuntime(dest)
  console.log(`runtime ready at ${showPath(projectRoot, dest)}`)
  printHint(projectRoot, dest)
}

function showPath(projectRoot, dest) {
  return path.relative(projectRoot, dest).split(path.sep).join('/')
}

function printHint(projectRoot, dest) {
  const url = pageUrl(projectRoot, dest)
  if (url) {
    console.log(`Call listen({ url: '${url}' }). The page must serve that folder there.`)
    return
  }
  console.log('Serve this folder over HTTPS and pass its URL to listen({ url }).')
}

async function hasRuntime(dir) {
  try {
    for (const name of FILES) await stat(path.join(dir, name))
    return true
  } catch {
    return false
  }
}

async function installRuntime(dest) {
  const tarPath = path.join(os.tmpdir(), 'sherpa-onnx-wasm-simd-v1.12.22-en-asr-zipformer.tar.bz2')
  const extractDir = path.join(os.tmpdir(), 'sherpa-onnx-wasm-en-asr')
  await downloadVerified(archiveUrl, tarPath, sha256)
  await rm(extractDir, { recursive: true, force: true })
  await mkdir(extractDir, { recursive: true })
  await run('tar', ['-xjf', tarPath, '-C', extractDir])
  const source = await findRuntime(extractDir)
  if (!source) throw new Error('sherpa-onnx-wasm-main-asr.js not found in the package')
  await mkdir(dest, { recursive: true })
  for (const name of FILES) {
    const file = path.join(source, name)
    try {
      await stat(file)
    } catch {
      throw new Error(`runtime is missing ${name}`)
    }
    await cp(file, path.join(dest, name))
  }
}

async function askTerminal(question) {
  const file = process.platform === 'win32' ? '\\\\.\\CON' : '/dev/tty'
  try {
    accessSync(file, constants.R_OK | constants.W_OK)
  } catch {
    return ''
  }
  const input = createReadStream(file)
  const rl = readline.createInterface({ input, output: process.stdout })
  try {
    return (await rl.question(question)).trim()
  } finally {
    rl.close()
    input.destroy()
  }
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main()
}
