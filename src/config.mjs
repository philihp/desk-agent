// Configuration. resolveConfig is pure; loadConfig reads the file.
//
// File: ~/.config/desk-agent/config.json (DESK_AGENT_CONFIG changes the path).
// Every key is optional. See config.example.json.

import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { mergeDeepRight, replace, evolve, when, is } from 'ramda'

export const DEFAULTS = Object.freeze({
  tickSeconds: 5,
  keyboard: { enabled: true, syncSeconds: 15 },
  mqtt: { url: 'mqtt://homeassistant.local:1883', username: undefined, password: undefined, passwordCommand: undefined },
  s14clock: { enabled: true, topic: undefined },
  quota: { enabled: true, showSeconds: 20, everyMinutes: 10, file: '~/.local/state/desk-agent/limits.json' },
  calendar: {
    enabled: true,
    warnMinutes: 30,
    pollSeconds: 60,
    helper: '~/.local/bin/desk-agent-calendar',
    calendars: [],
  },
})

export const expandHome = (home) => when(is(String), replace(/^~(?=$|\/)/, home))

// file JSON + environment -> full configuration
export const resolveConfig = (fileJson, env, home) =>
  evolve(
    {
      quota: { file: expandHome(home) },
      calendar: { helper: expandHome(home) },
    },
    mergeDeepRight(DEFAULTS, {
      ...fileJson,
      mqtt: {
        ...fileJson?.mqtt,
        ...(env.DESK_AGENT_MQTT_URL ? { url: env.DESK_AGENT_MQTT_URL } : {}),
        ...(env.DESK_AGENT_MQTT_USER ? { username: env.DESK_AGENT_MQTT_USER } : {}),
        ...(env.DESK_AGENT_MQTT_PASS ? { password: env.DESK_AGENT_MQTT_PASS } : {}),
      },
      s14clock: { ...fileJson?.s14clock, ...(env.DESK_AGENT_S14_TOPIC ? { topic: env.DESK_AGENT_S14_TOPIC } : {}) },
    }),
  )

export const configPath = (env, home) => env.DESK_AGENT_CONFIG ?? join(home, '.config', 'desk-agent', 'config.json')

export const loadConfig = (env, home) => {
  const path = configPath(env, home)
  const fileJson = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  return resolveConfig(fileJson, env, home)
}

// The MQTT password: from passwordCommand (e.g. the macOS Keychain) if set.
export const mqttPassword = (mqtt) =>
  mqtt.passwordCommand
    ? execFileSync('/bin/sh', ['-c', mqtt.passwordCommand], { encoding: 'utf8', timeout: 10000 }).trim()
    : mqtt.password
