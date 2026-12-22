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
  // Log a stall of the event loop, or a tick that runs too long (see src/watchdog.mjs).
  watchdog: { everySeconds: 1, stallSeconds: 10, tickSeconds: 60 },
  keyboard: { enabled: true, syncSeconds: 15 },
  mqtt: { url: 'mqtt://homeassistant.local:1883', username: undefined, password: undefined, passwordCommand: undefined },
  s14clock: { enabled: true, topic: undefined },
  quota: {
    enabled: true,
    activeMinutes: 5,
    file: '~/.local/state/desk-agent/limits.json',
    // The gauges also show while you use the Claude desktop app: it is in
    // front, and the last keyboard or mouse input is at most idleSeconds ago.
    claudeApp: { enabled: true, bundleIds: ['com.anthropic.claudefordesktop'], names: ['Claude'], idleSeconds: 120 },
    // Second source, for Claude in the desktop app or the web (no status line).
    // Undocumented endpoint: see src/quota/usage-api.mjs.
    // While you use the Claude app, the endpoint is asked each activeEverySeconds.
    usageApi: { enabled: true, olderThanSeconds: 120, everySeconds: 180, activeEverySeconds: 120, keychainService: 'Claude Code-credentials' },
    // When the token has expired (Q2), run Claude Code one time so that it
    // renews its own token. At most one attempt each minHours, also over
    // restarts (stateFile). command: path of claude; undefined = the usual places.
    // See src/quota/renew.mjs.
    renew: {
      enabled: true,
      minHours: 6,
      command: undefined,
      args: ['-p', 'Reply with OK.', '--model', 'haiku', '--max-turns', '1'],
      timeoutSeconds: 120,
      stateFile: '~/.local/state/desk-agent/renew.json',
    },
  },
  calendar: {
    enabled: true,
    warnMinutes: 30,
    transition: 'flash', // none, shutter, shift, drip, flip, flash, spin
    // Each minute the countdown shows for showSeconds, then the clock shows
    // what it otherwise shows. 0 = the countdown stays until the event starts.
    showSeconds: 30,
    pollSeconds: 60,
    eventsFile: '~/.local/state/desk-agent/events.json',
    calendars: [],
  },
  // The names of the users who talk in Mumble, from the deskagent plugin of
  // Mumble (UDP on 127.0.0.1). See src/mumble/talkers.mjs and src/planner.mjs.
  mumble: {
    enabled: true,
    port: 47823,
    lingerSeconds: 1,  // the name stays this long after the last user stops
    staleSeconds: 6,   // without a datagram for this long, the names are dropped (the plugin sends each 2 s)
    showSeconds: 30,   // the clock removes the name by itself after this time, if the agent stops
  },
})

export const expandHome = (home) => when(is(String), replace(/^~(?=$|\/)/, home))

// file JSON + environment -> full configuration
export const resolveConfig = (fileJson, env, home) =>
  evolve(
    {
      quota: { file: expandHome(home), renew: { stateFile: expandHome(home), command: expandHome(home) } },
      calendar: { eventsFile: expandHome(home) },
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
