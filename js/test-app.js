import { CASES } from './cases.js'
import { trackSentence } from './tracker.js'

const STATUS_LABEL = {
  pending: 'Not yet',
  preview: 'Preview',
  matched: 'Matched',
  missed: 'Missed',
  wrong: 'Wrong',
  extra: 'Extra',
}

const progress = document.querySelector('#progress')
const target = document.querySelector('#target')
const speak = document.querySelector('#speak')
const words = document.querySelector('#words')
const unclear = document.querySelector('#unclear')
const raw = document.querySelector('#raw')
const status = document.querySelector('#status')
const startButton = document.querySelector('#start')
const againButton = document.querySelector('#again')
const saveButton = document.querySelector('#save')

let done = new Set()
let cursor = 0
let session = null
let view = null
let finals = ''
let worker = null
let workerReady = false
let audioCtx = null
let media = null
let stableTimer = 0
let saving = false
const perfMode = new URLSearchParams(location.search).get('perf') === '1'
let perfReadyMs = 0
let perfHeap = 0
let perfAudioMs = 0
let perfDecodeMs = 0
let perfMaxDecode = 0
let perfChunks = 0
let longTaskCount = 0
let longTaskMax = 0

if (perfMode && window.PerformanceObserver) {
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longTaskCount += 1
        longTaskMax = Math.max(longTaskMax, entry.duration)
      }
    })
    observer.observe({ type: 'longtask', buffered: true })
  } catch {
    // This browser does not report long tasks.
  }
}

startButton.addEventListener('click', startReading)
againButton.addEventListener('click', readAgain)
saveButton.addEventListener('click', saveReading)

await loadDone()
showCase()

function resetSentencePerf() {
  perfAudioMs = 0
  perfDecodeMs = 0
  perfMaxDecode = 0
  perfChunks = 0
  longTaskCount = 0
  longTaskMax = 0
}

async function loadDone() {
  if (perfMode) {
    cursor = 0
    const lede = document.querySelector('.lede')
    if (lede) lede.textContent = 'Performance test. Read the line under "Read this", pause when you finish, then save. Timing and memory are written to results/perf.jsonl.'
    return
  }
  const response = await fetch('/api/results')
  const body = await response.json()
  done = new Set((body.items || []).map((item) => item.id))
  cursor = CASES.findIndex((item) => !done.has(item.id))
  if (cursor < 0) cursor = CASES.length
}

function showCase() {
  window.clearTimeout(stableTimer)
  if (cursor >= CASES.length) {
    progress.textContent = `${CASES.length} / ${CASES.length}`
    target.textContent = ''
    speak.textContent = 'All sentences are done.'
    words.replaceChildren()
    raw.textContent = ''
    unclear.hidden = true
    startButton.disabled = true
    saveButton.disabled = true
    status.textContent = 'Results are in results/read-along.jsonl.'
    return
  }
  const item = CASES[cursor]
  session = trackSentence(item.target)
  view = session.update('')
  finals = ''
  progress.textContent = `${cursor + 1} / ${CASES.length}`
  target.textContent = item.target
  speak.textContent = item.speak
  raw.textContent = ''
  startButton.disabled = false
  saveButton.disabled = true
  status.textContent = done.has(item.id) ? 'This sentence already has a record. Reading it again saves another one.' : 'Choose Start reading when you are ready.'
  render(view)
}

function httpsMicHint() {
  if (window.isSecureContext && navigator.mediaDevices?.getUserMedia) return ''
  const host = location.hostname
  return `The microphone needs HTTPS. Open http://${host}:4173/dev-ca.cer, install and trust the certificate, then open https://${host}:8443`
}

async function openMic() {
  const hint = httpsMicHint()
  if (hint) throw new Error(hint)
  await stopCapture()
  media = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  })
  audioCtx = new AudioContext()
  await audioCtx.resume()
}

async function readAgain() {
  if (saving) return
  window.clearTimeout(stableTimer)
  await stopCapture()
  if (cursor >= CASES.length) cursor = 0
  showCase()
  if (worker && workerReady) worker.postMessage({ type: 'reset' })
}

async function startReading() {
  const item = CASES[cursor]
  session = trackSentence(item.target)
  view = session.update('')
  finals = ''
  raw.textContent = ''
  render(view)
  startButton.disabled = true
  saveButton.disabled = true
  try {
    await openMic()
  } catch (error) {
    status.textContent = error && error.message ? error.message : 'The microphone could not be opened.'
    startButton.disabled = false
    return
  }
  resetSentencePerf()
  status.textContent = workerReady ? 'Listening. Read the sentence above.' : 'Loading the English model, about 180 MB.'
  if (!worker) {
    worker = new Worker('/js/asr-worker.js')
    worker.onmessage = (event) => onWorker(event.data)
    worker.postMessage({ type: 'init' })
    return
  }
  if (workerReady) {
    worker.postMessage({ type: 'reset' })
    finals = ''
    await beginCapture()
  }
}

