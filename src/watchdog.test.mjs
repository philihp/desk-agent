import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stallOf, stallText, stuckTickSeconds } from './watchdog.mjs'

const config = { everySeconds: 1, stallSeconds: 10, tickSeconds: 60 }
const stall = stallOf(config)
const at = (wallMs, monoMs = wallMs) => ({ wallMs, monoMs })

test('a timer on time is not a stall', () => {
  assert.equal(stall(at(0), at(1000)), undefined)
  assert.equal(stall(at(0), at(10999)), undefined)
})

test('both clocks late: the event loop was blocked', () => {
  const found = stall(at(0), at(16000))
  assert.deepEqual(found, { wallSeconds: 15, monoSeconds: 15, sleep: false })
  assert.match(stallText(found), /event loop blocked/)
})

test('only the wall clock late: the Mac slept', () => {
  const found = stall(at(0, 0), at(600000, 1000))
  assert.equal(found.sleep, true)
  assert.match(stallText(found), /slept/)
})

test('a stuck tick is reported once', () => {
  const stuck = stuckTickSeconds(config)
  assert.equal(stuck({ startedMs: undefined, reported: false }, 100000), undefined)
  assert.equal(stuck({ startedMs: 0, reported: false }, 59000), undefined)
  assert.equal(stuck({ startedMs: 0, reported: false }, 61000), 61)
  assert.equal(stuck({ startedMs: 0, reported: true }, 90000), undefined)
})
