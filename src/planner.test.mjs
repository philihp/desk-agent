import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, initialState, onOverride, onReconnect, GRACE_MS } from './planner.mjs'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const MIN = 60000
const at = (ms) => new Date(ms).toISOString()
const standup = (startMs) => ({ id: 'standup', title: 'Standup', start: at(startMs), end: at(startMs + 15 * MIN), allDay: false, status: 'accepted' })

const inputs = (over = {}) => ({
  nowMs: NOW,
  events: [],
  limits: { five_hour: { used: 50 }, seven_day: { used: 25 } },
  calendar: { enabled: true, warnMinutes: 30 },
  quota: { enabled: true, showSeconds: 20, everyMinutes: 10 },
  ...over,
})

// Run decide over a list of inputs, feeding the state through.
const run = (steps, state = initialState) =>
  steps.reduce(
    ({ state: s, log }, input) => {
      const { state: next, actions } = decide(s, input)
      return { state: next, log: [...log, actions] }
    },
    { state, log: [] },
  )

test('quota bar shows on start, then only on change or after everyMinutes', () => {
  const { log } = run([
    inputs(),
    inputs({ nowMs: NOW + MIN }),
    inputs({ nowMs: NOW + 2 * MIN, limits: { five_hour: { used: 60 }, seven_day: { used: 25 } } }),
    inputs({ nowMs: NOW + 12 * MIN, limits: { five_hour: { used: 60 }, seven_day: { used: 25 } } }),
  ])
  assert.deepEqual(log[0], [{ type: 'quota', fiveHour: 50, weekly: 75, duration: 20 }])
  assert.deepEqual(log[1], [])
  assert.deepEqual(log[2], [{ type: 'quota', fiveHour: 40, weekly: 75, duration: 20 }])
  assert.deepEqual(log[3], [{ type: 'quota', fiveHour: 40, weekly: 75, duration: 20 }])
})

test('no quota bar when nothing is known', () => {
  assert.deepEqual(decide(initialState, inputs({ limits: {} })).actions, [])
})

test('countdown starts inside 30 minutes, updates each minute, clears at the start', () => {
  const start = NOW + 12 * MIN
  const events = [standup(start)]
  const { log } = run([
    inputs({ events, nowMs: NOW }),
    inputs({ events, nowMs: NOW + 20000 }),
    inputs({ events, nowMs: NOW + MIN }),
    inputs({ events, nowMs: start }),
  ])
  assert.deepEqual(log[0], [{ type: 'show', text: 'STANDUP IN 12M', duration: 0 }])
  assert.deepEqual(log[1], [])
  assert.deepEqual(log[2], [{ type: 'show', text: 'STANDUP IN 11M', duration: 0 }])
  assert.equal(log[3][0].type, 'clear')
  assert.equal(log[3][1].type, 'quota')
})

test('countdown wins over the quota bar', () => {
  const { log } = run([inputs({ events: [standup(NOW + 5 * MIN)] })])
  assert.deepEqual(log[0], [{ type: 'show', text: 'STANDUP IN 5M', duration: 0 }])
})

test('an event 31 minutes away gives no countdown', () => {
  const { log } = run([inputs({ events: [standup(NOW + 31 * MIN)], quota: { enabled: false } })])
  assert.deepEqual(log[0], [])
})

test('clearing the clock during a countdown dismisses that event', () => {
  const events = [standup(NOW + 10 * MIN)]
  const first = decide(initialState, inputs({ events }))
  const dismissed = onOverride(first.state, false, NOW + GRACE_MS)
  const next = decide(dismissed, inputs({ events, nowMs: NOW + MIN, quota: { enabled: false } }))
  assert.deepEqual(next.actions, [])
  assert.equal(dismissed.dismissed.length, 1)
})

test('an OFF right after the countdown starts does not dismiss it', () => {
  const first = decide(initialState, inputs({ events: [standup(NOW + 10 * MIN)] }))
  assert.equal(onOverride(first.state, false, NOW + 1000), first.state)
  assert.equal(onOverride(first.state, true, NOW + GRACE_MS), first.state)
})

test('OFF at the end of a quota bar changes nothing', () => {
  const first = decide(initialState, inputs())
  assert.equal(onOverride(first.state, false, NOW + MIN), first.state)
})

test('after a reconnect the countdown and the bar are sent again', () => {
  const events = [standup(NOW + 10 * MIN)]
  const first = decide(initialState, inputs({ events }))
  assert.deepEqual(decide(first.state, inputs({ events })).actions, [])
  assert.deepEqual(decide(onReconnect(first.state), inputs({ events })).actions, [{ type: 'show', text: 'STANDUP IN 10M', duration: 0 }])
})

test('calendar off: only the quota bar', () => {
  const { log } = run([inputs({ events: [standup(NOW + 5 * MIN)], calendar: { enabled: false, warnMinutes: 30 } })])
  assert.equal(log[0][0].type, 'quota')
})
