import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clockName, talkText, parseTalkers, MAX_TEXT } from './talkers.mjs'

test('clockName: upper case ASCII without clock tokens', () => {
  assert.equal(clockName('Asher Elias'), 'ASHER ELIAS')
  assert.equal(clockName('  Zoë  ~R 100%  '), 'ZOE R 100')
  assert.equal(clockName('Ярослав'), '')
})

test('talkText: newest first, joined, at most MAX_TEXT characters', () => {
  assert.equal(talkText([]), '')
  assert.equal(talkText(['The Mittani']), 'THE MITTANI')
  assert.equal(talkText(['Asher Elias', 'The Mittani']), 'ASHER ELIAS + THE MITTAN')
  assert.equal(talkText(['Ярослав', 'Bob']), 'BOB')
  assert.ok(talkText(['A very long pilot name that does not fit']).length <= MAX_TEXT)
  assert.equal(talkText(['Twenty Three Characters', 'X']), 'TWENTY THREE CHARACTERS')
})

test('parseTalkers: a valid datagram gives the names', () => {
  assert.deepEqual(parseTalkers(Buffer.from('{"v":1,"talkers":["A","B"]}')), ['A', 'B'])
  assert.deepEqual(parseTalkers('{"v":1,"talkers":[]}'), [])
})

test('parseTalkers: other data gives undefined', () => {
  assert.equal(parseTalkers('not json'), undefined)
  assert.equal(parseTalkers('{"v":2,"talkers":["A"]}'), undefined)
  assert.equal(parseTalkers('{"v":1,"talkers":[1]}'), undefined)
  assert.equal(parseTalkers('{"v":1}'), undefined)
  assert.equal(parseTalkers('null'), undefined)
})
