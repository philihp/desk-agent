// Is the Claude desktop app in use? It is in front, and you used the
// keyboard or the mouse a short time ago. macOS only; no extra permission.
//
//   front app:  lsappinfo front            -> "ASN:0x0-0x22022:"
//               lsappinfo info -only bundleid ASN:...
//                 [ NULL ]  ASN:0x0-0x22022: (in front)
//                     bundleID="com.googlecode.iterm2"
//               lsappinfo info -only name ASN:...
//                 "iTerm2" ASN:0x0-0x22022: (in front)
//                     bundleID=[ NULL ]
//   (output seen on macOS, 2026-12-10)
//   idle time:  ioreg -c IOHIDSystem -d 4  -> ... "HIDIdleTime" = 1234567890 ...  (nanoseconds)

import { execFile } from 'node:child_process'
import { match, nth, pipe, trim, isNil, includes, any } from 'ramda'

// ---------- pure ----------

// Bundle ID from `lsappinfo info -only bundleid`, or undefined.
export const bundleIdFrom = (text) => {
  const m = /bundleID\s*=\s*"([^"]*)"/.exec(text ?? '')
  return m ? m[1] : undefined
}

// App name from `lsappinfo info -only name`: the quoted text before the ASN.
export const appNameFrom = (text) => {
  const m = /^\s*"([^"]*)"\s+ASN:/m.exec(text ?? '')
  return m ? m[1] : undefined
}

// ASN of the front app from `lsappinfo front`, or undefined.
export const frontAsn = pipe((text) => text ?? '', trim, match(/^ASN:[0-9a-fA-Fx-]+:?/), nth(0))

// Seconds since the last keyboard or mouse input, from ioreg output, or undefined.
export const idleSecondsFrom = (text) => {
  const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(text ?? '')
  return m ? Number(m[1]) / 1e9 : undefined
}

// { bundleId, name, idleSeconds } -> true while the Claude app is in use.
export const claudeInUse = ({ bundleIds, names, idleSeconds: maxIdle }) => ({ bundleId, name, idleSeconds }) =>
  !isNil(idleSeconds) &&
  idleSeconds <= maxIdle &&
  any((ok) => ok, [includes(bundleId, bundleIds ?? []), includes(name, names ?? [])])

// ---------- I/O ----------

const run = (file, args) =>
  new Promise((resolve) =>
    execFile(file, args, { timeout: 3000 }, (error, stdout) => resolve(error ? undefined : stdout)),
  )

// -> { bundleId, name, idleSeconds }; a field is undefined when its command fails.
export const readActivity = async () => {
  const asn = frontAsn(await run('/usr/bin/lsappinfo', ['front']))
  const [ids, names, hid] = await Promise.all([
    asn ? run('/usr/bin/lsappinfo', ['info', '-only', 'bundleid', asn]) : undefined,
    asn ? run('/usr/bin/lsappinfo', ['info', '-only', 'name', asn]) : undefined,
    run('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4']),
  ])
  return {
    bundleId: bundleIdFrom(ids),
    name: appNameFrom(names),
    idleSeconds: idleSecondsFrom(hid),
  }
}
