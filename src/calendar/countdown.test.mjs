import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanTitle, countdownText, minutesUntil, nextWarning, warningFor } from './countdown.mjs'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const at = (minutes) => new Date(NOW + minutes * 60000).toISOString()
const event = (title, minutes, extra = {}) => ({ id: title, title, start: at(minutes), end: at(minutes + 30), allDay: false, status: 'accepted', ...extra })

test('cleanTitle makes plain upper case ASCII without clock tokens', () => {
  assert.equal(cleanTitle('  Café   sync ~R 100%  '), 'CAFE SYNC R 100')
  assert.equal(cleanTitle('会议 Standup 🚀'), 'STANDUP')
  assert.equal(cleanTitle(undefined), '')
})

test('minutesUntil rounds up', () => {
  assert.equal(minutesUntil(NOW + 60000, NOW), 1)
  assert.equal(minutesUntil(NOW + 61000, NOW), 2)
  assert.equal(minutesUntil(NOW + 1000, NOW), 1)
})

test('countdownText fits in 24 characters', () => {
  assert.equal(countdownText('Standup', 12), 'STANDUP IN 12M')
  assert.equal(countdownText('Quarterly planning with the whole team', 30), 'QUARTERLY PLANNIN IN 30M')
  assert.equal(countdownText('Quarterly planning with the whole team', 30).length, 24)
  assert.equal(countdownText('🚀', 5), 'EVENT IN 5M')
})

test('nextWarning picks the soonest event in the window', () => {
  const events = [event('Late', 45), event('Lunch', 20), event('Standup', 10), event('Past', -5)]
  assert.equal(nextWarning(30)(events, NOW).title, 'Standup')
})

test('nextWarning skips all-day, declined and started events', () => {
  const events = [event('Holiday', 5, { allDay: true }), event('Nope', 6, { status: 'declined' }), event('Now', 0)]
  assert.equal(nextWarning(30)(events, NOW), undefined)
  assert.equal(nextWarning(30)(undefined, NOW), undefined)
})

test('nextWarning includes exactly 30 minutes, not 31', () => {
  assert.equal(nextWarning(30)([event('A', 30)], NOW).title, 'A')
  assert.equal(nextWarning(30)([event('A', 31)], NOW), undefined)
})

test('warningFor gives a key per occurrence and the text', () => {
  const w = warningFor(30)([event('Standup', 12)], NOW)
  assert.deepEqual(w, { key: `Standup@${at(12)}`, startMs: Date.parse(at(12)), text: 'STANDUP IN 12M' })
})

test('nextWarning keeps only the named calendars; no names keeps all', () => {
  const work = event('Standup', 10, { calendar: 'Work' })
  const kids = event('Story time', 5, { calendar: 'Sparqkids' })
  assert.equal(nextWarning(30, ['Work'])([work, kids], NOW).title, 'Standup')
  assert.equal(nextWarning(30, [])([work, kids], NOW).title, 'Story time')
  assert.equal(nextWarning(30, ['Nope'])([work, kids], NOW), undefined)
})
