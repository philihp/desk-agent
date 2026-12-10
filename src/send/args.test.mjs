import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sendAction } from './args.mjs'

const nowMs = 1796890000 * 1000
const limits = { five_hour: { used: 42, resetsAt: 1796900400 }, seven_day: { used: 13 } }
const ctx = { nowMs, limits }

test('quota with values from the flags', () => {
  assert.deepEqual(sendAction(['quota', '--five-hour', '40', '--weekly', '10', '--resets-in', '150', '--duration', '60'], ctx), {
    type: 'quota', fiveHour: 40, weekly: 10, fiveHourResetsAt: 1796890000 + 9000, duration: 60,
  })
  assert.deepEqual(sendAction(['quota', '--weekly', '80', '--resets-at', '1796900400.4'], ctx), {
    type: 'quota', weekly: 80, fiveHourResetsAt: 1796900400,
  })
})

test('quota without values sends the current gauges', () => {
  assert.deepEqual(sendAction(['quota'], ctx), { type: 'quota', fiveHour: 42, weekly: 13, fiveHourResetsAt: 1796900400 })
  assert.deepEqual(sendAction(['quota', '--resets-in', '10'], ctx), { type: 'quota', fiveHour: 42, weekly: 13, fiveHourResetsAt: 1796890600 })
  assert.deepEqual(sendAction(['quota'], { nowMs, limits: {} }), { type: 'quota' })
})

test('show and clear', () => {
  assert.deepEqual(sendAction(['show', 'HELLO', '--duration', '30', '--transition', 'spin'], ctx), {
    type: 'show', text: 'HELLO', duration: 30, transition: 'spin',
  })
  assert.deepEqual(sendAction(['show', 'HI'], ctx), { type: 'show', text: 'HI' })
  assert.deepEqual(sendAction(['clear'], ctx), { type: 'clear' })
})

test('bad input', () => {
  assert.throws(() => sendAction(['show'], ctx), /needs a message/)
  assert.throws(() => sendAction(['show', 'X', '--transition', 'wobble'], ctx), /--transition/)
  assert.throws(() => sendAction(['quota', '--weekly', 'lots'], ctx), /must be a number/)
  assert.throws(() => sendAction(['dance'], ctx), /unknown command/)
  assert.throws(() => sendAction([], ctx), /unknown command/)
})
