import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actionToMessage } from './messages.mjs'

const toMessage = actionToMessage('s14clock/ABC123')

test('show', () => {
  assert.deepEqual(toMessage({ type: 'show', text: 'STANDUP IN 5M', duration: 0 }), {
    topic: 's14clock/ABC123/show',
    payload: '{"text":"STANDUP IN 5M","duration":0}',
  })
})

test('quota rounds, clamps and leaves out unknown halves', () => {
  assert.equal(
    toMessage({ type: 'quota', fiveHour: 66.6666, weekly: undefined, duration: 20 }).payload,
    '{"five_hour":66.67,"duration":20}',
  )
  assert.equal(toMessage({ type: 'quota', fiveHour: 130, weekly: -1 }).payload, '{"five_hour":100,"weekly":0}')
})

test('clear and unknown actions', () => {
  assert.deepEqual(toMessage({ type: 'clear' }), { topic: 's14clock/ABC123/clear', payload: '' })
  assert.throws(() => toMessage({ type: 'dance' }), /unknown action/)
})

test('show passes a transition, and leaves it out when absent', () => {
  assert.equal(toMessage({ type: 'show', text: 'HI', duration: 0, transition: 'flash' }).payload, '{"text":"HI","duration":0,"transition":"flash"}')
  assert.equal(toMessage({ type: 'show', text: 'HI', duration: 0 }).payload, '{"text":"HI","duration":0}')
})

test('quota with the 5-hour window end', () => {
  assert.equal(
    toMessage({ type: 'quota', fiveHour: 40, weekly: 10, fiveHourResetsAt: 1796900400, duration: 300 }).payload,
    '{"five_hour":40,"weekly":10,"five_hour_resets_at":1796900400,"duration":300}',
  )
})
