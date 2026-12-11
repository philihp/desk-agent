import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  shouldRenew, nextAttemptMs, claudeCandidates, findClaude, runPath, firstLine,
  readLastAttempt, writeLastAttempt, HOUR_MS,
} from './renew.mjs'

const NOW = Date.parse('2026-12-11T21:00:00Z')
const config = { enabled: true, minHours: 6 }
const ask = (over = {}) => shouldRenew({ code: 'Q2', nowMs: NOW, lastAttemptMs: undefined, running: false, ...over }, config)

test('an expired token (Q2) with no earlier attempt: renew', () => {
  assert.equal(ask(), true)
})

test('only Q2 starts a renewal', () => {
  assert.deepEqual(['Q1', 'Q3', 'Q4', 'Q5', undefined].map((code) => ask({ code })), [false, false, false, false, false])
})

test('at most one attempt each 6 hours', () => {
  assert.equal(ask({ lastAttemptMs: NOW - 1 * HOUR_MS }), false)
  assert.equal(ask({ lastAttemptMs: NOW - 6 * HOUR_MS + 1 }), false)
  assert.equal(ask({ lastAttemptMs: NOW - 6 * HOUR_MS }), true)
})

test('no second run while one runs, and none when renew is off', () => {
  assert.equal(ask({ running: true }), false)
  assert.equal(shouldRenew({ code: 'Q2', nowMs: NOW }, { enabled: false, minHours: 6 }), false)
})

test('nextAttemptMs', () => {
  assert.equal(nextAttemptMs(NOW, 6), NOW + 6 * HOUR_MS)
  assert.equal(nextAttemptMs(undefined, 6), undefined)
})

test('the configured command comes first, then the usual places', () => {
  assert.deepEqual(claudeCandidates('/Users/p', '/x/claude'), [
    '/x/claude',
    '/Users/p/.local/bin/claude',
    '/Users/p/.claude/local/claude',
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ])
  assert.equal(claudeCandidates('/Users/p')[0], '/Users/p/.local/bin/claude')
  assert.equal(findClaude((p) => p === '/opt/homebrew/bin/claude')(claudeCandidates('/Users/p')), '/opt/homebrew/bin/claude')
  assert.equal(findClaude(() => false)(claudeCandidates('/Users/p')), undefined)
})

test('runPath puts the folders of claude and node first, with no duplicates', () => {
  assert.equal(runPath('/opt/homebrew/bin/claude', '/opt/homebrew/bin/node', '/usr/bin:/bin'), '/opt/homebrew/bin:/usr/bin:/bin')
  assert.equal(runPath('/a/claude', '/b/node', undefined), '/a:/b')
})

test('firstLine', () => {
  assert.equal(firstLine('  Error: x \nstack'), 'Error: x')
  assert.equal(firstLine(undefined), '')
})

test('the attempt time survives in the state file', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'renew-')), 'sub', 'renew.json')
  assert.equal(readLastAttempt(file), undefined)
  writeLastAttempt(file, NOW)
  assert.equal(readLastAttempt(file), NOW)
})
