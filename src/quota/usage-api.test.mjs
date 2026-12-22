import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  limitsFromUsageApi, accessTokenFrom, shouldAskUsageApi, codeForStatus, QUOTA_ERRORS, quotaErrorToShow,
  quotaErrorText, CLOCK_TEXT_MAX, parseRetryAfter, backoffAfter429, BACKOFF_MIN_MS, BACKOFF_MAX_MS,
} from './usage-api.mjs'

test('limitsFromUsageApi maps utilization and resets_at', () => {
  const body = {
    five_hour: { utilization: 42.5, resets_at: '2026-12-10T08:00:00Z' },
    seven_day: { utilization: 11, resets_at: null },
    seven_day_opus: { utilization: 3 },
  }
  assert.deepEqual(limitsFromUsageApi(body), {
    five_hour: { used: 42.5, resetsAt: Date.parse('2026-12-10T08:00:00Z') / 1000 },
    seven_day: { used: 11 },
  })
})

test('limitsFromUsageApi skips bad or absent windows', () => {
  assert.deepEqual(limitsFromUsageApi({}), {})
  assert.deepEqual(limitsFromUsageApi(null), {})
  assert.deepEqual(limitsFromUsageApi({ five_hour: { utilization: 'x' }, seven_day: { utilization: 130 } }), { seven_day: { used: 100 } })
})

test('accessTokenFrom reads the token, and refuses an expired one without showing it', () => {
  const now = 1_000_000
  assert.deepEqual(accessTokenFrom(JSON.stringify({ claudeAiOauth: { accessToken: 'secret', expiresAt: now + 1 } }), now), { token: 'secret' })
  const expired = accessTokenFrom(JSON.stringify({ claudeAiOauth: { accessToken: 'secret', expiresAt: now } }), now)
  assert.match(expired.error, /expired/)
  assert.equal(expired.code, 'Q2')
  assert.equal(accessTokenFrom('{}', now).code, 'Q1')
  assert.ok(!JSON.stringify(expired).includes('secret'))
  assert.match(accessTokenFrom('{}', now).error, /no claudeAiOauth/)
  assert.match(accessTokenFrom('not json', now).error, /not JSON/)
})

test('shouldAskUsageApi: only when limits are old, and not too often', () => {
  const cfg = { olderThanSeconds: 120, everySeconds: 180 }
  const now = 10_000_000
  assert.equal(shouldAskUsageApi({ nowMs: now, limitsWrittenMs: now - 60_000, lastAskMs: undefined }, cfg), false)  // fresh status line data
  assert.equal(shouldAskUsageApi({ nowMs: now, limitsWrittenMs: now - 300_000, lastAskMs: undefined }, cfg), true)
  assert.equal(shouldAskUsageApi({ nowMs: now, limitsWrittenMs: undefined, lastAskMs: undefined }, cfg), true)    // no file yet
  assert.equal(shouldAskUsageApi({ nowMs: now, limitsWrittenMs: now - 300_000, lastAskMs: now - 60_000 }, cfg), false) // asked a minute ago
  assert.equal(shouldAskUsageApi({ nowMs: now, limitsWrittenMs: now - 300_000, lastAskMs: now - 180_000 }, cfg), true)
})

test('codeForStatus: a refused token is Q3, a rate limit is Q6, anything else is Q4', () => {
  assert.equal(codeForStatus(401), 'Q3')
  assert.equal(codeForStatus(403), 'Q3')
  assert.equal(codeForStatus(429), 'Q6')
  assert.equal(codeForStatus(404), 'Q4')
  assert.equal(codeForStatus(500), 'Q4')
  assert.deepEqual(Object.keys(QUOTA_ERRORS), ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'])
})

test('clock texts say what is wrong and fit the display', () => {
  assert.deepEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'].map((c) => quotaErrorText(c)), [
    'CANT READ CLAUDE TOKEN',
    'CLAUDE TOKEN EXPIRED',
    'CLAUDE TOKEN REJECTED',
    'USAGE API BAD REPLY',
    'CANT REACH USAGE API',
    'USAGE API RATE LIMITED',
  ])
  assert.equal(quotaErrorText('Q4', 502), 'USAGE API ERROR 502')
  assert.equal(quotaErrorText(undefined), undefined)
  const texts = [...Object.keys(QUOTA_ERRORS).map((c) => quotaErrorText(c)), quotaErrorText('Q4', 599)]
  texts.forEach((t) => {
    assert.ok(t.length <= CLOCK_TEXT_MAX, `${t} is ${t.length} characters`)
    assert.match(t, /^[A-Z0-9 ]+$/, `${t} has a character that the clock may not show well`)
  })
})

test('parseRetryAfter: seconds or an HTTP date', () => {
  const now = Date.parse('2026-12-11T22:00:00Z')
  assert.equal(parseRetryAfter('120', now), 120)
  assert.equal(parseRetryAfter('Fri, 11 Dec 2026 22:05:00 GMT', now), 300)
  assert.equal(parseRetryAfter('Fri, 11 Dec 2026 21:00:00 GMT', now), 0)
  assert.equal(parseRetryAfter(null, now), undefined)
  assert.equal(parseRetryAfter('soon', now), undefined)
})

test('backoffAfter429: Retry-After first, else 2 minutes doubling to 15', () => {
  assert.equal(backoffAfter429(undefined, undefined), BACKOFF_MIN_MS)
  assert.equal(backoffAfter429(BACKOFF_MIN_MS, undefined), 4 * 60000)
  assert.equal(backoffAfter429(8 * 60000, undefined), BACKOFF_MAX_MS)
  assert.equal(backoffAfter429(BACKOFF_MAX_MS, undefined), BACKOFF_MAX_MS)
  assert.equal(backoffAfter429(undefined, 600), 600000)
  assert.equal(backoffAfter429(undefined, 5), BACKOFF_MIN_MS)
  assert.equal(backoffAfter429(undefined, 86400), 3600000)
})

test('quotaErrorToShow: only while the limits are old', () => {
  const now = 10_000_000
  assert.equal(quotaErrorToShow('Q4', now, now - 300_000, 120), 'Q4')
  assert.equal(quotaErrorToShow('Q4', now, undefined, 120), 'Q4')
  assert.equal(quotaErrorToShow('Q4', now, now - 30_000, 120), undefined)   // status line is fresh again
  assert.equal(quotaErrorToShow(undefined, now, now - 300_000, 120), undefined)
})

test('quotaErrorToShow: a rate limit only when the gauges are 15 minutes old', () => {
  const now = 10_000_000
  assert.equal(quotaErrorToShow('Q6', now, now - 5 * 60000, 120), undefined)
  assert.equal(quotaErrorToShow('Q6', now, now - 16 * 60000, 120), 'Q6')
})
