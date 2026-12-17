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
    .map((display) => {
      const quantity = compactQuantity(display)
      const unit = quantity ? null : standaloneUnit(stripEdges(display).toLowerCase())
      return {
        display,
        norm: quantity ? quantity.key : unit ? `unit:${unit}` : normalizeToken(display),
        quantity,
      }
    })
    .filter((word) => word.norm)
}

function tokenize(text, words = []) {
  const tokens = []
  for (const raw of String(text).split(/\s+/).filter(Boolean)) {
    const bits = raw.split(/[-‐‑–—]/)
    const pieces = bits.length > 1 && bits.every((bit) => isNumberPiece(bit)) ? bits : [raw]
    for (const piece of pieces) {
      const quantity = compactQuantity(piece)
      const norm = quantity ? quantity.key : normalizeToken(piece)
      if (norm) tokens.push(norm)
    }
  }
  return collapseQuantities(tokens, words)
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
  const heard = tokenize(heardText, state.words)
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
  const heard = tokenize(state.accumulated, state.words)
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

const ONES = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
}
const TENS = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
}
const UNIT_NAMES = [
  ['meter', ['meter', 'meters', 'metre', 'metres', 'm']],
  ['centimeter', ['centimeter', 'centimeters', 'centimetre', 'centimetres', 'cm']],
  ['millimeter', ['millimeter', 'millimeters', 'millimetre', 'millimetres', 'mm']],
  ['kilometer', ['kilometer', 'kilometers', 'kilometre', 'kilometres', 'km']],
  ['milliliter', ['milliliter', 'milliliters', 'millilitre', 'millilitres', 'ml', 'mls']],
  ['liter', ['liter', 'liters', 'litre', 'litres', 'l']],
  ['gram', ['gram', 'grams', 'g']],
  ['kilogram', ['kilogram', 'kilograms', 'kg']],
  ['milligram', ['milligram', 'milligrams', 'mg']],
  ['dollar', ['dollar', 'dollars', 'buck', 'bucks']],
  ['yen', ['yen']],
  ['minute', ['minute', 'minutes']],
  ['hour', ['hour', 'hours']],
  ['second', ['second', 'seconds']],
]
const UNIT_SUFFIXES = UNIT_NAMES
  .flatMap(([unit, names]) => names.map((name) => [name, unit]))
  .sort((left, right) => right[0].length - left[0].length)
const SPOKEN_UNIT = Object.fromEntries(
  UNIT_NAMES.flatMap(([unit, names]) => names.filter((name) => /^[a-z]+$/.test(name)).map((name) => [name, unit])),
)

function stripEdges(token) {
  return String(token).replace(/^[^\p{L}\p{N}$¥￥]+|[^\p{L}\p{N}]+$/gu, '')
}

function quantityKey(value, unit) {
  const number = Number.isInteger(value) ? String(value) : String(value)
  return unit ? `qty:${number}:${unit}` : `qty:${number}`
}

function sameAmount(left, right) {
  return Math.abs(left - right) < 1e-6
}

function exactUnit(token) {
  const found = UNIT_SUFFIXES.find(([name]) => name === token)
  return found ? found[1] : null
}

function standaloneUnit(token) {
  if (/^[a-z]$/.test(token)) return null
  return exactUnit(token)
}

function compactQuantity(display) {
  const token = stripEdges(display).toLowerCase()
  if (!token) return null
  let bare = null
  for (let index = 0; index < token.length; index += 1) {
    const found = quantityFrom(token, index)
    if (!found) continue
    if (!found.bare) return found.quantity
    if (found.start === 0 && found.end === token.length) bare = found.quantity
  }
  return bare
}

function quantityFrom(token, index) {
  let cursor = index
  let symbol = null
  if (token[index] === '$') {
    symbol = 'dollar'
    cursor += 1
  } else if (token[index] === '¥' || token[index] === '￥') {
    symbol = 'yen'
    cursor += 1
  }
  const digits = /^(\d+(?:\.\d+)?)/.exec(token.slice(cursor))
  if (digits) {
    const value = Number(digits[1])
    const after = cursor + digits[1].length
    const unit = unitPrefix(token.slice(after))
    if (unit && (!symbol || symbol === unit.unit)) {
      return packed(index, after + unit.length, value, unit.unit, false)
    }
    if (symbol) return packed(index, after, value, symbol, false)
    if (index === 0 && after === token.length) return packed(index, after, value, null, true)
    return null
  }
  return null
}

function packed(start, end, value, unit, bare) {
  return { start, end, bare, quantity: { value, unit, key: quantityKey(value, unit) } }
}

function unitPrefix(text) {
  for (const [name, unit] of UNIT_SUFFIXES) {
    if (!text.startsWith(name)) continue
    const next = text[name.length]
    if (next && /[a-z]/.test(name) && /[a-z]/.test(next)) continue
    return { unit, length: name.length }
  }
  return null
}

