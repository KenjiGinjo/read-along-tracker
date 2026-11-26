import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'

export async function downloadVerified(url, dest, sha256) {
  if (await exists(dest) && await sha256Of(dest) === sha256) return
  await rm(dest, { force: true })
  console.log(`downloading ${url}`)
  await run('curl', ['-L', '--fail', '--retry', '3', '-o', dest, url])
  const actual = await sha256Of(dest)
  if (actual !== sha256) {
    await rm(dest, { force: true })
    throw new Error(`checksum mismatch: ${actual}`)
  }
}

function exists(file) {
  return stat(file).then(() => true, () => false)
}

function sha256Of(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const input = createReadStream(file)
    input.on('error', reject)
    input.on('data', (chunk) => hash.update(chunk))
    input.on('end', () => resolve(hash.digest('hex')))
  })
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
