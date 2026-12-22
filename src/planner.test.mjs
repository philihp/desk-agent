import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, initialState, onMessage, onOverride, onReconnect, onTalkers, snoozeUntil, GRACE_MS, QUOTA_REFRESH_MS } from './planner.mjs'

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

const err = (text) => ({ type: 'show', text, duration: 0 })

test('a quota error stays on the clock while it continues', () => {
  const quota = { enabled: false }
  const { log } = run([
    inputs({ quota, quotaError: 'Q2' }),
    inputs({ quota, quotaError: 'Q2', nowMs: NOW + 10 * MIN }),
    inputs({ quota, quotaError: 'Q2', nowMs: NOW + 90 * MIN }),
  ])
  assert.deepEqual(log, [[err('Q2')], [], []])
})

test('a new error code replaces the old one at once', () => {
  const quota = { enabled: false }
  const { log } = run([inputs({ quota, quotaError: 'Q2' }), inputs({ quota, quotaError: 'Q3', nowMs: NOW + MIN })])
  assert.deepEqual(log[1], [err('Q3')])
})

test('when the error stops, the clock is cleared, and a new error shows again', () => {
  const quota = { enabled: false }
  const { log, state } = run([inputs({ quota, quotaError: 'Q4' }), inputs({ quota, nowMs: NOW + MIN })])
  assert.deepEqual(log[1], [{ type: 'clear' }])
  assert.equal(state.errorText, undefined)
  assert.equal(state.mode, undefined)
  assert.deepEqual(decide(state, inputs({ quota, quotaError: 'Q4', nowMs: NOW + 2 * MIN })).actions, [err('Q4')])
})

test('the countdown has priority; after it, the error comes back', () => {
  const events = [standup(NOW + 5 * MIN)]
  const { log } = run([
    inputs({ quotaError: 'Q2' }),
    inputs({ quotaError: 'Q2', events, nowMs: NOW + MIN }),
    inputs({ quotaError: 'Q2', events, nowMs: NOW + 5 * MIN }),
  ])
  assert.deepEqual(log[0], [err('Q2')])
  assert.equal(log[1][0].text, 'STANDUP IN 4M')
  assert.deepEqual(log[2], [{ type: 'clear' }, err('Q2')])
})

test('a quota error replaces the gauges, and the gauges do not come while it continues', () => {
  const start = decide(initialState, inputs())
  const bar = decide(start.state, inputs({ nowMs: NOW + MIN, limits: used(60) }))
  assert.equal(bar.actions[0].type, 'quota')
  const { log } = run([
    inputs({ nowMs: NOW + 2 * MIN, limits: used(60), quotaError: 'Q5' }),
    inputs({ nowMs: NOW + 3 * MIN, limits: used(70), quotaError: 'Q5', claudeActive: true }),
  ], bar.state)
  assert.deepEqual(log, [[err('Q5')], []])
})

test('when the error stops while the app is in use, the gauges come back', () => {
  const { log } = run([
    inputs({ claudeActive: true, quotaError: 'Q2' }),
    inputs({ claudeActive: true, nowMs: NOW + MIN }),
  ])
  assert.deepEqual(log[0], [err('Q2')])
  assert.deepEqual(log[1], [{ type: 'clear' }, { type: 'quota', fiveHour: 50, weekly: 25, duration: 300 }])
})

test('if you clear the error, it comes back', () => {
  const first = decide(initialState, inputs({ quotaError: 'Q2' }))
  const echoed = onMessage(first.state, 'Q2', NOW + 1000)
  assert.deepEqual(decide(echoed, inputs({ quotaError: 'Q2', nowMs: NOW + MIN })).actions, [])
  const cleared = onMessage(echoed, '', NOW + 2 * MIN)
  assert.deepEqual(decide(cleared, inputs({ quotaError: 'Q2', nowMs: NOW + 2 * MIN + 5000 })).actions, [err('Q2')])
})

test('an old empty report just after the error is sent does not count', () => {
  const first = decide(initialState, inputs({ quotaError: 'Q2' }))
  const stale = onMessage(first.state, '', NOW + 1000)
  assert.deepEqual(decide(stale, inputs({ quotaError: 'Q2', nowMs: NOW + 5000 })).actions, [])
})

