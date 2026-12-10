// MQTT connection to the broker, for the S14Clock. I/O only.
// mqtt.js reconnects by itself. The agent sends nothing while it is offline,
// and sends the current screen again after each connect (onConnect).

import mqtt from 'mqtt'
import { actionToMessage, overrideTopic, messageTopic } from './messages.mjs'

export const connectClock = ({ url, username, password, topic, log, onConnect, onOverride, onMessage }) => {
  const client = mqtt.connect(url, {
    username,
    password,
    clientId: `desk-agent-${process.pid}`,
    reconnectPeriod: 5000,
    connectTimeout: 10000,
    queueQoSZero: false,
  })
  client.on('connect', () => {
    log(`mqtt: connected to ${url}`)
    client.subscribe([overrideTopic(topic), messageTopic(topic)])
    onConnect()
  })
  client.on('error', (error) => log(`mqtt: ${error.message}`))
  client.on('message', (t, payload) => {
    if (t === overrideTopic(topic)) onOverride(payload.toString() === 'ON')
    if (t === messageTopic(topic)) onMessage(payload.toString())
  })
  const toMessage = actionToMessage(topic)
  return {
    isConnected: () => client.connected,
    send: (action) => {
      const { topic: t, payload } = toMessage(action)
      client.publish(t, payload, { qos: 1 })
    },
    end: () => client.endAsync(),
  }
}
