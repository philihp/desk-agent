#!/usr/bin/env node
// desk-agent: the one program that runs on the desktop.
//   - keyboard: sends the time to the GMMK Pro over Raw HID
//   - s14clock: sends the Claude quota bar and calendar countdowns over MQTT
//   - mumble: gets the names of the users who talk (UDP) and shows them on the S14Clock
// All decisions are in src/planner.mjs. This file only does the I/O and timing.
//
// `desk-agent send ...` sends one message to the S14Clock and exits (see
// src/send/args.mjs). It uses the same config, password and MQTT messages.

import { homedir, constants } from 'node:os'
import { isEmpty } from 'ramda'
import { loadConfig, mqttPassword, configPath } from '../src/config.mjs'
import { syncKeyboards } from '../src/keyboard/sync.mjs'
import { readLimits, writeLimits, limitsWrittenMs } from '../src/quota/store.mjs'
import { fetchUsageLimits, shouldAskUsageApi, quotaErrorToShow, quotaErrorText, backoffAfter429 } from '../src/quota/usage-api.mjs'
import { mergeLimits } from '../src/quota/limits.mjs'
import { shouldRenew, nextAttemptMs, readLastAttempt, writeLastAttempt, locateClaude, runClaude } from '../src/quota/renew.mjs'
import { readEventsFile } from '../src/calendar/events-file.mjs'
import { readActivity, claudeInUse } from '../src/activity/claude-app.mjs'
import { connectClock } from '../src/s14clock/client.mjs'
import { decide, initialState, onMessage, onOverride, onReconnect, onTalkers } from '../src/planner.mjs'
import { listenTalkers } from '../src/mumble/listener.mjs'
import { sendAction, sendUsage } from '../src/send/args.mjs'
import { actionToMessage } from '../src/s14clock/messages.mjs'
import { stallOf, stallText, stuckTickSeconds, exitText, signalText } from '../src/watchdog.mjs'

const log = (message) => console.error(`${new Date().toISOString()} ${message}`)

const config = loadConfig(process.env, homedir())

// Log why the process stops, so that a restart by launchd has a cause in the
// log. SIGKILL (for example from macOS when memory is low) cannot be caught:
// then the log has no exit line before the next start line.
const watchExit = () => {
  process.on('exit', (code) => log(exitText(code)))
  ;['SIGTERM', 'SIGINT', 'SIGHUP'].forEach((signal) =>
    process.on(signal, () => {
      log(signalText(signal))
      process.exit(128 + constants.signals[signal])
    }))
  process.on('uncaughtException', (error) => {
    log(`exit: uncaught exception: ${error.stack ?? error}`)
    process.exit(1)
  })
  process.on('unhandledRejection', (reason) => {
    log(`exit: unhandled rejection: ${reason?.stack ?? reason}`)
    process.exit(1)
  })
}

// Log a blocked event loop (or sleep) and a tick that does not end.
// tickRun holds the start of the running tick; the main loop sets it.
const tickRun = { startedMs: undefined, reported: false }
const startWatchdog = () => {
  const stall = stallOf(config.watchdog)
  const stuck = stuckTickSeconds(config.watchdog)
  const sample = () => ({ wallMs: Date.now(), monoMs: performance.now() })
  let last = sample()
  setInterval(() => {
    const now = sample()
    const found = stall(last, now)
    if (found) log(stallText(found))
    last = now
    const seconds = stuck(tickRun, now.wallMs)
    if (seconds !== undefined) {
      log(`watchdog: a tick has run for ${seconds} s and has not ended`)
      tickRun.reported = true
    }
  }, config.watchdog.everySeconds * 1000).unref()
}

const startKeyboard = async () => {
  if (!config.keyboard.enabled) return
  const { default: HID } = await import('node-hid')
  const sync = syncKeyboards(HID, log)
  const run = () => sync(new Date())
  run()
  setInterval(run, config.keyboard.syncSeconds * 1000)
  log('keyboard: clock sync on')
}

const PASSWORD_RETRY_SECONDS = 60

const readPassword = () => {
  try {
    return { value: mqttPassword(config.mqtt) }
  } catch (error) {
    return { error: error.message.split('\n')[0] }
  }
}