test('a message from another program is not replaced; the error comes back after it', () => {
  const first = decide(initialState, inputs({ quotaError: 'Q2' }))
  const other = onMessage(first.state, 'HELLO', NOW + MIN)
  assert.deepEqual(decide(other, inputs({ quotaError: 'Q2', nowMs: NOW + 2 * MIN })).actions, [])
  const ended = onMessage(other, '', NOW + 3 * MIN)
  assert.deepEqual(decide(ended, inputs({ quotaError: 'Q2', nowMs: NOW + 3 * MIN })).actions, [err('Q2')])
})

test('after a reconnect, the error is sent again', () => {
  const first = decide(initialState, inputs({ quotaError: 'Q2' }))
  assert.deepEqual(decide(onReconnect(first.state), inputs({ quotaError: 'Q2', nowMs: NOW + MIN })).actions, [err('Q2')])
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

// The countdown alternates: each minute the new text shows for showSeconds,
// then the clock shows the time, the bar or the error for the rest of the minute.
const alternate = { enabled: true, warnMinutes: 30, transition: 'flash', showSeconds: 30 }

test('each countdown text is sent with duration showSeconds; the same text is not sent again', () => {
  const events = [standup(NOW + 12 * MIN)]
  const { log } = run([
    inputs({ events, calendar: alternate, quota: { enabled: false } }),
    inputs({ events, calendar: alternate, quota: { enabled: false }, nowMs: NOW + 20000 }),
    inputs({ events, calendar: alternate, quota: { enabled: false }, nowMs: NOW + 40000 }),
    inputs({ events, calendar: alternate, quota: { enabled: false }, nowMs: NOW + MIN }),
  ])
  assert.deepEqual(log[0], [{ type: 'show', text: 'STANDUP IN 12M', duration: 30, transition: 'flash' }])
  assert.deepEqual(log[1], [])
  assert.deepEqual(log[2], [])
  assert.deepEqual(log[3], [{ type: 'show', text: 'STANDUP IN 11M', duration: 30, transition: 'flash' }])
})

test('after showSeconds the quota error comes back until the next countdown text', () => {
  const events = [standup(NOW + 12 * MIN)]
  const step = (nowMs) => inputs({ events, calendar: alternate, quotaError: 'Q2', nowMs })
  const { log } = run([step(NOW), step(NOW + 20000), step(NOW + 30000), step(NOW + 40000), step(NOW + MIN)])
  assert.equal(log[0][0].text, 'STANDUP IN 12M')
  assert.deepEqual(log[1], [])
  assert.deepEqual(log[2], [err('Q2')])
  assert.deepEqual(log[3], [])
  assert.equal(log[4][0].text, 'STANDUP IN 11M')
})

test('after showSeconds the bar comes back for the time that remains', () => {
  const events = [standup(NOW + 12 * MIN)]
  const step = (nowMs, claudeActive = true) => inputs({ events, calendar: alternate, claudeActive, nowMs })
  const { log } = run([step(NOW), step(NOW + 30000), step(NOW + 45000), step(NOW + MIN)])
  assert.equal(log[0][0].text, 'STANDUP IN 12M')
  assert.deepEqual(log[1], [{ type: 'quota', fiveHour: 50, weekly: 25, duration: 300 }])
  assert.deepEqual(log[2], [])
  assert.equal(log[3][0].text, 'STANDUP IN 11M')
})

test('the natural end of the countdown text does not dismiss the event', () => {
  const events = [standup(NOW + 12 * MIN)]
  const first = decide(initialState, inputs({ events, calendar: alternate }))
  assert.equal(onOverride(first.state, false, NOW + 30000), first.state)
  assert.equal(onOverride(first.state, false, NOW + 26000), first.state)
  const dismissed = onOverride(first.state, false, NOW + 10000)
  assert.equal(dismissed.dismissed.length, 1)
})

test('the clock reports our own countdown text: that is not a message from another program', () => {
  const events = [standup(NOW + 12 * MIN)]
  const first = decide(initialState, inputs({ events, calendar: alternate }))
  assert.equal(onMessage(first.state, 'STANDUP IN 12M', NOW + 1000).messageOn, false)
  assert.equal(onMessage(first.state, 'HELLO', NOW + 1000).messageOn, true)
})

test('at the start time, no clear when the countdown text is already off the clock', () => {
  const start = NOW + MIN
  const events = [standup(start)]
  const step = (nowMs) => inputs({ events, calendar: alternate, quota: { enabled: false }, nowMs })
  const { log, state } = run([step(NOW), step(NOW + 40000), step(start)])
  assert.deepEqual(log[2], [])
  assert.equal(state.eventKey, undefined)
})

test('at the start time, a clear while the countdown text is still on the clock', () => {
  const start = NOW + 20000
  const events = [standup(start)]
  const step = (nowMs) => inputs({ events, calendar: alternate, quota: { enabled: false }, nowMs })
  const { log } = run([step(NOW), step(start)])
  assert.deepEqual(log[1], [{ type: 'clear' }])
})

test('a dismiss snoozes the event for half of the time that remains', () => {
  assert.equal(snoozeUntil(NOW + 26 * MIN, NOW), NOW + 13 * MIN)
  assert.equal(snoozeUntil(NOW, NOW + MIN), NOW + MIN)
})

test('dismissed at 26 minutes before, the countdown comes back at 13 minutes before', () => {
  const start = NOW + 30 * MIN
  const events = [standup(start)]
  const off = { quota: { enabled: false } }
  const first = decide(initialState, inputs({ ...off, events }))
  assert.equal(first.actions[0].text, 'STANDUP IN 30M')
  const at26 = decide(first.state, inputs({ ...off, events, nowMs: start - 26 * MIN }))
  assert.equal(at26.actions[0].text, 'STANDUP IN 26M')
  const dismissed = onOverride(at26.state, false, start - 26 * MIN + GRACE_MS)
  assert.deepEqual(decide(dismissed, inputs({ ...off, events, nowMs: start - 14 * MIN })).actions, [])
  // The button press is GRACE_MS after the text came, so 26 m - 5 s: back 2.5 s after 13 m.
  const back = decide(dismissed, inputs({ ...off, events, nowMs: start - 13 * MIN + GRACE_MS / 2 }))
  assert.equal(back.actions[0].text, 'STANDUP IN 13M')
  // A second dismiss halves the time again: back at 6.5 minutes before.
  const snoozedAt = start - 13 * MIN + GRACE_MS / 2 + GRACE_MS
  const again = onOverride(back.state, false, snoozedAt)
  assert.equal(again.dismissed.at(-1).untilMs, snoozedAt + (start - snoozedAt) / 2)
})

// ---- Mumble talkers ----

const SEC = 1000
const mumble = { enabled: true, lingerSeconds: 1, staleSeconds: 6, showSeconds: 30 }
const talk = (over = {}) => inputs({ mumble, ...over })
const nameShown = (text) => ({ type: 'show', text, duration: 30, transition: 'none' })

test('talkers: the name shows immediately, without a transition', () => {
  const heard = onTalkers(initialState, ['Asher Elias'], NOW)
  const { state, actions } = decide(heard, talk())
  assert.deepEqual(actions, [nameShown('ASHER ELIAS')])
  assert.equal(state.talkText, 'ASHER ELIAS')
})

test('talkers: the same names are not sent again; a new talker comes first', () => {
  const first = decide(onTalkers(initialState, ['Asher Elias'], NOW), talk())
  const same = decide(onTalkers(first.state, ['Asher Elias'], NOW + 2 * SEC), talk({ nowMs: NOW + 2 * SEC }))
  assert.deepEqual(same.actions, [])
  const two = decide(onTalkers(same.state, ['Bob', 'Asher Elias'], NOW + 3 * SEC), talk({ nowMs: NOW + 3 * SEC }))
  assert.deepEqual(two.actions, [nameShown('BOB + ASHER ELIAS')])
})

test('talkers: the name stays for lingerSeconds, then the clock is cleared', () => {
  const on = decide(onTalkers(initialState, ['Bob'], NOW), talk())
  const quiet = onTalkers(on.state, [], NOW + 5 * SEC)
  const soon = decide(quiet, talk({ nowMs: NOW + 5 * SEC + 500 }))
  assert.deepEqual(soon.actions, [])
  const later = decide(soon.state, talk({ nowMs: NOW + 6 * SEC + 20 }))
  assert.deepEqual(later.actions, [{ type: 'clear' }])
  assert.equal(later.state.talkText, undefined)
  assert.deepEqual(decide(later.state, talk({ nowMs: NOW + 7 * SEC })).actions, [])
})

test('talkers: a talker who starts in the linger time replaces the name, with no clear', () => {
  const on = decide(onTalkers(initialState, ['Bob'], NOW), talk())
  const quiet = decide(onTalkers(on.state, [], NOW + SEC), talk({ nowMs: NOW + SEC }))
  const next = decide(onTalkers(quiet.state, ['Carol'], NOW + SEC + 400), talk({ nowMs: NOW + SEC + 400 }))
  assert.deepEqual(next.actions, [nameShown('CAROL')])
})

test('talkers: the bar is not sent during a name, and comes back after it', () => {
  const bar = run([talk(), talk({ nowMs: NOW + MIN, limits: used(60) })])
  assert.equal(bar.log[1][0].type, 'quota')
  const on = decide(onTalkers(bar.state, ['Bob'], NOW + MIN + SEC), talk({ nowMs: NOW + MIN + SEC, limits: used(60) }))
  assert.deepEqual(on.actions, [nameShown('BOB')])
  const change = decide(on.state, talk({ nowMs: NOW + MIN + 5 * SEC, limits: used(70) }))
  assert.deepEqual(change.actions, [])
  const quiet = onTalkers(change.state, [], NOW + MIN + 6 * SEC)
  const after = decide(quiet, talk({ nowMs: NOW + MIN + 8 * SEC, limits: used(70) }))
  assert.equal(after.actions.length, 1)
  assert.equal(after.actions[0].type, 'quota')
  assert.equal(after.actions[0].fiveHour, 70)
})

test('talkers: the reports of the clock during a name are not a message and not a dismissal', () => {
  const bar = run([talk(), talk({ nowMs: NOW + MIN, limits: used(60) })])
  const on = decide(onTalkers(bar.state, ['Bob'], NOW + MIN + SEC), talk({ nowMs: NOW + MIN + SEC, limits: used(60) }))
  const reported = onOverride(onMessage(on.state, 'BOB', NOW + MIN + 2 * SEC), false, NOW + MIN + 2 * SEC)
  assert.equal(reported.messageOn, false)
  assert.equal(reported.quotaCleared, false)
})

test('talkers: without a datagram for staleSeconds, the names are dropped', () => {
  const on = decide(onTalkers(initialState, ['Bob'], NOW), talk())
  assert.deepEqual(decide(on.state, talk({ nowMs: NOW + 5 * SEC })).actions, [])
  assert.deepEqual(decide(on.state, talk({ nowMs: NOW + 7 * SEC })).actions, [{ type: 'clear' }])
})

test('talkers: a long talk sends the name again before the clock removes it', () => {
  const on = decide(onTalkers(initialState, ['Bob'], NOW), talk())
  const beat = (ms) => onTalkers(on.state, ['Bob'], NOW + ms)
  assert.deepEqual(decide(beat(18 * SEC), talk({ nowMs: NOW + 18 * SEC })).actions, [])
  assert.deepEqual(decide(beat(20 * SEC), talk({ nowMs: NOW + 20 * SEC })).actions, [nameShown('BOB')])
})

test('talkers: the countdown comes back for the time that remains, without a transition', () => {
  const start = NOW + 10 * MIN
  const calendar = { enabled: true, warnMinutes: 30, showSeconds: 30, transition: 'flash' }
  const countdown = decide(initialState, talk({ events: [standup(start)], calendar }))
  assert.equal(countdown.actions[0].transition, 'flash')
  const on = decide(onTalkers(countdown.state, ['Bob'], NOW + 2 * SEC), talk({ nowMs: NOW + 2 * SEC, events: [standup(start)], calendar }))
  assert.deepEqual(on.actions, [nameShown('BOB')])
  const quiet = onTalkers(on.state, [], NOW + 4 * SEC)
  const after = decide(quiet, talk({ nowMs: NOW + 6 * SEC, events: [standup(start)], calendar }))
  assert.deepEqual(after.actions, [{ type: 'show', text: countdown.actions[0].text, duration: 24 }])
})

test('talkers: off in the config, or no config: no name', () => {
  const heard = onTalkers(initialState, ['Bob'], NOW)
  assert.deepEqual(decide(heard, inputs()).actions, [])
  assert.deepEqual(decide(heard, talk({ mumble: { ...mumble, enabled: false } })).actions, [])
})

test('talkers: after a reconnect, the name is sent again', () => {
  const on = decide(onTalkers(initialState, ['Bob'], NOW), talk())
  const again = decide(onReconnect(on.state), talk({ nowMs: NOW + SEC }))
  assert.deepEqual(again.actions, [nameShown('BOB')])
})
