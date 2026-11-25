const MAX_REPEAT = 4
const COST_MATCH = 0
const COST_REPEAT = 1
const COST_GAP = 4
const COST_SUB = 5

export function splitWords(text) {
  return String(text)
    .split(/\s+/)
    .filter(Boolean)
    .map((display) => ({
      display,
      norm: normalizeToken(display),
    }))
    .filter((word) => word.norm)
}

export function tokenize(text) {
  return splitWords(text).map((word) => word.norm)
}

export function createTracker(text) {
  return {
    words: splitWords(text),
    locked: [],
    lockedTargetCount: 0,
    lastKey: '',
    stableTicks: 0,
    lastPartial: '',
    frozen: false,
    frozenView: null,
  }
}

export function updateTracker(state, partialText) {
  if (state.frozen) return state.frozenView
  const partial = String(partialText ?? '')
  const heard = tokenize(partial)
  const key = heard.join(' ')
  if (key && key === state.lastKey) state.stableTicks += 1
  else state.stableTicks = key ? 1 : 0
  state.lastKey = key
  state.lastPartial = partial
  return paint(state, heard)
}

export function commitTracker(state, options = {}) {
  if (state.frozen) return state.frozenView
  const heard = tokenize(state.lastPartial)
  const view = paint(state, heard, { forceStable: true })
  const prefix = []
  let targetCount = state.lockedTargetCount
  for (const word of view.words.slice(state.locked.length)) {
    if (word.status === 'pending' || word.status === 'preview') break
    prefix.push(copyMark(word))
    if (word.status !== 'extra') targetCount += 1
  }
  state.locked = [...state.locked.map(copyMark), ...prefix]
  state.lockedTargetCount = targetCount
  state.lastKey = ''
  state.stableTicks = 0
  state.lastPartial = ''
  const done = targetCount >= state.words.length
  if (done || options.freeze) {
    state.frozen = true
    state.frozenView = view
  }
  return view
}

function normalizeToken(token) {
  return token.toLowerCase().replace(/[^a-z0-9']+/g, '')
}

export function align(target, heard) {
  const n = target.length
  const m = heard.length
  const dp = Array.from({ length: n + 1 }, () => Array(m + 1).fill(Number.POSITIVE_INFINITY))
  const prev = Array.from({ length: n + 1 }, () => Array(m + 1).fill(null))
  dp[0][0] = 0

  for (let j = 1; j <= m; j += 1) {
    dp[0][j] = dp[0][j - 1] + COST_GAP
    prev[0][j] = { i: 0, j: j - 1, type: 'extra' }
  }
  for (let i = 1; i <= n; i += 1) {
    dp[i][0] = dp[i - 1][0] + COST_GAP
    prev[i][0] = { i: i - 1, j: 0, type: 'miss' }
    for (let j = 1; j <= m; j += 1) {
      const same = target[i - 1] === heard[j - 1]
      let best = dp[i - 1][j - 1] + (same ? COST_MATCH : COST_SUB)
      let choice = { i: i - 1, j: j - 1, type: same ? 'match' : 'wrong' }

      const deleted = dp[i - 1][j] + COST_GAP
      if (deleted < best) {
        best = deleted
        choice = { i: i - 1, j, type: 'miss' }
      }

      let inserted = dp[i][j - 1] + COST_GAP
      let insertType = 'extra'
      for (let r = 1; r <= MAX_REPEAT && i - r >= 0; r += 1) {
        if (target[i - r] === heard[j - 1]) {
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

function copyMark(word) {
  return { text: word.text, status: word.status, heard: word.heard ?? null }
}

function paint(state, heard, options = {}) {
  const slice = state.words.slice(state.lockedTargetCount)
  if (!heard.length) {
    return {
      words: [...state.locked.map(copyMark), ...slice.map(blank)],
      unclear: false,
      transcript: state.lastPartial,
    }
  }

  const { ops } = align(slice.map((word) => word.norm), heard)
  const lastJ = heard.length - 1
  const volatile = !options.forceStable && state.stableTicks < 2
  const stable = (j) => j == null || !volatile || j < lastJ
  const proved = (index) => ops.some((op) => op.type === 'match' && op.index > index && (options.forceStable || stable(op.j)))
  const extrasBefore = Array.from({ length: slice.length + 1 }, () => [])
  const targetOps = new Map()

  for (const op of ops) {
    if (op.type === 'repeat') continue
    if (op.type === 'extra') extrasBefore[Math.min(op.index, slice.length)].push(op)
    else targetOps.set(op.index, op)
  }

  const words = [...state.locked.map(copyMark)]
  let unclear = false
  for (let index = 0; index < slice.length; index += 1) {
    for (const extra of extrasBefore[index]) {
      words.push({ text: extra.heard, status: 'extra', heard: null })
      if (!ops.some((op) => op.type === 'match' && op.j > extra.j)) unclear = true
    }
    words.push(markTarget(slice[index], targetOps.get(index), proved, stable))
    if (targetOps.get(index)?.type === 'guess') unclear = true
  }
  for (const extra of extrasBefore[slice.length]) {
    words.push({ text: extra.heard, status: 'extra', heard: null })
    if (!ops.some((op) => op.type === 'match' && op.j > extra.j)) unclear = true
  }

  return { words, unclear, transcript: state.lastPartial }
}

function markTarget(word, op, proved, stable) {
  if (!op) return blank(word)
  if (op.type === 'guess') return { text: word.display, status: 'preview', heard: op.heard }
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
