const RUNTIME_FILES = [
  'sherpa-onnx-wasm-main-asr.js',
  'sherpa-onnx-wasm-main-asr.wasm',
  'sherpa-onnx-wasm-main-asr.data',
  'sherpa-onnx-asr.js',
]

export async function startListening(session, options = {}) {
  if (!globalThis.isSecureContext) throw new Error('listen() needs HTTPS')
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null
  const urls = await runtimeUrls(options.url)
  return openMicrophone(session, urls, onUpdate, onProgress)
}

function runtimeBase(url) {
  const value = typeof url === 'string' && url.trim() ? url.trim() : '/runtime/'
  return value.endsWith('/') ? value : `${value}/`
}

async function runtimeUrls(url) {
  const base = new URL(runtimeBase(url), location.href)
  const probe = await fetch(new URL(RUNTIME_FILES[0], base), { method: 'HEAD' })
  if (!probe.ok) {
    throw new Error(`runtime is missing at ${base.href}. Pass the URL that serves the folder chosen during npm install.`)
  }
  const urls = {}
  for (const name of RUNTIME_FILES) urls[name] = new URL(name, base).href
  return urls
}

async function openMicrophone(session, urls, onUpdate, onProgress) {
  let media = null
  let audio = null
  let worker = null
  let stopped = false
  let lastText = ''
  let stableTimer = 0

  const release = () => {
    if (stopped) return
    stopped = true
    window.clearTimeout(stableTimer)
    if (worker) {
      worker.terminate()
      worker = null
    }
    if (media) {
      for (const track of media.getTracks()) track.stop()
      media = null
    }
    if (audio) {
      audio.close()
      audio = null
    }
    for (const url of Object.values(urls)) URL.revokeObjectURL(url)
  }
  const stop = () => {
    const text = lastText
    release()
    session.finish(text)
  }

  try {
    media = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
    if (stopped) throw new Error('listen() stopped')
    worker = new Worker(new URL('./asr-worker.js', import.meta.url))
    const ready = new Promise((resolve, reject) => {
      worker.onerror = () => reject(new Error('recognizer failed to start'))
      worker.onmessage = (event) => {
        const message = event.data || {}
        if (message.type === 'status') reportProgress(message.status, onProgress)
        else if (message.type === 'ready') resolve()
        else if (message.type === 'error') reject(new Error(message.message || 'recognizer failed to start'))
      }
    })
    worker.postMessage({ type: 'init', files: urls })
    await ready
    if (stopped) throw new Error('listen() stopped')

    worker.onmessage = (event) => {
      if (stopped) return
      const message = event.data || {}
      if (message.type === 'partial') publish(message.text || '', false)
      if (message.type === 'final') {
        publish(message.text || lastText, true)
        stop()
      }
    }

    audio = new AudioContext()
    await audio.resume()
    await audio.audioWorklet.addModule(new URL('./audio-processor.js', import.meta.url))
    const source = audio.createMediaStreamSource(media)
    const node = new AudioWorkletNode(audio, 'pcm-capture')
    node.port.onmessage = (event) => {
      if (worker && !stopped) worker.postMessage({ type: 'audio', samples: event.data }, [event.data.buffer])
    }
    source.connect(node)
    return stop
  } catch (error) {
    release()
    throw error
  }

  function reportProgress(status, onProgress) {
    if (!onProgress) return
    const match = /Downloading data\.\.\.\s*\((\d+)\/(\d+)\)/.exec(String(status || ''))
    if (match) onProgress(Number(match[1]), Number(match[2]))
  }

  function publish(text, final) {
    window.clearTimeout(stableTimer)
    const heard = String(text || '').trim()
    if (heard) lastText = heard
    const view = final ? session.finish(lastText) : session.update(lastText)
    if (onUpdate) onUpdate(view)
    if (!final && lastText) {
      stableTimer = window.setTimeout(() => {
        if (!stopped && onUpdate) onUpdate(session.update(lastText))
      }, 500)
    }
  }
}
