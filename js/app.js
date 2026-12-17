import { trackSentence } from './tracker.js'

const SENTENCES = [
  { id: 'door', label: 'Close the door', text: 'Please close the door.' },
  { id: 'water', label: 'More water', text: 'We need more water.' },
  { id: 'yard', label: 'The yard', text: 'The small dog chased the black cat.' },
  { id: 'yen', label: 'Under ¥200', text: 'I managed under ¥200 last month.' },
]

const STATUS_LABEL = {
  pending: 'Not yet',
  preview: 'Preview',
  matched: 'Matched',
  missed: 'Missed',
  wrong: 'Wrong',
  extra: 'Extra',
}

const picker = document.querySelector('#picker')
const words = document.querySelector('#words')
const unclear = document.querySelector('#unclear')
const raw = document.querySelector('#raw')
const status = document.querySelector('#status')
const download = document.querySelector('#download')
const playButton = document.querySelector('#play')
const stopButton = document.querySelector('#stop')

let current = SENTENCES[0]
let session = trackSentence(current.text)
let run = 0
let stableTimer = 0
let worker = null
let workerReady = false
let audioCtx = null
let media = null
let sourceNode = null
let workletNode = null
let wantCapture = false
let openingCapture = false
let listening = false
let finals = ''

for (const sentence of SENTENCES) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = sentence.label
  button.dataset.id = sentence.id
  button.addEventListener('click', () => select(sentence.id))
  picker.append(button)
}

playButton.addEventListener('click', listenAlong)
stopButton.addEventListener('click', () => finish('Stopped.'))

select(current.id)

function select(id) {
  cancelRun()
  current = SENTENCES.find((sentence) => sentence.id === id)
  session = trackSentence(current.text)
  finals = ''
  raw.textContent = ''
  status.textContent = ''
  for (const button of picker.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === id))
  }
  render(session.update(''))
  if (workerReady) worker.postMessage({ type: 'reset' })
}

async function listenAlong() {
  const hint = httpsMicHint()
  if (hint) {
    status.textContent = hint
    return
  }
  const token = beginRun()
  session = trackSentence(current.text)
  finals = ''
  raw.textContent = ''
  render(session.update(''))
  playButton.disabled = true
  stopButton.disabled = false
  try {
    media = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
  } catch (error) {
    if (token !== run) return
    status.textContent = error && error.message ? error.message : 'The microphone could not be opened.'
    finish('The microphone could not be opened.', { keepStatus: true })
    return
  }
  if (token !== run) {
    releaseAudio()
    return
  }
  audioCtx = new AudioContext()
  await audioCtx.resume()
  ensureWorker()
  status.textContent = 'Playing the example.'
  try {
    await speak(current.text, token)
  } catch (error) {
    if (token !== run) return
    status.textContent = error && error.message ? error.message : 'The example did not finish.'
    finish(status.textContent, { keepStatus: true })
    return
  }
  if (token !== run) return
  wantCapture = true
  if (workerReady) {
    try {
      await beginCapture()
    } catch (error) {
      status.textContent = error && error.message ? error.message : 'The microphone could not be opened.'
      finish(status.textContent, { keepStatus: true })
    }
    return
  }
  status.textContent = 'Loading the English model, about 80 MB. The first time takes a while.'
}

function beginRun() {
  run += 1
  window.speechSynthesis?.cancel()
  window.clearTimeout(stableTimer)
  releaseAudio()
  listening = false
  wantCapture = false
  if (workerReady) worker.postMessage({ type: 'reset' })
  return run
}

function cancelRun() {
  run += 1
  window.speechSynthesis?.cancel()
  window.clearTimeout(stableTimer)
  releaseAudio()
  listening = false
  wantCapture = false
  playButton.disabled = false
  stopButton.disabled = true
}

function speak(text, token) {
  return new Promise((resolve, reject) => {
    if (!window.speechSynthesis) {
      reject(new Error('This browser cannot speak the example.'))
      return
    }
    const utter = new SpeechSynthesisUtterance(text)
    utter.lang = 'en-US'
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve()
    }
    const fail = (error) => {
      if (settled || token !== run) return
      settled = true
      window.clearTimeout(timer)
      reject(error)
    }
    const words = text.split(/\s+/).filter(Boolean).length
    const timer = window.setTimeout(finish, Math.max(4000, words * 700))
    utter.onend = finish
    utter.onerror = (event) => {
      if (token !== run || event.error === 'canceled' || event.error === 'interrupted') finish()
      else fail(new Error('The example did not finish.'))
    }
    window.speechSynthesis.speak(utter)
  })
}

function httpsMicHint() {
  if (window.isSecureContext && navigator.mediaDevices?.getUserMedia) return ''
  const host = location.hostname
  return `The microphone needs HTTPS. Open http://${host}:4173/dev-ca.cer, install and trust the certificate, then open https://${host}:8443`
}

async function ensureWorker() {
  if (worker) {
    if (workerReady) {
      download.hidden = false
      download.textContent = 'The model is already on this device.'
      worker.postMessage({ type: 'reset' })
    }
    return
  }
  await controlRuntime()
  if (worker) return
  worker = new Worker(new URL('./asr-worker.js', import.meta.url))
  worker.onmessage = (event) => onWorker(event.data)
  const runtimeFile = (name) => new URL(`../runtime/${name}`, import.meta.url).href
  worker.postMessage({
    type: 'init',
    files: {
      'sherpa-onnx-wasm-main-asr.js': runtimeFile('sherpa-onnx-wasm-main-asr.en-68.js'),
      'sherpa-onnx-wasm-main-asr.wasm': runtimeFile('sherpa-onnx-wasm-main-asr.wasm'),
      'sherpa-onnx-wasm-main-asr.en-68.data': runtimeFile('sherpa-onnx-wasm-main-asr.en-68.data'),
      'sherpa-onnx-asr.js': runtimeFile('sherpa-onnx-asr.js'),
    },
  })
}