function isNumberPiece(piece) {
  const token = normalizeToken(piece)
  return Boolean(token) && (Object.hasOwn(ONES, token) || Object.hasOwn(TENS, token) || /^\d+(?:\.\d+)?$/.test(token))
}

function parseEnglishNumber(tokens, start) {
  let index = start
  if ((tokens[index] === 'a' || tokens[index] === 'an') && tokens[index + 1] === 'hundred') index += 1
  let total = 0
  let current = 0
  let seen = false
  while (index < tokens.length) {
    const token = tokens[index]
    if (token === 'and') {
      const next = tokens[index + 1]
      if (!seen || (!Object.hasOwn(ONES, next) && !Object.hasOwn(TENS, next))) break
      index += 1
      continue
    }
    if (Object.hasOwn(ONES, token)) {
      const ones = ONES[token]
      const onesPlace = current % 100
      if (onesPlace >= 20 && onesPlace % 10 === 0 && ones < 10) current += ones
      else if (onesPlace !== 0) break
      else current += ones
      seen = true
      index += 1
      continue
    }
    if (Object.hasOwn(TENS, token)) {
      if (current % 100 !== 0) break
      current += TENS[token]
      seen = true
      index += 1
      continue
    }
    if (token === 'hundred') {
      current = (current || 1) * 100
      seen = true
      index += 1
      continue
    }
    if (token === 'thousand' || token === 'million') {
      total += (current || 1) * (token === 'thousand' ? 1000 : 1000000)
      current = 0
      seen = true
      index += 1
      continue
    }
    if (token === 'point' && seen) {
      let fraction = ''
      let cursor = index + 1
      while (cursor < tokens.length && Object.hasOwn(ONES, tokens[cursor]) && ONES[tokens[cursor]] < 10) {
        fraction += String(ONES[tokens[cursor]])
        cursor += 1
      }
      if (!fraction) break
      return { value: total + current + Number(`0.${fraction}`), next: cursor }
    }
    if (!seen && /^\d+(?:\.\d+)?$/.test(token)) return { value: Number(token), next: index + 1 }
    break
  }
  if (!seen) return null
  return { value: total + current, next: index }
}

function collapseQuantities(tokens, words) {
  const pending = []
  words.forEach((word, index) => {
    if (word.quantity) pending.push({ ...word.quantity, index })
  })
  const unitKeys = new Set(words.flatMap((word) => (word.norm.startsWith('unit:') ? [word.norm] : [])))
  const out = []
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]
    if (token.startsWith('qty:')) {
      const found = pending.findIndex((item) => item.key === token)
      if (found !== -1) pending.splice(found, 1)
      out.push(token)
      index += 1
      continue
    }
    const number = parseEnglishNumber(tokens, index)
    const spoken = number ? spokenAmount(tokens, number) : null
    const taken = spoken ? takeQuantity(pending, spoken, words) : null
    if (!taken) {
      out.push(unitToken(token, unitKeys))
      index += 1
      continue
    }
    out.push(taken.key)
    index = taken.next
  }
  return out
}

function spokenAmount(tokens, number) {
  const unit = SPOKEN_UNIT[tokens[number.next]]
  if (!unit) return { value: number.value, unit: null, numberNext: number.next, next: number.next }
  return { value: number.value, unit, numberNext: number.next, next: number.next + 1 }
}

function takeQuantity(pending, spoken, words) {
  if (spoken.unit) {
    const glued = pending.findIndex((item) => item.unit === spoken.unit && sameAmount(item.value, spoken.value))
    if (glued !== -1) {
      const item = pending.splice(glued, 1)[0]
      return { key: item.key, next: spoken.next }
    }
    const bare = pending.findIndex((item) => (
      !item.unit && sameAmount(item.value, spoken.value) && nextUnit(words, item.index) === spoken.unit
    ))
    if (bare === -1) return null
    const item = pending.splice(bare, 1)[0]
    return { key: item.key, next: spoken.numberNext }
  }
  const bare = pending.findIndex((item) => !item.unit && sameAmount(item.value, spoken.value))
  const found = bare === -1
    ? pending.findIndex((item) => sameAmount(item.value, spoken.value))
    : bare
  if (found === -1) return null
  const item = pending.splice(found, 1)[0]
  return { key: item.key, next: spoken.numberNext }
}

function nextUnit(words, index) {
  const next = words[index + 1]
  if (!next?.norm.startsWith('unit:')) return null
  return next.norm.slice('unit:'.length)
}

function unitToken(token, unitKeys) {
  const unit = standaloneUnit(token)
  if (!unit) return token
  const key = `unit:${unit}`
  return unitKeys.has(key) ? key : token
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
