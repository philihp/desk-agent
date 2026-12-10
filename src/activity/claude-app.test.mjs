import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bundleIdFrom, appNameFrom, frontAsn, idleSecondsFrom, claudeInUse } from './claude-app.mjs'

test('parse lsappinfo output', () => {
  assert.equal(frontAsn('ASN:0x0-0x1a01a:\n'), 'ASN:0x0-0x1a01a:')
  assert.equal(frontAsn(''), undefined)
  assert.equal(frontAsn(undefined), undefined)
  // Real output from the owner's Mac (macOS, 2026-12-10).
  const bundle = '[ NULL ]  ASN:0x0-0x22022: (in front)\n    bundleID="com.googlecode.iterm2"\n    bundle path=[ NULL ]\n'
  const name = '"iTerm2" ASN:0x0-0x22022: (in front)\n    bundleID=[ NULL ]\n    bundle path=[ NULL ]\n'
  assert.equal(bundleIdFrom(bundle), 'com.googlecode.iterm2')
  assert.equal(bundleIdFrom(name), undefined)
  assert.equal(appNameFrom(name), 'iTerm2')
  assert.equal(appNameFrom(bundle), undefined)
  assert.equal(appNameFrom('"Claude" ASN:0x0-0x1a01a: (in front)\n'), 'Claude')
  assert.equal(bundleIdFrom(undefined), undefined)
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
