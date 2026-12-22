import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, configPath, expandHome } from './config.mjs'

test('defaults with ~ expanded', () => {
  const c = resolveConfig({}, {}, '/Users/p')
  assert.equal(c.quota.file, '/Users/p/.local/state/desk-agent/limits.json')
  assert.equal(c.calendar.eventsFile, '/Users/p/.local/state/desk-agent/events.json')
  assert.equal(c.calendar.warnMinutes, 30)
  assert.equal(c.s14clock.topic, undefined)
  assert.equal(c.quota.renew.enabled, true)
  assert.equal(c.quota.renew.minHours, 6)
  assert.equal(c.quota.renew.stateFile, '/Users/p/.local/state/desk-agent/renew.json')
  assert.equal(c.quota.renew.command, undefined)
})

test('renew.command from the file gets ~ expanded', () => {
  const c = resolveConfig({ quota: { renew: { command: '~/bin/claude', minHours: 12 } } }, {}, '/h')
  assert.equal(c.quota.renew.command, '/h/bin/claude')
  assert.equal(c.quota.renew.minHours, 12)
  assert.equal(c.quota.renew.timeoutSeconds, 120)
})

test('file values merge deeply over defaults', () => {
  const c = resolveConfig({ quota: { enabled: false }, s14clock: { topic: 's14clock/X' } }, {}, '/h')
  assert.equal(c.quota.enabled, false)
  assert.equal(c.quota.activeMinutes, 5)
  assert.equal(c.s14clock.topic, 's14clock/X')
})

test('environment wins over the file', () => {
  const c = resolveConfig({ mqtt: { url: 'mqtt://a' } }, { DESK_AGENT_MQTT_URL: 'mqtt://b', DESK_AGENT_S14_TOPIC: 's14clock/Y' }, '/h')
  assert.equal(c.mqtt.url, 'mqtt://b')
  assert.equal(c.s14clock.topic, 's14clock/Y')
})

test('configPath and expandHome', () => {
  assert.equal(configPath({}, '/h'), '/h/.config/desk-agent/config.json')
  assert.equal(configPath({ DESK_AGENT_CONFIG: '/x.json' }, '/h'), '/x.json')
  assert.equal(expandHome('/h')('~/a'), '/h/a')
  assert.equal(expandHome('/h')('/abs/~x'), '/abs/~x')
})

test('mumble defaults, and file values over them', () => {
  assert.deepEqual(resolveConfig({}, {}, '/h').mumble, { enabled: true, port: 47823, lingerSeconds: 1, staleSeconds: 6, showSeconds: 30 })
  const c = resolveConfig({ mumble: { lingerSeconds: 3 } }, {}, '/h')
  assert.equal(c.mumble.lingerSeconds, 3)
  assert.equal(c.mumble.port, 47823)
})
