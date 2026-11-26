let recognizer = null
let stream = null
let lastText = ''
let runtimeReady = false
let apiReady = false
let started = false
let initAt = 0
let fileUrls = null

function post(type, extra = {}) {
  self.postMessage({ type, ...extra })
}

function ensureHeap(module) {
  if (module.HEAPF32) return
  const memory = module.wasmMemory
  if (!memory) return
  Object.defineProperty(module, 'HEAPF32', {
    get() {
      return new Float32Array(memory.buffer)
    },
  })
}

function heapBytes() {
  const memory = self.Module && self.Module.wasmMemory
  return memory && memory.buffer ? memory.buffer.byteLength : 0
}

function startRecognizer() {
  if (started || !runtimeReady || !apiReady) return
  started = true
  try {
    ensureHeap(self.Module)
    recognizer = createOnlineRecognizer(self.Module)
    if (!recognizer.handle) throw new Error('The recognizer was not created.')
    stream = recognizer.createStream()
    post('ready')
    post('perf', {
      kind: 'ready',
      readyMs: initAt ? performance.now() - initAt : 0,
      heapBytes: heapBytes(),
    })
  } catch (error) {
    post('error', { message: error && error.message ? error.message : String(error) })
  }
}

self.Module = {
  locateFile(path) {
    const name = String(path).split('/').pop()
    if (fileUrls && fileUrls[name]) return fileUrls[name]
    return new URL(`../runtime/${name}`, self.location.href).href
  },
  setStatus(status) {
    if (status) post('status', { status: String(status) })
  },
  onRuntimeInitialized() {
    runtimeReady = true
    startRecognizer()
  },
  print() {},
  printErr(text) {
    post('log', { message: String(text) })
  },
}

self.onmessage = (event) => {
  const message = event.data || {}
  if (message.type === 'init') {
    initAt = performance.now()
    fileUrls = message.files || null
    const base = new URL('../runtime/', self.location.href)
    const mainJs = fileUrls?.['sherpa-onnx-wasm-main-asr.js']
      || new URL('sherpa-onnx-wasm-main-asr.js', base).href
    const asrJs = fileUrls?.['sherpa-onnx-asr.js']
      || new URL('sherpa-onnx-asr.js', base).href
    try {
      importScripts(mainJs)
      importScripts(asrJs)
    } catch (error) {
      post('log', { message: error && error.stack ? error.stack : String(error) })
      post('error', {
        message: fileUrls
          ? 'The recognition runtime did not load.'
          : 'The model is not ready. runtime/sherpa-onnx-wasm-main-asr.js and .data both need to be present.',
      })
      return
    }
    apiReady = typeof createOnlineRecognizer === 'function'
    if (!apiReady) {
      post('error', { message: 'The recognition script has no createOnlineRecognizer.' })
      return
    }
    startRecognizer()
    return
  }

  if (message.type === 'reset' && recognizer) {
    if (stream && stream.free) stream.free()
    stream = recognizer.createStream()
    lastText = ''
    post('partial', { text: '' })
    return
  }

  if (message.type === 'audio' && recognizer && stream) {
    const decodeStarted = performance.now()
    stream.acceptWaveform(16000, message.samples)
    while (recognizer.isReady(stream)) recognizer.decode(stream)
    const result = recognizer.getResult(stream)
    const text = (result && result.text ? result.text : '').trim()
    if (text !== lastText) {
      lastText = text
      post('partial', { text })
    }
    if (recognizer.isEndpoint(stream)) {
      if (text) post('final', { text })
      recognizer.reset(stream)
      lastText = ''
    }
    post('perf', {
      kind: 'chunk',
      audioMs: message.samples.length / 16,
      decodeMs: performance.now() - decodeStarted,
      heapBytes: heapBytes(),
    })
    return
  }

  if (message.type === 'stop') self.close()
}