async function controlRuntime() {
  if (!('serviceWorker' in navigator)) return
  try {
    await navigator.serviceWorker.register(new URL('../sw.js', import.meta.url))
    await navigator.serviceWorker.ready
    if (navigator.serviceWorker.controller) return
    await new Promise((resolve) => {
      const timer = window.setTimeout(resolve, 3000)
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.clearTimeout(timer)
        resolve()
      }, { once: true })
    })
  } catch {
    // The page can still load the model directly.
  }
}

async function onWorker(message) {
  if (message.type === 'status') {
    showDownload(message.status)
    return
  }
  if (message.type === 'log' && message.message) {
    console.warn(message.message)
    return
  }
  if (message.type === 'error') {
    status.textContent = message.message
    finish(message.message, { keepStatus: true, dropWorker: true })
    return
  }
  if (message.type === 'ready') {
    workerReady = true
    download.hidden = false
    download.textContent = 'The model is already on this device.'
    if (!wantCapture) return
    try {
      await beginCapture()
    } catch (error) {
      status.textContent = error && error.message ? error.message : 'The microphone could not be opened.'
      finish(status.textContent, { keepStatus: true })
    }
    return
  }
  if (!listening) return
  if (message.type === 'partial') applyPartial(message.text)
  if (message.type === 'final') applyFinal(message.text)
}

function showDownload(text) {
  const match = /Downloading data\.\.\.\s*\((\d+)\/(\d+)\)/.exec(String(text || ''))
  if (!match) return
  download.hidden = false
  download.textContent = `Model ${formatMb(match[1])} / ${formatMb(match[2])}`
}

function formatMb(bytes) {
  return `${Math.round(Number(bytes) / 1024 / 1024)} MB`
}

function applyPartial(text) {
  window.clearTimeout(stableTimer)
  const live = String(text || '').trim()
  const heard = [finals, live].filter(Boolean).join(' ')
  raw.textContent = heard
  render(session.update(heard))
  stableTimer = window.setTimeout(() => {
    render(session.update(heard))
  }, 500)
}

function applyFinal(text) {
  window.clearTimeout(stableTimer)
  const live = String(text || '').trim()
  if (live) finals = [finals, live].filter(Boolean).join(' ')
  raw.textContent = finals
  render(session.finish(finals))
  finish('This sentence is frozen.')
}

async function beginCapture() {
  if (!wantCapture || !media || !audioCtx || workletNode || openingCapture) return
  openingCapture = true
  await audioCtx.resume()
  await audioCtx.audioWorklet.addModule(new URL('./audio-processor.js', import.meta.url))
  openingCapture = false
  if (!wantCapture || !media || workletNode) return
  sourceNode = audioCtx.createMediaStreamSource(media)
  workletNode = new AudioWorkletNode(audioCtx, 'pcm-capture')
  workletNode.port.onmessage = (event) => {
    const samples = event.data
    if (worker && listening) worker.postMessage({ type: 'audio', samples }, [samples.buffer])
  }
  sourceNode.connect(workletNode)
  listening = true
  status.textContent = 'Listening. Read the sentence above.'
}

function releaseAudio() {
  if (workletNode) {
    workletNode.port.onmessage = null
    workletNode.disconnect()
    workletNode = null
  }
  if (sourceNode) {
    sourceNode.disconnect()
    sourceNode = null
  }
  if (media) {
    for (const track of media.getTracks()) track.stop()
    media = null
  }
  if (audioCtx) {
    audioCtx.close()
    audioCtx = null
  }
}

function finish(text, { keepStatus = false, dropWorker = false } = {}) {
  cancelRun()
  if (dropWorker && worker) {
    worker.terminate()
    worker = null
    workerReady = false
  }
  if (!keepStatus) status.textContent = text
}

function render(view) {
  unclear.hidden = !hasUnclear(view)
  words.replaceChildren()
  const extrasAt = Array.from({ length: view.words.length + 1 }, () => [])
  for (const extra of view.extras) extrasAt[extra.at].push(extra)
  for (let index = 0; index < view.words.length; index += 1) {
    for (const extra of extrasAt[index]) words.append(wordSpan(extra.text, 'extra'))
    words.append(wordSpan(view.words[index].text, view.words[index].status, view.words[index].heard))
  }
  for (const extra of extrasAt[view.words.length]) words.append(wordSpan(extra.text, 'extra'))
}

function hasUnclear(view) {
  return view.words.some((word) => word.unclear) || view.extras.some((extra) => extra.unclear)
}

function wordSpan(text, status, heard) {
  const span = document.createElement('span')
  span.className = `word ${status}`
  span.dataset.status = status
  span.append(text)
  const label = STATUS_LABEL[status]
  const note = document.createElement('small')
  note.textContent = heard && (status === 'wrong' || status === 'preview')
    ? `${label} · heard ${heard}`
    : label
  span.append(note)
  return span
}
