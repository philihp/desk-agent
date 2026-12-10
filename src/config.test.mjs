import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, configPath, expandHome } from './config.mjs'

test('defaults with ~ expanded', () => {
  const c = resolveConfig({}, {}, '/Users/p')
  assert.equal(c.quota.file, '/Users/p/.local/state/desk-agent/limits.json')
  assert.equal(c.calendar.eventsFile, '/Users/p/.local/state/desk-agent/events.json')
  assert.equal(c.calendar.warnMinutes, 30)
  assert.equal(c.s14clock.topic, undefined)
})

test('file values merge deeply over defaults', () => {
  const c = resolveConfig({ quota: { enabled: false }, s14clock: { topic: 's14clock/X' } }, {}, '/h')
  assert.equal(c.quota.enabled, false)
  assert.equal(c.quota.activeMinutes, 15)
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
