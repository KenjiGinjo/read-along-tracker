import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureDevCert, lanAddresses } from './ensure-dev-cert.mjs'

const root = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const hidden = new Set(['certs', 'results', 'node_modules'])
const port = Number(process.env.PORT || 4173)
const httpsPort = Number(process.env.HTTPS_PORT || 8443)
const devCert = ensureDevCert(path.join(root, 'certs'))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
}

const resultsFile = path.join(root, 'results', 'read-along.jsonl')
const perfFile = path.join(root, 'results', 'perf.jsonl')

const server = http.createServer((request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`)
  if (url.pathname === '/dev-ca.cer') {
    response.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="dev-ca.cer"',
      'Cache-Control': 'no-cache',
    })
    response.end(fs.readFileSync(devCert.caDer))
    return
  }
  if (url.pathname === '/api/results') {
    handleResults(request, response)
    return
  }
  if (url.pathname === '/api/perf') {
    handlePerf(request, response)
    return
  }
  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    response.writeHead(400)
    response.end()
    return
  }
  if (pathname.endsWith('/')) pathname += 'index.html'
  const file = path.normalize(path.join(root, pathname))
  if (isDenied(file)) {
    response.writeHead(403)
    response.end()
    return
  }
  fs.stat(file, (error, info) => {
    if (error || !info.isFile()) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('not found')
      return
    }
    let real = file
    try {
      real = fs.realpathSync(file)
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('not found')
      return
    }
    if (isDenied(real)) {
      response.writeHead(403)
      response.end()
      return
    }
    const runtimeFile = real.startsWith(`${path.join(root, 'runtime')}${path.sep}`)
    const headers = {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': runtimeFile ? 'public, max-age=0, must-revalidate' : 'no-cache',
    }
    if (runtimeFile) {
      headers.ETag = `W/"${info.size}-${Math.round(info.mtimeMs)}"`
      headers['Last-Modified'] = info.mtime.toUTCString()
      if (request.headers['if-none-match'] === headers.ETag) {
        response.writeHead(304, headers)
        response.end()
        return
      }
    }
    fs.readFile(real, (readError, data) => {
      if (readError) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        response.end('not found')
        return
      }
      response.writeHead(200, headers)
      response.end(data)
    })
  })
})

function isDenied(file) {
  const relative = path.relative(root, file)
  const parts = relative.split(path.sep).filter(Boolean)
  return relative.startsWith('..')
    || path.isAbsolute(relative)
    || parts.some((part) => part.startsWith('.'))
    || hidden.has(parts[0])
}

function handleResults(request, response) {
  if (request.method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify({ items: readResults() }))
    return
  }
  if (request.method !== 'POST') {
    response.writeHead(405)
    response.end()
    return
  }
  const chunks = []
  let size = 0
  request.on('data', (chunk) => {
    size += chunk.length
    if (size > 100_000) {
      response.writeHead(413)
      response.end()
      request.destroy()
      return
    }
    chunks.push(chunk)
  })
  request.on('end', () => {
    let record
    try {
      record = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      response.writeHead(400)
      response.end()
      return
    }
    if (!record || typeof record.id !== 'string' || typeof record.target !== 'string') {
      response.writeHead(400)
      response.end()
      return
    }
    fs.mkdirSync(path.dirname(resultsFile), { recursive: true })
    fs.appendFileSync(resultsFile, `${JSON.stringify(record)}\n`)
    response.writeHead(204)
    response.end()
  })
}

function handlePerf(request, response) {
  if (request.method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify({ items: readLines(perfFile) }))
    return
  }
  if (request.method !== 'POST') {
    response.writeHead(405)
    response.end()
    return
  }
  const chunks = []
  let size = 0
  request.on('data', (chunk) => {
    size += chunk.length
    if (size > 100_000) {
      response.writeHead(413)
      response.end()
      request.destroy()
      return
    }
    chunks.push(chunk)
  })
  request.on('end', () => {
    let record
    try {
      record = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      response.writeHead(400)
      response.end()
      return
    }
    if (!record || typeof record.id !== 'string') {
      response.writeHead(400)
      response.end()
      return
    }
    fs.mkdirSync(path.dirname(perfFile), { recursive: true })
    fs.appendFileSync(perfFile, `${JSON.stringify(record)}\n`)
    response.writeHead(204)
    response.end()
  })
}

function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

function readResults() {
  return readLines(resultsFile)
}

const secureServer = https.createServer({
  cert: fs.readFileSync(devCert.cert),
  key: fs.readFileSync(devCert.key),
}, server.listeners('request')[0])

server.listen(port, '0.0.0.0', () => {
  console.log(`http://127.0.0.1:${port}`)
  for (const address of lanAddresses()) console.log(`http://${address}:${port}`)
})

secureServer.listen(httpsPort, '0.0.0.0', () => {
  console.log(`https://127.0.0.1:${httpsPort}`)
  for (const address of lanAddresses()) {
    console.log(`https://${address}:${httpsPort}`)
    console.log(`Certificate http://${address}:${port}/dev-ca.cer`)
  }
})
