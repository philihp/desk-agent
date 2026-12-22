// End-to-end: a real MQTT broker (aedes), the real agent process, a fake
// calendar events file and the real status line hook. No keyboard.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import aedes from 'aedes'
import mqtt from 'mqtt'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TOPIC = 's14clock/TEST01'

const waitFor = (messages, predicate, ms = 15000) =>
  new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      const hit = messages.find(predicate)
      if (hit) resolve(hit)
      else if (Date.now() - started > ms) reject(new Error(`timeout; got ${JSON.stringify(messages)}`))
      else setTimeout(check, 50)
    }
    check()
  })

test('agent sends countdown, honors dismissal, then shows the quota bar after a change and after a message', async (t) => {
  const broker = aedes.createBroker()
  const server = createServer(broker.handle)
  server.listen(0)
  await once(server, 'listening')
  const url = `mqtt://127.0.0.1:${server.address().port}`
  // Register this first, so that a failed assertion cannot leave the broker open.
  t.after(() => {
    server.close()
    broker.close()
  })

  const dir = mkdtempSync(join(tmpdir(), 'desk-agent-'))
  const limitsFile = join(dir, 'limits.json')
  const configFile = join(dir, 'config.json')
  const eventsFile = join(dir, 'events.json')
  writeFileSync(configFile, JSON.stringify({
    tickSeconds: 0.2,
    mqtt: { url },
    s14clock: { topic: TOPIC },
    keyboard: { enabled: false },
    mumble: { enabled: false },
    quota: { file: limitsFile, activeMinutes: 5, usageApi: { enabled: false } },
    calendar: { eventsFile, pollSeconds: 1, calendars: ['Work'] },
  }))
  // What DeskAgentCalendar writes: one event in a named calendar, one in another.
  const fakeStart = new Date(Date.now() + 12 * 60000 - 5000).toISOString()
  const soon = new Date(Date.now() + 5 * 60000).toISOString()
  writeFileSync(eventsFile, JSON.stringify({
    updatedAt: new Date().toISOString(),
    events: [
      { id: 'e1', title: 'Standup ~R', start: fakeStart, end: fakeStart, allDay: false, calendar: 'Work', status: 'accepted' },
      { id: 'e2', title: 'Not mine', start: soon, end: soon, allDay: false, calendar: 'Sparqkids', status: 'none' },
    ],
  }))
  // DESK_AGENT_STATUSLINE_NEXT can be set on the machine that runs the test. Remove it.
  const { DESK_AGENT_STATUSLINE_NEXT: _next, ...cleanEnv } = process.env
  const env = { ...cleanEnv, DESK_AGENT_CONFIG: configFile }

  // The status line hook saves the limits and prints a line.
  const statusline = (fiveHourUsed) =>
    execFileSync(join(ROOT, 'bin', 'statusline.mjs'), {
      env,
      input: JSON.stringify({ model: { display_name: 'Opus' }, rate_limits: { five_hour: { used_percentage: fiveHourUsed }, seven_day: { used_percentage: 50 } } }),
      encoding: 'utf8',
    })
  assert.equal(statusline(83.33), 'Opus | 5h 17% left · 7d 50% left\n')

  const watcher = await mqtt.connectAsync(url)
  const messages = []
  watcher.on('message', (topic, payload) => messages.push({ topic, payload: payload.toString() }))
  await watcher.subscribeAsync(`${TOPIC}/#`)

  const agent = spawn(process.execPath, [join(ROOT, 'bin', 'desk-agent.mjs')], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  agent.stderr.on('data', (d) => { stderr += d })
  t.after(async () => {
    agent.kill()
    await watcher.endAsync()
  })

  const show = await waitFor(messages, (m) => m.topic === `${TOPIC}/show`)
  assert.deepEqual(JSON.parse(show.payload), { text: 'STANDUP R IN 12M', duration: 30, transition: 'flash' }, stderr)   // default transition

  // The clock reports ON, then you press the button: OFF. Wait past the grace time.
  await watcher.publishAsync(`${TOPIC}/override`, 'ON')
  await new Promise((r) => setTimeout(r, 5200))
  await watcher.publishAsync(`${TOPIC}/override`, 'OFF')

  // A message is on the clock. The quota changes: the agent does not send the bar.
  await watcher.publishAsync(`${TOPIC}/message`, 'HELLO')
  await new Promise((r) => setTimeout(r, 500))
  statusline(90)
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(messages.filter((m) => m.topic === `${TOPIC}/quota`).length, 0, 'no bar during a message')

  // The message ends: the bar shows for the remaining part of the 5 minutes.
  await watcher.publishAsync(`${TOPIC}/message`, '')
  const quota = await waitFor(messages, (m) => m.topic === `${TOPIC}/quota`)
  const { duration, ...values } = JSON.parse(quota.payload)
  assert.deepEqual(values, { five_hour: 90, weekly: 50 })   // percent used
  assert.ok(duration > 290 && duration <= 300, `duration ${duration}`)
  assert.equal(messages.filter((m) => m.topic === `${TOPIC}/show`).length, 1, 'no new countdown after dismissal')
})