const startClock = () => {
  if (!config.s14clock.enabled) return
  if (!config.s14clock.topic) {
    log('s14clock: off, because s14clock.topic is not set in the config file')
    return
  }

  // Without the password (for example, the Keychain item is not there yet),
  // try again later. The keyboard clock continues to work.
  const password = readPassword()
  if (password.error) {
    log(`s14clock: no MQTT password (${password.error}). Next try in ${PASSWORD_RETRY_SECONDS} s.`)
    setTimeout(startClock, PASSWORD_RETRY_SECONDS * 1000)
    return
  }

  // The only mutable values. Each one changes in one place.
  let state = initialState
  let events = []
  let calendarAt = 0
  let calendarError
  let usageApiAt
  let usageApiError = 'not asked yet' // so that the first result is always logged
  let usageApiCode
  let usageApiStatus
  let backoffMs          // wait after the last 429; undefined = no rate limit
  let backoffUntil = 0   // ms; do not ask the endpoint before this

  const clock = connectClock({
    url: config.mqtt.url,
    username: config.mqtt.username,
    password: password.value,
    topic: config.s14clock.topic,
    log,
    onConnect: () => { state = onReconnect(state) },
    onOverride: (isOn) => { state = onOverride(state, isOn, Date.now()) },
    onMessage: (text) => { state = onMessage(state, text, Date.now()) },
  })

  // The DeskAgentCalendar app writes the events file each minute (see
  // calendar/build.sh and launchd/install.sh). Log an error once, when it changes.
  const refreshCalendar = (nowMs) => {
    if (!config.calendar.enabled || nowMs - calendarAt < config.calendar.pollSeconds * 1000) return
    calendarAt = nowMs
    const result = readEventsFile(config.calendar.eventsFile, nowMs)
    events = result.events
    if (result.error !== calendarError) log(result.error ? `calendar: ${result.error}` : 'calendar: events file OK')
    calendarError = result.error
  }

  // When the status line has not written the limits for a while (Claude in the
  // desktop app or the web), ask the usage endpoint and write its answer into
  // the same file. Log an error once, when it changes.
  const refreshQuotaFromApi = async (nowMs, claudeActive) => {
    const api = config.quota.usageApi
    if (!config.quota.enabled || !api.enabled) return
    // While you use the Claude app, ask more often, so a new percent shows sooner.
    const every = claudeActive ? { olderThanSeconds: Math.min(api.olderThanSeconds, api.activeEverySeconds), everySeconds: api.activeEverySeconds } : api
    if (nowMs < backoffUntil) return   // rate limited: wait (see backoffAfter429)
    if (!shouldAskUsageApi({ nowMs, limitsWrittenMs: limitsWrittenMs(config.quota.file), lastAskMs: usageApiAt }, every)) return
    usageApiAt = nowMs
    const result = await fetchUsageLimits(api, nowMs)
    if (result.limits) writeLimits(config.quota.file, mergeLimits(readLimits(config.quota.file), result.limits))
    backoffMs = result.code === 'Q6' ? backoffAfter429(backoffMs, result.retryAfter) : undefined
    backoffUntil = backoffMs ? nowMs + backoffMs : 0
    if (backoffMs) log(`quota: Q6 rate limited; next try in ${Math.round(backoffMs / 1000)} s`)
    else if (result.error !== usageApiError) log(result.error ? `quota: ${result.code} ${result.error}` : 'quota: usage endpoint OK')
    usageApiError = result.error
    usageApiCode = result.code
    usageApiStatus = result.status
  }

  // When the token has expired (Q2), run Claude Code one time so that it
  // renews its own token (src/quota/renew.mjs). At most one attempt each
  // renew.minHours. The attempt time is written before the run, so a crash
  // or a restart cannot cause a second run. The run does not block the loop.
  let renewing = false
  const renewToken = (nowMs) => {
    const renew = config.quota.renew
    const lastAttemptMs = readLastAttempt(renew.stateFile)
    if (!config.quota.enabled || !shouldRenew({ code: usageApiCode, nowMs, lastAttemptMs, running: renewing }, renew)) return
    writeLastAttempt(renew.stateFile, nowMs)
    const next = new Date(nextAttemptMs(nowMs, renew.minHours)).toISOString()
    const command = locateClaude(homedir(), renew.command)
    if (!command) {
      log(`quota: renew: no claude command found; set quota.renew.command in the config file. Next attempt after ${next}`)
      return
    }
    renewing = true
    log(`quota: renew: token expired; running ${command} one time so that Claude Code renews it`)
    runClaude({ command, args: renew.args, timeoutSeconds: renew.timeoutSeconds })
      .then((result) => {
        log(result.ok ? 'quota: renew: Claude Code ran; asking the usage endpoint again' : `quota: renew: failed (${result.error}). Next attempt after ${next}`)
        usageApiAt = undefined // ask the endpoint again at the next tick
      })
      .finally(() => { renewing = false })
  }

  // Inputs of the last tick, and the one place that sends planner actions.
  let lastInputs
  const apply = (result, logged) => {
    state = result.state
    result.actions.forEach((action) => {
      if (logged) log(`s14clock: ${JSON.stringify(action)}`)
      clock.send(action)
    })
  }

  const appInUse = claudeInUse(config.quota.claudeApp)
  let wasActive = false
  const readClaudeActive = async () => {
    if (!config.quota.enabled || !config.quota.claudeApp.enabled) return false
    const active = appInUse(await readActivity())
    if (active !== wasActive) log(`claude app: ${active ? 'in use' : 'not in use'}`)
    wasActive = active
    return active
  }

  const tick = async () => {
    const nowMs = Date.now()
    refreshCalendar(nowMs)
    const claudeActive = await readClaudeActive()
    await refreshQuotaFromApi(nowMs, claudeActive)
    renewToken(nowMs)
    lastInputs = {
      nowMs,
      events,
      limits: readLimits(config.quota.file),
      claudeActive,
      quotaError: quotaErrorText(
        quotaErrorToShow(usageApiCode, nowMs, limitsWrittenMs(config.quota.file), config.quota.usageApi.olderThanSeconds),
        usageApiStatus,
      ),
      calendar: config.calendar,
      quota: config.quota,
      mumble: config.mumble,
    }
    if (!clock.isConnected()) return
    apply(decide(state, lastInputs), true)
  }

  // Mumble: the names change faster than the tick, so each datagram runs the
  // planner immediately, with the inputs of the last tick. These messages are
  // not logged (there can be many each minute). After the last user stops,
  // one more run at the end of lingerSeconds takes the name off the clock.
  const runForTalkers = () => {
    if (!lastInputs || !clock.isConnected()) return
    apply(decide(state, { ...lastInputs, nowMs: Date.now() }), false)
  }
  if (config.mumble.enabled) {
    listenTalkers({
      port: config.mumble.port,
      log,
      onTalkers: (names) => {
        state = onTalkers(state, names, Date.now())
        runForTalkers()
        if (isEmpty(names)) setTimeout(runForTalkers, config.mumble.lingerSeconds * 1000 + 20)
      },
    })
  }

  const loop = () => {
    tickRun.startedMs = Date.now()
    tickRun.reported = false
    return tick()
      .catch((error) => log(`tick: ${error.message}`))
      .finally(() => {
        tickRun.startedMs = undefined
        setTimeout(loop, config.tickSeconds * 1000)
      })
  }
  loop()
  log(`s14clock: ${config.s14clock.topic} via ${config.mqtt.url}`)
}

// One message, then exit. Does not start the keyboard or the agent loop.
const send = async (argv) => {
  const action = sendAction(argv, { nowMs: Date.now(), limits: readLimits(config.quota.file) })
  if (!config.s14clock.topic) throw new Error(`set s14clock.topic in ${configPath(process.env, homedir())}`)
  const { topic, payload } = actionToMessage(config.s14clock.topic)(action)
  const { default: mqtt } = await import('mqtt')
  const client = await mqtt.connectAsync(config.mqtt.url, {
    username: config.mqtt.username,
    password: mqttPassword(config.mqtt),
    clientId: `desk-agent-send-${process.pid}`,
    connectTimeout: 5000,
    reconnectPeriod: 0,
  })
  await client.publishAsync(topic, payload, { qos: 1 })
  await client.endAsync()
  console.log(`${topic} ${payload}`)
}

if (process.argv[2] === 'send') {
  await send(process.argv.slice(3)).catch((error) => {
    console.error(error.message)
    console.error(sendUsage())
    process.exit(1)
  })
} else {
  log(`start: pid ${process.pid}, node ${process.version}`)
  watchExit()
  startWatchdog()
  await startKeyboard().catch((error) => log(`keyboard: ${error.message}`))
  startClock()
}
