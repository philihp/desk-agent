// UDP listener for the deskagent plugin of Mumble. I/O only.
// Datagrams come from this computer only (the socket is on 127.0.0.1).

import { createSocket } from 'node:dgram'
import { isNil } from 'ramda'
import { parseTalkers } from './talkers.mjs'

export const listenTalkers = ({ port, log, onTalkers }) => {
  const socket = createSocket('udp4')
  socket.on('error', (error) => {
    log(`mumble: ${error.message}; the names of the talkers are off`)
    socket.close()
  })
  socket.on('message', (data) => {
    const names = parseTalkers(data)
    if (!isNil(names)) onTalkers(names)
  })
  socket.on('listening', () => log(`mumble: listening for talkers on 127.0.0.1:${port}`))
  socket.bind(port, '127.0.0.1')
  return { close: () => socket.close() }
}
