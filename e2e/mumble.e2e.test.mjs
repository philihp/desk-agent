// End-to-end: UDP datagrams as the deskagent plugin of Mumble sends them,
// the real agent process and a real MQTT broker (aedes).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createSocket } from 'node:dgram'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import aedes from 'aedes'
import mqtt from 'mqtt'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TOPIC = 's14clock/TEST02'

const waitFor = (messages, predicate, ms = 10000) =>
  new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      const hit = messages.find(predicate)
      if (hit) resolve(hit)
      else if (Date.now() - started > ms) reject(new Error(`timeout; got ${JSON.stringify(messages)}`))
      else setTimeout(check, 20)
    }
    check()
  })

// A UDP port that is free now.
const freeUdpPort = async () => {
  const probe = createSocket('udp4')
  probe.bind(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  probe.close()
  return port
}

test('a talker in Mumble shows on the clock, and the clock is cleared after the talk', async (t) => {
  const broker = aedes.createBroker()
  const server = createServer(broker.handle)
  server.listen(0)
  await once(server, 'listening')
  const url = `mqtt://127.0.0.1:${server.address().port}`
  t.after(() => {
    server.close()
    broker.close()
  })

  const port = await freeUdpPort()
  const dir = mkdtempSync(join(tmpdir(), 'desk-agent-mumble-'))
  const configFile = join(dir, 'config.json')
  writeFileSync(configFile, JSON.stringify({
    tickSeconds: 0.2,
    mqtt: { url },
    s14clock: { topic: TOPIC },
    keyboard: { enabled: false },
    quota: { enabled: false, file: join(dir, 'limits.json') },
    calendar: { enabled: false },
    mumble: { port, lingerSeconds: 0.3 },
  }))

  const watcher = await mqtt.connectAsync(url)
  const messages = []
  watcher.on('message', (topic, payload) => messages.push({ topic, payload: payload.toString(), atMs: Date.now() }))
  await watcher.subscribeAsync(`${TOPIC}/#`)

  const agent = spawn(process.execPath, [join(ROOT, 'bin', 'desk-agent.mjs')], {
    env: { ...process.env, DESK_AGENT_CONFIG: configFile },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let stderr = ''
  agent.stderr.on('data', (d) => { stderr += d })
  const plugin = createSocket('udp4')
  t.after(async () => {
    agent.kill()
    plugin.close()
    await watcher.endAsync()
  })
  const say = (talkers) => plugin.send(JSON.stringify({ v: 1, talkers }), port, '127.0.0.1')

  // The agent needs one tick with a connected broker before it can send.
  // Send the list again (as the heartbeat of the plugin does) until the name shows.
  const beat = setInterval(() => say(['Asher Elias']), 100)
  t.after(() => clearInterval(beat))
  const shown = await waitFor(messages, (m) => m.topic === `${TOPIC}/show`)
  clearInterval(beat)
  assert.deepEqual(JSON.parse(shown.payload), { text: 'ASHER ELIAS', duration: 30, transition: 'none' })

  // A second talker: the new text comes without a wait for the tick.
  const sentAt = Date.now()
  say(['The Mittani', 'Asher Elias'])
  const two = await waitFor(messages, (m) => m.topic === `${TOPIC}/show` && m.payload.includes('MITTAN'))
  assert.equal(JSON.parse(two.payload).text, 'THE MITTANI + ASHER ELIA')
  assert.ok(two.atMs - sentAt < 150, `the name came after ${two.atMs - sentAt} ms`)

  // Nobody talks: after lingerSeconds the clock is cleared.
  say([])
  await waitFor(messages, (m) => m.topic === `${TOPIC}/clear`)
  assert.match(stderr, /mumble: listening for talkers/)
})
