const MAX_CHARS = 20_000
const MAX_TARGET_WORDS = 200
const MAX_HEARD_WORDS = 2_000
const MAX_REPEAT = 4
const COST_MATCH = 0
const COST_REPEAT = 1
const COST_MISS = 1
const COST_EXTRA = 4
const COST_SUB = 5

function splitWords(text) {
  return String(text)
    .split(/\s+/)
    .filter(Boolean)
    .map((display) => ({
      display,
      norm: normalizeToken(display),
    }))
    .filter((word) => word.norm)
}

function tokenize(text) {
  return splitWords(text).map((word) => word.norm)
}

export function trackSentence(text) {
  const sentence = String(text ?? '')
  if (sentence.length > MAX_CHARS) throw new RangeError('sentence is too long')
  const state = createTracker(sentence)
  if (state.words.length > MAX_TARGET_WORDS) throw new RangeError('sentence is too long')
  return {
    update(transcript) {
      return present(updateTracker(state, transcript))
    },
    finish(transcript) {
      if (typeof transcript === 'string') updateTracker(state, transcript)
      return present(commitTracker(state, { freeze: true }))
    },
    listen(options) {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        return Promise.reject(new Error('listen() needs a browser microphone'))
      }
      return import('./listen.js').then(({ startListening }) => startListening(this, options))
    },
  }
}

function present(view) {
  const words = []
  const extras = []
  for (const word of view.words) {
    if (word.status === 'extra') {
      const extra = { text: word.text, at: words.length }
      if (word.unclear) extra.unclear = true
      extras.push(extra)
      continue
    }
    const item = { text: word.text, status: word.status }
    if (word.heard) item.heard = word.heard
    if (word.unclear) item.unclear = true
    words.push(item)
  }
  return { words, extras }
}

function createTracker(text) {
  return {
    words: splitWords(text),
    accumulated: '',
    lastKey: '',
    stableTicks: 0,
    lastPartial: '',
    frozen: false,
    frozenView: null,
  }
}

function updateTracker(state, partialText) {
  if (state.frozen) return state.frozenView
  const partial = String(partialText ?? '')
  if (partial.length > MAX_CHARS) throw new RangeError('transcript is too long')
  const heardText = joinText(state.accumulated, partial)
  const heard = tokenize(heardText)
  if (heard.length > MAX_HEARD_WORDS) throw new RangeError('transcript is too long')
  const key = heard.join(' ')
  if (key && key === state.lastKey) state.stableTicks += 1
  else state.stableTicks = key ? 1 : 0
  state.lastKey = key
  state.lastPartial = partial
  return paint(state, heard)
}

function commitTracker(state, options = {}) {
  if (state.frozen) return state.frozenView
  state.accumulated = joinText(state.accumulated, state.lastPartial)
  state.lastPartial = ''
  state.lastKey = ''
  state.stableTicks = 0
  const heard = tokenize(state.accumulated)
  const view = paint(state, heard, { forceStable: true })
  const targetWords = view.words.filter((word) => word.status !== 'extra')
  const done = targetWords.every((word) => (
    word.status === 'matched' || word.status === 'missed' || word.status === 'wrong'
  ))
  if (done || options.freeze) {
    state.frozen = true
    state.frozenView = view
  }
  return view
}

