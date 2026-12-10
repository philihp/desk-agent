import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lsappinfoValue, frontAsn, idleSecondsFrom, claudeInUse } from './claude-app.mjs'

test('parse lsappinfo output', () => {
  assert.equal(frontAsn('ASN:0x0-0x1a01a:\n'), 'ASN:0x0-0x1a01a:')
  assert.equal(frontAsn(''), undefined)
  assert.equal(frontAsn(undefined), undefined)
  assert.equal(lsappinfoValue('CFBundleIdentifier')('"CFBundleIdentifier"="com.anthropic.claudefordesktop"\n'), 'com.anthropic.claudefordesktop')
  assert.equal(lsappinfoValue('LSDisplayName')('"LSDisplayName"="Claude"'), 'Claude')
  assert.equal(lsappinfoValue('LSDisplayName')('"CFBundleIdentifier"="x"'), undefined)
})

test('parse the idle time from ioreg', () => {
  const ioreg = '  | |   "HIDIdleTime" = 4500000000\n  | |   "HIDIdleTimeDelta" = 1\n'
  assert.equal(idleSecondsFrom(ioreg), 4.5)
  assert.equal(idleSecondsFrom('nothing'), undefined)
})

test('Claude is in use: in front and input in the last idleSeconds', () => {
  const inUse = claudeInUse({ bundleIds: ['com.anthropic.claudefordesktop'], names: ['Claude'], idleSeconds: 120 })
  assert.equal(inUse({ bundleId: 'com.anthropic.claudefordesktop', name: 'Claude', idleSeconds: 3 }), true)
  assert.equal(inUse({ bundleId: undefined, name: 'Claude', idleSeconds: 3 }), true)
  assert.equal(inUse({ bundleId: 'com.anthropic.claudefordesktop', name: 'Claude', idleSeconds: 121 }), false)
  assert.equal(inUse({ bundleId: 'com.google.Chrome', name: 'Google Chrome', idleSeconds: 1 }), false)
  assert.equal(inUse({ bundleId: 'com.anthropic.claudefordesktop', name: 'Claude', idleSeconds: undefined }), false)
})
