import { trackSentence } from './tracker.js'

const SENTENCES = [
  { id: 'door', label: '关门', text: 'Please close the door.' },
  { id: 'water', label: '倒水', text: 'We need more water.' },
  { id: 'yard', label: '院子', text: 'The small dog chased the black cat.' },
]

const STATUS_LABEL = {
  pending: '未读',
  preview: '预览',
  matched: '跟上',
  missed: '漏了',
  wrong: '读错',
  extra: '多读',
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
stopButton.addEventListener('click', () => finish('已停止。'))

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
    status.textContent = error && error.message ? error.message : '麦克风打不开。'
    finish('麦克风打不开。', { keepStatus: true })
    return
  }
  if (token !== run) {
    releaseAudio()
    return
  }
  audioCtx = new AudioContext()
  await audioCtx.resume()
  ensureWorker()
  status.textContent = '正在朗读示范。'
  try {
    await speak(current.text, token)
  } catch (error) {
    if (token !== run) return
    status.textContent = error && error.message ? error.message : '朗读没有完成。'
    finish(status.textContent, { keepStatus: true })
    return
  }
  if (token !== run) return
  wantCapture = true
  if (workerReady) {
    try {
      await beginCapture()
    } catch (error) {
      status.textContent = error && error.message ? error.message : '麦克风打不开。'
      finish(status.textContent, { keepStatus: true })
    }
    return
  }
  status.textContent = '正在加载较大的英文模型，大约 180 MB，第一次会比较久。'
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
      reject(new Error('这台浏览器没有朗读。'))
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
      else fail(new Error('朗读没有完成。'))
    }
    window.speechSynthesis.speak(utter)
  })
}

function httpsMicHint() {
  if (window.isSecureContext && navigator.mediaDevices?.getUserMedia) return ''
  const host = location.hostname
  return `麦克风需要加密页面。先打开 http://${host}:4173/dev-ca.cer 安装并信任证书，再打开 https://${host}:8443`
}

async function ensureWorker() {
  if (worker) {
    if (workerReady) {
      download.hidden = false
      download.textContent = '模型已在这台设备上。'
      worker.postMessage({ type: 'reset' })
    }
    return
  }
  await controlRuntime()
  if (worker) return
  worker = new Worker('/js/asr-worker.js')
  worker.onmessage = (event) => onWorker(event.data)
  worker.postMessage({ type: 'init' })
}

async function controlRuntime() {
  if (!('serviceWorker' in navigator)) return
  try {
    await navigator.serviceWorker.register('/sw.js')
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
    download.textContent = '模型已在这台设备上。'
    if (!wantCapture) return
    try {
      await beginCapture()
    } catch (error) {
      status.textContent = error && error.message ? error.message : '麦克风打不开。'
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
  download.textContent = `模型 ${formatMb(match[1])} / ${formatMb(match[2])}`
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
  finish('这一句定格了。')
}

async function beginCapture() {
  if (!wantCapture || !media || !audioCtx || workletNode || openingCapture) return
  openingCapture = true
  await audioCtx.resume()
  await audioCtx.audioWorklet.addModule('/js/audio-processor.js')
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
  status.textContent = '正在听。请跟着读上面这句。'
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
    ? `${label} · 听成 ${heard}`
    : label
  span.append(note)
  return span
}
