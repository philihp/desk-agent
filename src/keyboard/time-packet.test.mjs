import { test } from 'node:test'
import assert from 'node:assert/strict'
import { REPORT_LENGTH, TIME_COMMAND, isKeyboardRawHid, padTo, timeBytes, timePacket } from './time-packet.mjs'

test('timeBytes splits milliseconds into two bytes', () => {
  assert.deepEqual(timeBytes({ hour: 23, minute: 59, second: 58, ms: 999 }), [TIME_COMMAND, 23, 59, 58, 3, 231])
})

test('padTo fills with zeros up to the length', () => {
  assert.deepEqual(padTo(4)([1, 2]), [1, 2, 0, 0])
})

test('timePacket is a report ID plus one full report', () => {
  const packet = timePacket(new Date(2026, 10, 30, 14, 7, 9, 250))
  assert.equal(packet.length, REPORT_LENGTH + 1)
  assert.deepEqual(packet.slice(0, 7), [0x00, TIME_COMMAND, 14, 7, 9, 0, 250])
})

test('isKeyboardRawHid matches only the Raw HID interface of the keyboard', () => {
  const rawHid = { vendorId: 0x320f, productId: 0x5044, usagePage: 0xff60, usage: 0x61 }
  assert.equal(isKeyboardRawHid(rawHid), true)
  assert.equal(isKeyboardRawHid({ ...rawHid, usagePage: 0x01, usage: 0x06 }), false)
})
