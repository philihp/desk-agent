// Is the Claude desktop app in use? It is in front, and you used the
// keyboard or the mouse a short time ago. macOS only; no extra permission.
//
//   front app:  lsappinfo front            -> "ASN:0x0-0x1a01a:"
//               lsappinfo info -only bundleid ASN:...
//                                          -> "CFBundleIdentifier"="com.anthropic.claudefordesktop"
//               lsappinfo info -only name ASN:...
//                                          -> "LSDisplayName"="Claude"
//   idle time:  ioreg -c IOHIDSystem -d 4  -> ... "HIDIdleTime" = 1234567890 ...  (nanoseconds)

import { execFile } from 'node:child_process'
import { match, nth, pipe, trim, isNil, includes, any } from 'ramda'

// ---------- pure ----------

// The value of "key"="value" in lsappinfo output, or undefined.
export const lsappinfoValue = (key) => (text) => {
  const m = new RegExp(`"${key}"\\s*=\\s*"([^"]*)"`).exec(text ?? '')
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
    bundleId: lsappinfoValue('CFBundleIdentifier')(ids),
    name: lsappinfoValue('LSDisplayName')(names),
    idleSeconds: idleSecondsFrom(hid),
  }
}
