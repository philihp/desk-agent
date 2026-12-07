// Runs the Swift calendar helper and reads its JSON. I/O only.
//
//   desk-agent-calendar <minutes> [calendar title ...]
// prints the events that start in the next <minutes> as a JSON array.

import { execFile } from 'node:child_process'

export const fetchEvents = ({ helper, warnMinutes, calendars }) =>
  new Promise((resolve, reject) => {
    execFile(helper, [String(warnMinutes + 1), ...calendars], { timeout: 20000, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`${helper}: ${stderr.trim() || error.message}`))
        return
      }
      try {
        resolve(JSON.parse(stdout))
      } catch (parseError) {
        reject(new Error(`${helper}: bad JSON: ${parseError.message}`))
      }
    })
  })
