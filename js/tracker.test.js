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

test('a matching read is previewed, then confirmed when the same sentence is seen again', () => {
  const session = trackSentence(sentence)
  const first = session.update('Please close the door.')
  assert.deepEqual(marks(first), ['matched', 'matched', 'matched', 'preview'])
  assert.equal(first.words[3].unclear, undefined)
  assert.equal(first.words[3].heard, undefined)

  const second = session.update('Please close the door.')
  assert.deepEqual(marks(second), ['matched', 'matched', 'matched', 'matched'])
})

test('a skipped word is missed only after a later word matches', () => {
  const session = trackSentence(sentence)
  const early = session.update('Please the')
  assert.deepEqual(marks(early), ['matched', 'pending', 'preview', 'pending'])

  const view = session.update('Please the door.')
  assert.deepEqual(marks(view), ['matched', 'missed', 'matched', 'preview'])
})

test('a substituted word is wrong only after the next word matches', () => {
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

test('repeating a word after a pause is not a new error', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const paused = session.update('Please close')
  assert.deepEqual(marks(paused), ['matched', 'matched', 'pending', 'pending'])

  const reread = session.update('Please close please close the door.')
  assert.deepEqual(marks(reread), ['matched', 'matched', 'matched', 'preview'])
  assert.equal(reread.words.some((word) => word.status === 'wrong'), false)
})

test('an unclear stretch is not marked wrong when later words do not match', () => {
  const view = follow(sentence, 'Please banana')
  assert.equal(view.words[1].unclear, true)
  assert.equal(view.words[0].status, 'matched')
  assert.equal(view.words[1].status, 'preview')
  assert.equal(view.words[1].heard, 'banana')
  assert.equal(view.words.some((word) => word.status === 'wrong'), false)
})

test('getting back on track marks the earlier mismatch wrong', () => {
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

test('extra words stay outside the target list', () => {
  const view = follow(sentence, 'Please close the big door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(view.extras, [{ text: 'big', at: 3 }])
  assert.equal(view.words.some((word) => word.unclear), false)
})

test('each update replaces the previous transcript', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const view = session.update('Please close the door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'preview'])
})

test('a transcript that omits the earlier part is aligned on its own', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const view = session.update('the door.')
  assert.deepEqual(marks(view), ['missed', 'missed', 'matched', 'preview'])
})

test('a finished sentence does not change', () => {
  const session = trackSentence(sentence)
  session.update('Please close the door.')
  const frozen = session.finish()
  assert.deepEqual(marks(frozen), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(marks(session.update('Please')), marks(frozen))
})

test('a later word can still match across a gap of two words', () => {
  const settled = trackSentence('I have three red books.').finish('I have books.')
  assert.equal(settled.words[2].status, 'missed')
  assert.equal(settled.words[3].status, 'missed')
  assert.equal(settled.words[4].status, 'matched')
})

test('split audio is aligned when the caller passes the full transcript', () => {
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

test('changing the last word is marked wrong after finish', () => {
  const sheep = trackSentence('I see a ship.').finish('I see a sheep.')
  assert.equal(sheep.words[3].status, 'wrong')
  assert.equal(sheep.words[3].heard, 'sheep')
  assert.equal(sheep.words[3].unclear, undefined)

  const coffee = trackSentence('We need more water.').finish('We need more coffee.')
  assert.equal(coffee.words[3].status, 'wrong')
  assert.equal(coffee.words[3].heard, 'coffee')
})

test('swapped words are not consumed as a repeat', () => {
  const view = trackSentence('The dog chased the cat.').finish('The cat chased the dog.')
  assert.equal(view.words[1].status, 'wrong')
  assert.equal(view.words[1].heard, 'cat')
  assert.equal(view.words[2].status, 'matched')
  assert.equal(view.words[4].status, 'wrong')
  assert.equal(view.words[4].heard, 'dog')
})

test('an extra word after the sentence is marked on that word', () => {
  const view = follow(sentence, 'Please close the door blah')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(view.extras, [{ text: 'blah', at: 4, unclear: true }])
  assert.equal(view.words.some((word) => word.unclear), false)
})

test('letters outside English are ignored', () => {
  const view = trackSentence(sentence).finish('Please 请 close the door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(view.extras, [])
})

test('a sentence or transcript that is too long is rejected', () => {
  assert.throws(() => trackSentence(`${'word '.repeat(201)}`), RangeError)
  const session = trackSentence(sentence)
  assert.throws(() => session.update(`${'word '.repeat(2001)}`), RangeError)
  assert.deepEqual(marks(session.update(sentence)), ['matched', 'matched', 'matched', 'preview'])
})

test('listen rejects a missing microphone', async () => {
  await assert.rejects(
    () => trackSentence(sentence).listen(),
    /browser microphone/,
  )
})

test('a spoken amount matches the written quantity', () => {
  const view = follow(
    'Run 200 meters, drink 10 milliliters, and pay 50 dollars.',
    'Run two hundred meters, drink ten milliliters, and pay fifty dollars.',
  )
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'matched', 'matched', 'matched', 'matched', 'matched', 'matched', 'matched'])
  assert.deepEqual(view.extras, [])

  const minutes = follow('Wait 10 minutes.', 'Wait ten minutes.')
  assert.deepEqual(marks(minutes), ['matched', 'matched', 'matched'])

  const yen = follow('I managed under ¥200 last month.', 'I managed under two hundred yen last month.')
  assert.deepEqual(marks(yen), ['matched', 'matched', 'matched', 'matched', 'matched', 'matched'])
  const bare = follow('I managed under ¥200 last month.', 'I managed under two hundred last month.')
  assert.deepEqual(marks(bare), ['matched', 'matched', 'matched', 'matched', 'matched', 'matched'])

  const dollars = follow('It costs $200 today.', 'It costs two hundred dollars today.')
  assert.deepEqual(marks(dollars), ['matched', 'matched', 'matched', 'matched'])
  const spaced = follow('Drink 10 ml now.', 'Drink ten milliliters now.')
  assert.deepEqual(marks(spaced), ['matched', 'matched', 'matched', 'matched'])
})

test('a quantity read with the wrong unit stays unmatched', () => {
  const view = follow('Run 200 meters today.', 'Run two hundred dollars today.')
  assert.equal(view.words[0].status, 'matched')
  assert.notEqual(view.words[1].status, 'matched')
  assert.equal(view.words[1].text, '200')
  assert.notEqual(view.words[2].status, 'matched')
  assert.equal(view.words[2].text, 'meters')
  assert.equal(view.words.at(-1).status, 'matched')
})

test('the second half continues after the first half has matched', () => {
  const session = trackSentence(sentence)
  session.update('Please close')
  const view = session.update('Please close the door.')
  assert.deepEqual(marks(view), ['matched', 'matched', 'matched', 'preview'])
})
