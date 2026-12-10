import { test } from 'node:test'
import assert from 'node:assert/strict'
import { limitsFromStatusline, mergeLimits, quotaRemaining, quotaKey, quotaGauges, fiveHourResetsAt, statusText, toSteps, toShownNumber } from './limits.mjs'

const input = {
  model: { display_name: 'Opus' },
  rate_limits: {
    five_hour: { used_percentage: 34, resets_at: 2000 },
    seven_day: { used_percentage: 12.5, resets_at: 9000 },
  },
}

test('limitsFromStatusline reads both windows', () => {
  assert.deepEqual(limitsFromStatusline(input), {
    five_hour: { used: 34, resetsAt: 2000 },
    seven_day: { used: 12.5, resetsAt: 9000 },
  })
})

test('limitsFromStatusline skips absent or bad windows', () => {
  assert.deepEqual(limitsFromStatusline({}), {})
  assert.deepEqual(limitsFromStatusline({ rate_limits: { five_hour: { used_percentage: 'x' }, seven_day: null } }), {})
  assert.deepEqual(limitsFromStatusline({ rate_limits: { seven_day: { used_percentage: 120 } } }), { seven_day: { used: 100 } })
})

test('mergeLimits keeps a window that the new input does not have', () => {
  assert.deepEqual(mergeLimits({ five_hour: { used: 10 }, seven_day: { used: 5 } }, { five_hour: { used: 20 } }), {
    five_hour: { used: 20 },
    seven_day: { used: 5 },
  })
  assert.deepEqual(mergeLimits(undefined, { seven_day: { used: 5 } }), { seven_day: { used: 5 } })
})

test('quotaRemaining is 100 - used, and 100 after the reset time', () => {
  const limits = limitsFromStatusline(input)
  assert.deepEqual(quotaRemaining(limits, 1999 * 1000), { fiveHour: 66, weekly: 87.5 })
  assert.deepEqual(quotaRemaining(limits, 2000 * 1000), { fiveHour: 100, weekly: 87.5 })
  assert.deepEqual(quotaRemaining({}, 0), { fiveHour: undefined, weekly: undefined })
})

test('quotaKey changes when the bar moves one step or the shown number changes', () => {
  assert.equal(toSteps(50), 63)
  assert.equal(toShownNumber(42.9), 42)
  assert.equal(quotaKey({ fiveHour: 50, weekly: 50.2 }), quotaKey({ fiveHour: 50.1, weekly: 50 }))
  assert.notEqual(quotaKey({ fiveHour: 50, weekly: 50 }), quotaKey({ fiveHour: 50.8, weekly: 50 }))
  // 41.9 and 42.0 are the same bar step (53), but the number goes 41 -> 42.
  assert.equal(toSteps(41.9), toSteps(42))
  assert.notEqual(quotaKey({ fiveHour: 41.9, weekly: 50 }), quotaKey({ fiveHour: 42, weekly: 50 }))
  assert.equal(quotaKey({ fiveHour: undefined, weekly: 100 }), '-1:-1/126:100')
})

test('statusText shows what is known', () => {
  assert.equal(statusText(limitsFromStatusline(input), 0), '5h 66% left · 7d 88% left')
  assert.equal(statusText({ seven_day: { used: 40 } }, 0), '7d 60% left')
  assert.equal(statusText({}, 0), '')
})

test('fiveHourResetsAt rounds the window end to the minute', () => {
  assert.equal(fiveHourResetsAt({ five_hour: { used: 5, resetsAt: 1796900429 } }), 1796900400)
  assert.equal(fiveHourResetsAt({ five_hour: { used: 5, resetsAt: 1796900431 } }), 1796900460)
  assert.equal(fiveHourResetsAt({ five_hour: { used: 5 } }), undefined)
  assert.equal(fiveHourResetsAt(undefined), undefined)
})

test('quotaGauges adds the window end, and a new window changes the key', () => {
  const limits = { five_hour: { used: 40, resetsAt: 1796900400 }, seven_day: { used: 10 } }
  const now = 1796890000 * 1000
  assert.deepEqual(quotaGauges(limits, now), { fiveHour: 40, weekly: 10, fiveHourResetsAt: 1796900400 })
  assert.deepEqual(quotaGauges({ seven_day: { used: 10 } }, now), { fiveHour: undefined, weekly: 10 })
  const next = { ...limits, five_hour: { used: 40, resetsAt: 1796918400 } }
  assert.notEqual(quotaKey(quotaGauges(limits, now)), quotaKey(quotaGauges(next, now)))
  assert.equal(quotaKey(quotaGauges(limits, now)), quotaKey(quotaGauges({ ...limits, five_hour: { used: 40, resetsAt: 1796900410 } }, now)))
})
