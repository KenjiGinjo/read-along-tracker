import assert from 'node:assert/strict'
import test from 'node:test'
import { trackSentence } from './tracker.js'

const sentence = 'Please close the door.'

function marks(view) {
  return view.words.map((word) => word.status)
}

function follow(text, heard) {
  const session = trackSentence(text)
  session.update(heard)
  return session.update(heard)
}

test('正常跟读：先预览，同一句再说一遍就确认', () => {
  const session = trackSentence(sentence)
  const first = session.update('Please close the door.')
  assert.deepEqual(marks(first), ['matched', 'matched', 'matched', 'preview'])
  assert.equal(first.words[3].unclear, undefined)
  assert.equal(first.words[3].heard, undefined)

  const second = session.update('Please close the door.')
  assert.deepEqual(marks(second), ['matched', 'matched', 'matched', 'matched'])
})

test('漏词：后面的词对上了，才把跳过的词标成漏了', () => {
  const session = trackSentence(sentence)
  const early = session.update('Please the')
  assert.deepEqual(marks(early), ['matched', 'pending', 'preview', 'pending'])

  const view = session.update('Please the door.')
  assert.deepEqual(marks(view), ['matched', 'missed', 'matched', 'preview'])
})

test('读成别的词：后一个词能对上，才判定读错', () => {
  const session = trackSentence(sentence)
  const early = session.update('Please open')
  assert.equal(early.words[1].status, 'preview')
  assert.equal(early.words[1].heard, 'open')
  assert.equal(early.words[1].unclear, true)
  assert.equal(early.words.filter((word) => word.unclear).length, 1)

  const view = session.update('Please open the door.')
  assert.equal(view.words[1].status, 'wrong')
  assert.equal(view.words[1].heard, 'open')
  assert.equal(view.words[0].status, 'matched')
  assert.equal(view.words[2].status, 'matched')
})

test('停顿后重读：重复已经读过的词，不另判错', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const paused = session.update('Please close')
  assert.deepEqual(marks(paused), ['matched', 'matched', 'pending', 'pending'])

  const reread = session.update('Please close please close the door.')
  assert.deepEqual(marks(reread), ['matched', 'matched', 'matched', 'preview'])
  assert.equal(reread.words.some((word) => word.status === 'wrong'), false)
})

test('没听清：对不上后面的词时不判错', () => {
  const view = follow(sentence, 'Please banana')
  assert.equal(view.words[1].unclear, true)
  assert.equal(view.words[0].status, 'matched')
  assert.equal(view.words[1].status, 'preview')
  assert.equal(view.words[1].heard, 'banana')
  assert.equal(view.words.some((word) => word.status === 'wrong'), false)
})

test('读串了还能对上句尾：回头标读错，不整句停住', () => {
  const session = trackSentence(sentence)
  const live = session.update('Please open their door')
  assert.equal(live.words[0].status, 'matched')
  assert.equal(live.words[3].status, 'preview')
  assert.notEqual(live.words[1].status, 'pending')

  const settled = session.update('Please open their door')
  assert.equal(settled.words.some((word) => word.unclear), false)
  assert.equal(settled.words[1].status, 'wrong')
  assert.equal(settled.words[1].heard, 'open')
  assert.equal(settled.words[2].status, 'wrong')
  assert.equal(settled.words[2].heard, 'their')
  assert.equal(settled.words[3].status, 'matched')
})

test('多读的词单独放，不插进目标词里', () => {
  const view = follow(sentence, 'Please close the big door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(view.extras, [{ text: 'big', at: 3 }])
  assert.equal(view.words.some((word) => word.unclear), false)
})

test('后一次传入整段文本，不会叠加上一次', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const view = session.update('Please close the door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'preview'])
})

test('没把前一段拼进来，就只对这一段', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const view = session.update('the door.')
  assert.deepEqual(marks(view), ['missed', 'missed', 'matched', 'preview'])
})

test('这一句停住之后不再改', () => {
  const session = trackSentence(sentence)
  session.update('Please close the door.')
  const frozen = session.finish()
  assert.deepEqual(marks(frozen), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(marks(session.update('Please')), marks(frozen))
})

test('隔开两个词，后面的词仍能对上', () => {
  const settled = trackSentence('I have three red books.').finish('I have books.')
  assert.equal(settled.words[2].status, 'missed')
  assert.equal(settled.words[3].status, 'missed')
  assert.equal(settled.words[4].status, 'matched')
})

test('分成两段时，调用方把整段拼好再传入', () => {
  const session = trackSentence(sentence)
  session.update('Please open')
  session.update('Please open their door')
  const view = session.update('Please open their door')
  assert.equal(view.words[1].status, 'wrong')
  assert.equal(view.words[1].heard, 'open')
  assert.equal(view.words[2].status, 'wrong')
  assert.equal(view.words[2].heard, 'their')
  assert.equal(view.words[3].status, 'matched')
})

test('句尾换词，停住后标成读错', () => {
  const sheep = trackSentence('I see a ship.').finish('I see a sheep.')
  assert.equal(sheep.words[3].status, 'wrong')
  assert.equal(sheep.words[3].heard, 'sheep')
  assert.equal(sheep.words[3].unclear, undefined)

  const coffee = trackSentence('We need more water.').finish('We need more coffee.')
  assert.equal(coffee.words[3].status, 'wrong')
  assert.equal(coffee.words[3].heard, 'coffee')
})

test('对调的词不要当成重复吃掉', () => {
  const view = trackSentence('The dog chased the cat.').finish('The cat chased the dog.')
  assert.equal(view.words[1].status, 'wrong')
  assert.equal(view.words[1].heard, 'cat')
  assert.equal(view.words[2].status, 'matched')
  assert.equal(view.words[4].status, 'wrong')
  assert.equal(view.words[4].heard, 'dog')
})

test('句尾多读放在整句后面，并标在这一个词上', () => {
  const view = follow(sentence, 'Please close the door blah')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(view.extras, [{ text: 'blah', at: 4, unclear: true }])
  assert.equal(view.words.some((word) => word.unclear), false)
})

test('非英文字母不参与对齐', () => {
  const view = trackSentence(sentence).finish('Please 请 close the door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(view.extras, [])
})

test('句子或转写过长时拒绝', () => {
  assert.throws(() => trackSentence(`${'word '.repeat(201)}`), RangeError)
  const session = trackSentence(sentence)
  assert.throws(() => session.update(`${'word '.repeat(2001)}`), RangeError)
  assert.deepEqual(marks(session.update(sentence)), ['matched', 'matched', 'matched', 'preview'])
})

test('没有麦克风时不能听', async () => {
  await assert.rejects(
    () => trackSentence(sentence).listen(),
    /browser microphone/,
  )
})

test('前半句已经跟上，整段补全后后半句接着对', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const view = session.update('Please close the door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'preview'])
})
