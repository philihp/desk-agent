import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eventsFromFile, STALE_MS } from './events-file.mjs'

const NOW = Date.parse('2026-12-10T12:00:00Z')
const at = (ms) => new Date(ms).toISOString()
const event = { id: 'e1', title: 'Standup', start: at(NOW + 600000), calendar: 'Work' }

test('fresh file gives its events', () => {
  assert.deepEqual(eventsFromFile({ updatedAt: at(NOW - 30000), events: [event] }, NOW), { events: [event], error: undefined })
})

test('stale file gives no events and says why', () => {
  const r = eventsFromFile({ updatedAt: at(NOW - STALE_MS - 1), events: [event] }, NOW)
  assert.deepEqual(r.events, [])
  assert.match(r.error, /stale/)
})

test('helper error is passed on', () => {
  assert.deepEqual(eventsFromFile({ updatedAt: at(NOW), error: 'no calendar access' }, NOW), { events: [], error: 'no calendar access' })
})

test('bad files are errors, not crashes', () => {
  assert.match(eventsFromFile({}, NOW).error, /updatedAt/)
  assert.match(eventsFromFile(null, NOW).error, /updatedAt/)
  assert.match(eventsFromFile({ updatedAt: at(NOW) }, NOW).error, /events list/)
})
