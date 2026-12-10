import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, initialState, onMessage, onOverride, onReconnect, GRACE_MS, QUOTA_REFRESH_MS } from './planner.mjs'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const MIN = 60000
const at = (ms) => new Date(ms).toISOString()
const standup = (startMs) => ({ id: 'standup', title: 'Standup', start: at(startMs), end: at(startMs + 15 * MIN), allDay: false, status: 'accepted' })

const inputs = (over = {}) => ({
  nowMs: NOW,
  events: [],
  limits: { five_hour: { used: 50 }, seven_day: { used: 25 } },
  calendar: { enabled: true, warnMinutes: 30 },
  quota: { enabled: true, activeMinutes: 5 },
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

const used = (fiveHour, weekly = 25) => ({ five_hour: { used: fiveHour }, seven_day: { used: weekly } })

test('the first quota value is not a change: no bar', () => {
  const { log } = run([inputs(), inputs({ nowMs: NOW + MIN })])
  assert.deepEqual(log, [[], []])
})

test('a quota change shows the bar for activeMinutes; each change starts the time again', () => {
  const { log } = run([
    inputs(),
    inputs({ nowMs: NOW + MIN, limits: used(60) }),
    inputs({ nowMs: NOW + 2 * MIN, limits: used(60) }),
    inputs({ nowMs: NOW + 4 * MIN, limits: used(70) }),
    inputs({ nowMs: NOW + 10 * MIN, limits: used(70) }),
  ])
  assert.deepEqual(log[0], [])
  assert.deepEqual(log[1], [{ type: 'quota', fiveHour: 60, weekly: 25, duration: 300 }])
  assert.deepEqual(log[2], [])
  assert.deepEqual(log[3], [{ type: 'quota', fiveHour: 70, weekly: 25, duration: 300 }])
  assert.deepEqual(log[4], [])
})

test('a change that moves neither the bar nor the number is not a change', () => {
  // used 50.2 % -> 50.3 %: bar step 70 both times, number 50 both times
  const { log } = run([inputs({ limits: used(50.2) }), inputs({ nowMs: NOW + MIN, limits: used(50.3) })])
  assert.deepEqual(log[1], [])
})

test('a change of the shown number alone is a change', () => {
  // used 49.9 % -> 50 %: same bar step (70), but the number goes 49 -> 50
  const { log } = run([inputs({ limits: used(49.9) }), inputs({ nowMs: NOW + MIN, limits: used(50) })])
  assert.equal(log[1][0].type, 'quota')
})

test('a change of the weekly quota also shows the bar', () => {
  const { log } = run([inputs(), inputs({ nowMs: NOW + MIN, limits: used(50, 26) })])
  assert.deepEqual(log[1], [{ type: 'quota', fiveHour: 50, weekly: 26, duration: 300 }])
})

test('the bar does not replace a message; it shows after the message, for the time that remains', () => {
  const first = decide(initialState, inputs())
  const withMessage = onMessage(first.state, 'HELLO')
  const held = decide(withMessage, inputs({ nowMs: NOW + MIN, limits: used(60) }))
  assert.deepEqual(held.actions, [])
  const after = decide(onMessage(held.state, ''), inputs({ nowMs: NOW + 3 * MIN, limits: used(60) }))
  assert.deepEqual(after.actions, [{ type: 'quota', fiveHour: 60, weekly: 25, duration: 180 }])
})

test('a message that ends after the active time gives no bar', () => {
  const first = decide(initialState, inputs())
  const held = decide(onMessage(first.state, 'HELLO'), inputs({ nowMs: NOW + MIN, limits: used(60) }))
  const after = decide(onMessage(held.state, ''), inputs({ nowMs: NOW + 7 * MIN, limits: used(60) }))
  assert.deepEqual(after.actions, [])
})

test('a message during the bar replaces it; the bar comes back when the message ends', () => {
  const { state } = run([inputs(), inputs({ nowMs: NOW + MIN, limits: used(60) })])
  const during = decide(onMessage(state, 'HELLO'), inputs({ nowMs: NOW + 2 * MIN, limits: used(60) }))
  assert.deepEqual(during.actions, [])
  const after = decide(onMessage(during.state, ''), inputs({ nowMs: NOW + 2 * MIN + 30000, limits: used(60) }))
  assert.deepEqual(after.actions, [{ type: 'quota', fiveHour: 60, weekly: 25, duration: 210 }])
})

test('a bar that you clear on the clock stays off until the next change', () => {
  const { state } = run([inputs(), inputs({ nowMs: NOW + MIN, limits: used(60) })])
  const cleared = onOverride(state, false, NOW + MIN + 10000)
  assert.deepEqual(decide(cleared, inputs({ nowMs: NOW + 2 * MIN, limits: used(60) })).actions, [])
})

test('a quota change during a countdown shows the bar after the countdown', () => {
  const start = NOW + 2 * MIN
  const events = [standup(start)]
  const { log } = run([
    inputs({ events }),
    inputs({ events, nowMs: NOW + MIN, limits: used(60) }),
    inputs({ events, nowMs: start, limits: used(60) }),
  ])
  assert.deepEqual(log[2], [{ type: 'clear' }, { type: 'quota', fiveHour: 60, weekly: 25, duration: 240 }])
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
  assert.deepEqual(log[3], [{ type: 'clear' }])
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
  const { state } = run([inputs(), inputs({ nowMs: NOW + MIN, limits: used(60) })])
  assert.equal(onOverride(state, false, NOW + 6 * MIN), state)
})

test('after a reconnect the bar is sent again for the time that remains', () => {
  const { state } = run([inputs(), inputs({ nowMs: NOW + MIN, limits: used(60) })])
  const again = decide(onReconnect(state), inputs({ nowMs: NOW + 2 * MIN, limits: used(60) }))
  assert.deepEqual(again.actions, [{ type: 'quota', fiveHour: 60, weekly: 25, duration: 240 }])
})

test('after a reconnect the countdown is sent again', () => {
  const events = [standup(NOW + 10 * MIN)]
  const first = decide(initialState, inputs({ events }))
  assert.deepEqual(decide(first.state, inputs({ events })).actions, [])
  assert.deepEqual(decide(onReconnect(first.state), inputs({ events })).actions, [{ type: 'show', text: 'STANDUP IN 10M', duration: 0 }])
})

test('calendar off: only the quota bar', () => {
  const off = { events: [standup(NOW + 5 * MIN)], calendar: { enabled: false, warnMinutes: 30 } }
  const { log } = run([inputs(off), inputs({ ...off, nowMs: NOW + MIN, limits: used(60) })])
  assert.deepEqual(log[0], [])
  assert.equal(log[1][0].type, 'quota')
})

test('each countdown text comes with the configured transition', () => {
  const events = [standup(NOW + 12 * MIN)]
  const calendar = { enabled: true, warnMinutes: 30, transition: 'flash' }
  const { log } = run([
    inputs({ events, calendar }),
    inputs({ events, calendar, nowMs: NOW + MIN }),
  ])
  assert.deepEqual(log[0], [{ type: 'show', text: 'STANDUP IN 12M', duration: 0, transition: 'flash' }])
  assert.deepEqual(log[1], [{ type: 'show', text: 'STANDUP IN 11M', duration: 0, transition: 'flash' }])
})

test('a quota error shows once, again after 30 minutes, and the countdown wins over it', () => {
  const quota = { enabled: false }
  const first = decide(initialState, inputs({ quota, quotaError: 'Q4' }))
  assert.deepEqual(first.actions, [{ type: 'show', text: 'QUOTA ERR Q4', duration: 60 }])
  assert.deepEqual(decide(first.state, inputs({ quota, quotaError: 'Q4', nowMs: NOW + 10 * MIN })).actions, [])
  assert.deepEqual(decide(first.state, inputs({ quota, quotaError: 'Q4', nowMs: NOW + 30 * MIN })).actions, [{ type: 'show', text: 'QUOTA ERR Q4', duration: 60 }])
  // a new code shows at once
  assert.deepEqual(decide(first.state, inputs({ quota, quotaError: 'Q2', nowMs: NOW + MIN })).actions, [{ type: 'show', text: 'QUOTA ERR Q2', duration: 60 }])
  // the countdown has priority
  const countdown = decide(initialState, inputs({ quota, quotaError: 'Q4', events: [standup(NOW + 5 * MIN)] }))
  assert.equal(countdown.actions[0].text, 'STANDUP IN 5M')
})

test('when the error goes away, it can show again later', () => {
  const quota = { enabled: false }
  const first = decide(initialState, inputs({ quota, quotaError: 'Q4' }))
  const cleared = decide(first.state, inputs({ quota, nowMs: NOW + MIN }))
  assert.equal(cleared.state.errorCode, undefined)
  assert.equal(decide(cleared.state, inputs({ quota, quotaError: 'Q4', nowMs: NOW + 2 * MIN })).actions.length, 1)
})

test('a quota error waits while the gauges show, then shows', () => {
  const start = decide(initialState, inputs())
  const bar = decide(start.state, inputs({ nowMs: NOW + MIN, limits: used(60) }))
  assert.equal(bar.actions[0].type, 'quota')
  const during = decide(bar.state, inputs({ nowMs: NOW + 2 * MIN, limits: used(60), quotaError: 'Q5' }))
  assert.deepEqual(during.actions, [])
  const after = decide(during.state, inputs({ nowMs: NOW + 7 * MIN, limits: used(60), quotaError: 'Q5' }))
  assert.deepEqual(after.actions, [{ type: 'show', text: 'QUOTA ERR Q5', duration: 60 }])
})

test('while the Claude app is in use, the gauges show, also for the first value after a start', () => {
  const first = decide(initialState, inputs({ claudeActive: true }))
  assert.deepEqual(first.actions, [{ type: 'quota', fiveHour: 50, weekly: 25, duration: 300 }])
})

test('use of the app moves the end later; the bar is sent again once a minute with the new duration', () => {
  const steps = [0, 20, 40, 60, 80].map((sec) => inputs({ claudeActive: true, nowMs: NOW + sec * 1000 }))
  const { log } = run(steps)
  assert.deepEqual(log[0], [{ type: 'quota', fiveHour: 50, weekly: 25, duration: 300 }])
  assert.deepEqual(log[1], [])
  assert.deepEqual(log[2], [])
  assert.equal(QUOTA_REFRESH_MS, 60000)
  assert.deepEqual(log[3], [{ type: 'quota', fiveHour: 50, weekly: 25, duration: 300 }])
  assert.deepEqual(log[4], [])
})

test('after you stop, the gauges end activeMinutes after the last use', () => {
  const { log, state } = run([
    inputs({ claudeActive: true }),
    inputs({ claudeActive: false, nowMs: NOW + 2 * MIN }),
  ])
  assert.deepEqual(log[1], [])
  assert.equal(state.quotaSentUntil, NOW + 5 * MIN)
  const later = decide(state, inputs({ claudeActive: false, nowMs: NOW + 6 * MIN }))
  assert.deepEqual(later.actions, [])
  assert.equal(later.state.quotaSentUntil, undefined)
})

test('a bar that you clear stays off while you use the app, until the quota changes', () => {
  const { state } = run([inputs({ claudeActive: true })])
  const cleared = onOverride(state, false, NOW + 30000)
  assert.equal(cleared.quotaCleared, true)
  const { log } = run([
    inputs({ claudeActive: true, nowMs: NOW + 2 * MIN }),
    inputs({ claudeActive: true, nowMs: NOW + 4 * MIN }),
    inputs({ claudeActive: true, nowMs: NOW + 5 * MIN, limits: used(60) }),
  ], cleared)
  assert.deepEqual(log[0], [])
  assert.deepEqual(log[1], [])
  assert.deepEqual(log[2], [{ type: 'quota', fiveHour: 60, weekly: 25, duration: 300 }])
})

test('the natural end of the bar is not a clear', () => {
  const { state } = run([inputs({ claudeActive: true })])
  assert.equal(onOverride(state, false, NOW + 5 * MIN).quotaCleared, false)
})