function normalizeToken(token) {
  return token.toLowerCase().replace(/[^a-z0-9']+/g, '')
}

function joinText(left, right) {
  const head = String(left || '').trim()
  const tail = String(right || '').trim()
  if (!head) return tail
  if (!tail) return head
  return `${head} ${tail}`
}

function align(target, heard) {
  const n = target.length
  const m = heard.length
  const dp = Array.from({ length: n + 1 }, () => Array(m + 1).fill(Number.POSITIVE_INFINITY))
  const prev = Array.from({ length: n + 1 }, () => Array(m + 1).fill(null))
  dp[0][0] = 0

  for (let j = 1; j <= m; j += 1) {
    dp[0][j] = dp[0][j - 1] + COST_EXTRA
    prev[0][j] = { i: 0, j: j - 1, type: 'extra' }
  }
  for (let i = 1; i <= n; i += 1) {
    dp[i][0] = dp[i - 1][0] + COST_MISS
    prev[i][0] = { i: i - 1, j: 0, type: 'miss' }
    for (let j = 1; j <= m; j += 1) {
      const same = target[i - 1] === heard[j - 1]
      let best = dp[i - 1][j - 1] + (same ? COST_MATCH : COST_SUB)
      let choice = { i: i - 1, j: j - 1, type: same ? 'match' : 'wrong' }

      const deleted = dp[i - 1][j] + COST_MISS
      if (deleted < best) {
        best = deleted
        choice = { i: i - 1, j, type: 'miss' }
      }

      let inserted = dp[i][j - 1] + COST_EXTRA
      let insertType = 'extra'
      for (let r = 1; r <= MAX_REPEAT && j - 1 - r >= 0; r += 1) {
        if (heard[j - 1 - r] === heard[j - 1]) {
          const repeated = dp[i][j - 1] + COST_REPEAT
          if (repeated < inserted) {
            inserted = repeated
            insertType = 'repeat'
          }
          break
        }
      }
      if (inserted < best) {
        best = inserted
        choice = { i, j: j - 1, type: insertType }
      }

      dp[i][j] = best
      prev[i][j] = choice
    }
  }

  let end = 0
  for (let i = 1; i <= n; i += 1) {
    if (dp[i][m] < dp[end][m] || (dp[i][m] === dp[end][m] && i > end)) end = i
  }

  const ops = []
  let i = end
  let j = m
  while (i > 0 || j > 0) {
    const step = prev[i][j]
    if (!step) break
    if (step.type === 'match' || step.type === 'wrong') {
      ops.push({ type: step.type, index: i - 1, heard: heard[j - 1], j: j - 1 })
    } else if (step.type === 'miss') {
      ops.push({ type: 'miss', index: i - 1 })
    } else if (step.type === 'extra' || step.type === 'repeat') {
      ops.push({ type: step.type, index: i, heard: heard[j - 1], j: j - 1 })
    }
    i = step.i
    j = step.j
  }
  ops.reverse()

  if (end < n) {
    const trailing = []
    while (ops.length && ops[ops.length - 1].type === 'extra') {
      const extra = ops[ops.length - 1]
      const later = ops.some((op) => op.type === 'match' && op.j > extra.j)
      if (later) break
      trailing.unshift(ops.pop())
    }
    if (trailing.length) {
      const guess = trailing.pop()
      for (const extra of trailing) ops.push(extra)
      ops.push({ type: 'guess', index: end, heard: guess.heard, j: guess.j })
    }
  }

  return { ops, end }
}

function blank(word) {
  return { text: word.display, status: 'pending', heard: null }
}

function paint(state, heard, options = {}) {
  const slice = state.words
  if (!heard.length) {
    return {
      words: slice.map(blank),
      transcript: state.lastPartial,
    }
  }

  const { ops } = align(slice.map((word) => word.norm), heard)
  const lastJ = heard.length - 1
  const volatile = !options.forceStable && state.stableTicks < 2
  const stable = (j) => j == null || !volatile || j < lastJ
  const settled = options.forceStable || !volatile
  const proved = (index) => {
    const later = ops.some((op) => op.type === 'match' && op.index > index && (settled || stable(op.j)))
    if (later) return true
    return settled && index === slice.length - 1
  }
  const extrasBefore = Array.from({ length: slice.length + 1 }, () => [])
  const targetOps = new Map()

  for (const op of ops) {
    if (op.type === 'repeat') continue
    if (op.type === 'extra') extrasBefore[Math.min(op.index, slice.length)].push(op)
    else targetOps.set(op.index, op)
  }

  const words = []
  for (let index = 0; index < slice.length; index += 1) {
    for (const extra of extrasBefore[index]) words.push(markExtra(extra, ops))
    const op = targetOps.get(index)
    const marked = markTarget(slice[index], op, proved, stable, settled && index === slice.length - 1)
    if (op?.type === 'guess' && !(settled && index === slice.length - 1)) marked.unclear = true
    words.push(marked)
  }
  for (const extra of extrasBefore[slice.length]) words.push(markExtra(extra, ops))

  return { words, transcript: state.lastPartial }
}

function markExtra(extra, ops) {
  const item = { text: extra.heard, status: 'extra', heard: null }
  if (!ops.some((op) => op.type === 'match' && op.j > extra.j)) item.unclear = true
  return item
}

function markTarget(word, op, proved, stable, settleGuess) {
  if (!op) return blank(word)
  if (op.type === 'guess') {
    if (settleGuess) return { text: word.display, status: 'wrong', heard: op.heard }
    return { text: word.display, status: 'preview', heard: op.heard }
  }
  if (op.type === 'miss') {
    return { text: word.display, status: proved(op.index) ? 'missed' : 'pending', heard: null }
  }
  if (op.type === 'match') {
    return { text: word.display, status: stable(op.j) ? 'matched' : 'preview', heard: null }
  }
  if (op.type === 'wrong') {
    return {
      text: word.display,
      status: proved(op.index) ? 'wrong' : 'preview',
      heard: op.heard,
    }
  }
  return blank(word)
}
