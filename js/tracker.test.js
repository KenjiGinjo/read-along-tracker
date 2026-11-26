import assert from 'node:assert/strict'
import test from 'node:test'
import { commitTracker, createTracker, trackSentence, updateTracker } from './tracker.js'

const sentence = 'Please close the door.'

function marks(view) {
  return view.words.map((word) => word.status)
}

test('正常跟读：先预览，同一句再说一遍就确认', () => {
  const state = createTracker(sentence)
  const first = updateTracker(state, 'Please close the door.')
  assert.deepEqual(marks(first), ['matched', 'matched', 'matched', 'preview'])
  assert.equal(first.unclear, false)

  const second = updateTracker(state, 'Please close the door.')
  assert.deepEqual(marks(second), ['matched', 'matched', 'matched', 'matched'])
})

test('漏词：后面的词对上了，才把跳过的词标成漏了', () => {
  const state = createTracker(sentence)
  const early = updateTracker(state, 'Please the')
  assert.deepEqual(marks(early), ['matched', 'pending', 'preview', 'pending'])

  const view = updateTracker(state, 'Please the door.')
  assert.deepEqual(marks(view), ['matched', 'missed', 'matched', 'preview'])
})

test('读成别的词：后一个词能对上，才判定读错', () => {
  const state = createTracker(sentence)
  const early = updateTracker(state, 'Please open')
  assert.equal(early.words[1].status, 'preview')
  assert.equal(early.words[1].heard, 'open')
  assert.equal(early.unclear, true)

  const view = updateTracker(state, 'Please open the door.')
  assert.equal(view.words[1].status, 'wrong')
  assert.equal(view.words[1].heard, 'open')
  assert.equal(view.words[0].status, 'matched')
  assert.equal(view.words[2].status, 'matched')
})

test('停顿后重读：重复已经读过的词，不另判错', () => {
  const state = createTracker(sentence)
  updateTracker(state, 'Please close')
  const paused = updateTracker(state, 'Please close')
  assert.deepEqual(marks(paused), ['matched', 'matched', 'pending', 'pending'])

  const reread = updateTracker(state, 'Please close please close the door.')
  assert.deepEqual(marks(reread), ['matched', 'matched', 'matched', 'preview'])
  assert.equal(reread.words.some((word) => word.status === 'wrong'), false)
})

test('没听清：对不上后面的词时不判错', () => {
  const state = createTracker(sentence)
  const view = updateTracker(state, 'Please banana')
  assert.equal(view.unclear, true)
  assert.equal(view.words[0].status, 'matched')
  assert.equal(view.words[1].status, 'preview')
  assert.equal(view.words[1].heard, 'banana')

  const again = updateTracker(state, 'Please banana')
  assert.equal(again.unclear, true)
  assert.equal(again.words[1].status, 'preview')
  assert.equal(again.words.some((word) => word.status === 'wrong'), false)
})

test('读串了还能对上句尾：回头标读错，不整句停住', () => {
  const state = createTracker(sentence)
  const live = updateTracker(state, 'Please open their door')
  assert.equal(live.words[0].status, 'matched')
  assert.equal(live.words[3].status, 'preview')
  assert.notEqual(live.words[1].status, 'pending')

  const settled = updateTracker(state, 'Please open their door')
  assert.equal(settled.unclear, false)
  assert.equal(settled.words[1].status, 'wrong')
  assert.equal(settled.words[1].heard, 'open')
  assert.equal(settled.words[2].status, 'wrong')
  assert.equal(settled.words[2].heard, 'their')
  assert.equal(settled.words[3].status, 'matched')
})

test('多读的词单独显示，不把目标词判错', () => {
  const state = createTracker(sentence)
  updateTracker(state, 'Please close the big door.')
  const view = updateTracker(state, 'Please close the big door.')
  assert.deepEqual(
    view.words.map((word) => `${word.status}:${word.text}`),
    ['matched:Please', 'matched:close', 'matched:the', 'extra:big', 'matched:door.'],
  )
  assert.equal(view.unclear, false)
})

test('这一句定格之后不再改', () => {
  const state = createTracker(sentence)
  updateTracker(state, 'Please close the door.')
  const frozen = commitTracker(state)
  assert.deepEqual(marks(frozen), ['matched', 'matched', 'matched', 'matched'])

  const again = updateTracker(state, 'Please')
  assert.deepEqual(marks(again), ['matched', 'matched', 'matched', 'matched'])
})

test('隔开两个词，后面的词仍能对上', () => {
  const state = createTracker('I have three red books.')
  updateTracker(state, 'I have books.')
  const settled = commitTracker(state)
  assert.equal(settled.words[2].status, 'missed')
  assert.equal(settled.words[3].status, 'missed')
  assert.equal(settled.words[4].status, 'matched')
})

test('断成两段后按整句再对', () => {
  const state = createTracker(sentence)
  updateTracker(state, 'Please open')
  commitTracker(state)
  updateTracker(state, 'their door')
  const view = updateTracker(state, 'their door')
  assert.equal(view.words[1].status, 'wrong')
  assert.equal(view.words[1].heard, 'open')
  assert.equal(view.words[2].status, 'wrong')
  assert.equal(view.words[2].heard, 'their')
  assert.equal(view.words[3].status, 'matched')
})

test('句尾换词，停住后标成读错', () => {
  const ship = createTracker('I see a ship.')
  updateTracker(ship, 'I see a sheep.')
  const sheep = commitTracker(ship)
  assert.equal(sheep.words[3].status, 'wrong')
  assert.equal(sheep.words[3].heard, 'sheep')
  assert.equal(sheep.unclear, false)

  const water = createTracker('We need more water.')
  updateTracker(water, 'We need more coffee.')
  const coffee = commitTracker(water)
  assert.equal(coffee.words[3].status, 'wrong')
  assert.equal(coffee.words[3].heard, 'coffee')
})

test('对调的词不要当成重复吃掉', () => {
  const state = createTracker('The dog chased the cat.')
  updateTracker(state, 'The cat chased the dog.')
  const view = commitTracker(state)
  assert.equal(view.words[1].status, 'wrong')
  assert.equal(view.words[1].heard, 'cat')
  assert.equal(view.words[2].status, 'matched')
  assert.equal(view.words[4].status, 'wrong')
  assert.equal(view.words[4].heard, 'dog')
})

test('调用方只传目标句，边读边拿每个词的状态', () => {
  const session = trackSentence(sentence)
  const live = session.hear('Please close the door.')
  assert.equal(live.words.at(-1).status, 'preview')
  const frozen = session.commit({ freeze: true })
  assert.equal(frozen.words.at(-1).status, 'matched')
  assert.deepEqual(marks(session.hear('Please')), marks(frozen))
})

test('确认前半句之后，后半句接着对', () => {
  const state = createTracker(sentence)
  updateTracker(state, 'Please close')
  commitTracker(state)
  const view = updateTracker(state, 'the door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'preview'])
})
