import { commitTracker, createTracker, updateTracker } from './tracker.js'

const SENTENCES = [
  {
    id: 'normal',
    label: '正常跟读',
    text: 'Please close the door.',
    script: [
      'Please',
      'Please close',
      'Please close the',
      'Please close the door.',
      'Please close the door.',
    ],
  },
  {
    id: 'miss',
    label: '漏词',
    text: 'Please close the door.',
    script: ['Please', 'Please the', 'Please the door.', 'Please the door.'],
  },
  {
    id: 'wrong',
    label: '读成别的词',
    text: 'Please close the door.',
    script: ['Please', 'Please open', 'Please open the', 'Please open the door.', 'Please open the door.'],
  },
  {
    id: 'reread',
    label: '停顿后重读',
    text: 'Please close the door.',
    script: [
      'Please close',
      'Please close',
      'Please close please close the',
      'Please close please close the door.',
      'Please close please close the door.',
    ],
  },
  {
    id: 'garbled',
    label: '读串了',
    text: 'Please close the door.',
    script: [
      'Please',
      'Please open',
      'Please open their',
      'Please open their door',
      'Please open their door',
    ],
  },
  {
    id: 'extra',
    label: '多读',
    text: 'Please close the door.',
    script: [
      'Please close the',
      'Please close the big',
      'Please close the big door.',
      'Please close the big door.',
    ],
  },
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
const playButton = document.querySelector('#play')
const micButton = document.querySelector('#mic')
const stopButton = document.querySelector('#stop')

let current = SENTENCES[0]
let tracker = createTracker(current.text)
let playTimer = 0
let stableTimer = 0
let worker = null
let audioCtx = null
let media = null
let finals = ''

for (const sentence of SENTENCES) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = sentence.label
  button.dataset.id = sentence.id
  button.addEventListener('click', () => select(sentence.id))
  picker.append(button)
}

playButton.addEventListener('click', playScript)
micButton.addEventListener('click', startMic)
stopButton.addEventListener('click', () => {
  render(commitTracker(tracker, { freeze: true }))
  stopMic()
})

select(current.id)

function select(id) {
  stopPlayback()
  current = SENTENCES.find((sentence) => sentence.id === id)
  tracker = createTracker(current.text)
  finals = ''
  raw.textContent = ''
  status.textContent = ''
  for (const button of picker.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === id))
  }
  render(updateTracker(tracker, ''))
}

function playScript() {
  stopPlayback()
  tracker = createTracker(current.text)
  finals = ''
  let index = 0
  const step = () => {
    const text = current.script[index]
    raw.textContent = text
    render(updateTracker(tracker, text))
    index += 1
    if (index < current.script.length) playTimer = window.setTimeout(step, 450)
    else status.textContent = '脚本放完了。'
  }
  status.textContent = '正在按脚本模拟识别结果。'
  step()
}

function stopPlayback() {
  window.clearTimeout(playTimer)
  window.clearTimeout(stableTimer)
  playTimer = 0
  stableTimer = 0
}

function httpsMicHint() {
  if (window.isSecureContext && navigator.mediaDevices?.getUserMedia) return ''
  const host = location.hostname
  return `麦克风需要加密页面。先打开 http://${host}:4173/dev-ca.cer 安装并信任证书，再打开 https://${host}:8443`
}

async function openMic() {
  const hint = httpsMicHint()
  if (hint) throw new Error(hint)
  if (media) {
    for (const track of media.getTracks()) track.stop()
    media = null
  }
  if (audioCtx) {
    await audioCtx.close()
    audioCtx = null
  }
  media = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  })
  audioCtx = new AudioContext()
  await audioCtx.resume()
}

async function startMic() {
  stopPlayback()
  tracker = createTracker(current.text)
  finals = ''
  raw.textContent = ''
  render(updateTracker(tracker, ''))
  stopButton.disabled = false
  micButton.disabled = true
  playButton.disabled = true
  try {
    await openMic()
  } catch (error) {
    status.textContent = error && error.message ? error.message : '麦克风打不开。'
    await stopMic({ keepStatus: true })
    return
  }
  status.textContent = '正在加载较大的英文模型，大约 180 MB，第一次会比较久。'

  worker = new Worker('/js/asr-worker.js')
  worker.onmessage = (event) => onWorker(event.data)
  worker.postMessage({ type: 'init' })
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
    await stopMic({ keepStatus: true })
    return
  }
  if (message.type === 'ready') {
    if (!media) return
    try {
      await beginCapture()
    } catch (error) {
      status.textContent = error && error.message ? error.message : '麦克风打不开。'
      await stopMic({ keepStatus: true })
    }
    return
  }
  if (message.type === 'partial') applyPartial(message.text)
  if (message.type === 'final') applyFinal(message.text)
}

function applyPartial(text) {
  window.clearTimeout(stableTimer)
  const live = String(text || '').trim()
  raw.textContent = [finals, live].filter(Boolean).join(' ')
  render(updateTracker(tracker, live))
  stableTimer = window.setTimeout(() => {
    render(updateTracker(tracker, live))
  }, 500)
}

function applyFinal(text) {
  window.clearTimeout(stableTimer)
  const live = String(text || '').trim()
  if (live) {
    updateTracker(tracker, live)
    finals = [finals, live].filter(Boolean).join(' ')
  }
  raw.textContent = finals
  render(commitTracker(tracker))
}

async function beginCapture() {
  if (!media || !audioCtx) return
  await audioCtx.resume()
  await audioCtx.audioWorklet.addModule('/js/audio-processor.js')
  const source = audioCtx.createMediaStreamSource(media)
  const node = new AudioWorkletNode(audioCtx, 'pcm-capture')
  node.port.onmessage = (event) => {
    const samples = event.data
    worker.postMessage({ type: 'audio', samples }, [samples.buffer])
  }
  source.connect(node)
  status.textContent = '正在听。请读上面这句。'
}

async function stopMic({ keepStatus = false } = {}) {
  stopPlayback()
  if (worker) {
    worker.postMessage({ type: 'stop' })
    worker.terminate()
    worker = null
  }
  if (media) {
    for (const track of media.getTracks()) track.stop()
    media = null
  }
  if (audioCtx) {
    await audioCtx.close()
    audioCtx = null
  }
  micButton.disabled = false
  playButton.disabled = false
  stopButton.disabled = true
  if (!keepStatus) status.textContent = '已停止。'
}

function render(view) {
  unclear.hidden = !view.unclear
  words.replaceChildren()
  for (const word of view.words) {
    const span = document.createElement('span')
    span.className = `word ${word.status}`
    span.dataset.status = word.status
    span.append(word.text)
    const label = STATUS_LABEL[word.status]
    if (word.heard && (word.status === 'wrong' || word.status === 'preview')) {
      const note = document.createElement('small')
      note.textContent = `${label} · 听成 ${word.heard}`
      span.append(note)
    } else {
      const note = document.createElement('small')
      note.textContent = label
      span.append(note)
    }
    words.append(span)
  }
}