async function onWorker(message) {
  if (message.type === 'status' && message.status) {
    status.textContent = message.status
    return
  }
  if (message.type === 'log' && message.message) {
    console.warn(message.message)
    return
  }
  if (message.type === 'error') {
    status.textContent = message.message
    await stopCapture()
    startButton.disabled = false
    return
  }
  if (message.type === 'ready') {
    workerReady = true
    if (!media) return
    try {
      await beginCapture()
    } catch (error) {
      status.textContent = error && error.message ? error.message : 'The microphone could not be opened.'
      await stopCapture()
      startButton.disabled = false
    }
    return
  }
  if (message.type === 'perf') {
    if (message.kind === 'ready') {
      perfReadyMs = message.readyMs
      perfHeap = message.heapBytes
    }
    if (message.kind === 'chunk') {
      perfChunks += 1
      perfAudioMs += message.audioMs
      perfDecodeMs += message.decodeMs
      perfMaxDecode = Math.max(perfMaxDecode, message.decodeMs)
      perfHeap = Math.max(perfHeap, message.heapBytes || 0)
    }
    return
  }
  if (message.type === 'partial') applyPartial(message.text)
  if (message.type === 'final') applyFinal(message.text)
}

function applyPartial(text) {
  window.clearTimeout(stableTimer)
  const live = String(text || '').trim()
  const heard = [finals, live].filter(Boolean).join(' ')
  raw.textContent = heard
  view = session.update(heard)
  render(view)
  stableTimer = window.setTimeout(() => {
    view = session.update(heard)
    render(view)
  }, 500)
}

function applyFinal(text) {
  window.clearTimeout(stableTimer)
  const live = String(text || '').trim()
  if (live) finals = [finals, live].filter(Boolean).join(' ')
  raw.textContent = finals
  view = session.update(finals)
  render(view)
  saveButton.disabled = false
}

async function beginCapture() {
  if (!media || !audioCtx) return
  await audioCtx.resume()
  await audioCtx.audioWorklet.addModule('/js/audio-processor.js')
  const source = audioCtx.createMediaStreamSource(media)
  const node = new AudioWorkletNode(audioCtx, 'pcm-capture')
  node.port.onmessage = (event) => {
    const samples = event.data
    if (worker) worker.postMessage({ type: 'audio', samples }, [samples.buffer])
  }
  source.connect(node)
  saveButton.disabled = false
  status.textContent = 'Listening. Read the sentence above.'
}

async function saveReading() {
  if (saving || cursor >= CASES.length) return
  saving = true
  saveButton.disabled = true
  window.clearTimeout(stableTimer)
  await stopCapture()
  view = session.finish(finals)
  render(view)
  const item = CASES[cursor]
  const record = {
    id: item.id,
    target: item.target,
    speak: item.speak,
    expect: item.expect,
    raw: raw.textContent,
    unclear: Boolean(view && hasUnclear(view)),
    words: (view ? view.words : []).map((word) => ({
      text: word.text,
      status: word.status,
      heard: word.heard,
    })),
    at: new Date().toISOString(),
  }
  const response = await fetch('/api/results', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(record),
  })
  if (response.ok && perfMode) {
    const jsHeap = performance.memory ? performance.memory.usedJSHeapSize : null
    await fetch('/api/perf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: item.id,
        at: record.at,
        ua: navigator.userAgent,
        readyMs: Math.round(perfReadyMs),
        heapBytes: perfHeap,
        jsHeap,
        audioMs: Math.round(perfAudioMs),
        decodeMs: Math.round(perfDecodeMs),
        maxDecodeMs: Math.round(perfMaxDecode),
        chunks: perfChunks,
        rtf: perfAudioMs ? Number((perfDecodeMs / perfAudioMs).toFixed(3)) : null,
        longTasks: longTaskCount,
        maxLongTaskMs: Math.round(longTaskMax),
      }),
    })
  }
  saving = false
  if (!response.ok) {
    status.textContent = 'The result was not saved. Choose Finish and save again.'
    saveButton.disabled = false
    startButton.disabled = false
    return
  }
  done.add(item.id)
  cursor += 1
  status.textContent = 'Saved.'
  showCase()
}

async function stopCapture() {
  if (media) {
    for (const track of media.getTracks()) track.stop()
    media = null
  }
  if (audioCtx) {
    await audioCtx.close()
    audioCtx = null
  }
}

function render(next) {
  unclear.hidden = !hasUnclear(next)
  words.replaceChildren()
  const extrasAt = Array.from({ length: next.words.length + 1 }, () => [])
  for (const extra of next.extras) extrasAt[extra.at].push(extra)
  for (let index = 0; index < next.words.length; index += 1) {
    for (const extra of extrasAt[index]) words.append(wordSpan(extra.text, 'extra'))
    const word = next.words[index]
    words.append(wordSpan(word.text, word.status, word.heard))
  }
  for (const extra of extrasAt[next.words.length]) words.append(wordSpan(extra.text, 'extra'))
}

function hasUnclear(view) {
  return view.words.some((word) => word.unclear) || view.extras.some((extra) => extra.unclear)
}

function wordSpan(text, status, heard) {
  const span = document.createElement('span')
  span.className = `word ${status}`
  span.dataset.status = status
  span.append(text)
  const label = STATUS_LABEL[status] || status
  const note = document.createElement('small')
  note.textContent = heard && (status === 'wrong' || status === 'preview')
    ? `${label} · heard ${heard}`
    : label
  span.append(note)
  return span
}
