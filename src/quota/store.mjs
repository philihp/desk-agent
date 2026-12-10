// Reads and writes the last known usage limits. I/O only.
// The status line hook writes the file; the agent reads it.

import { readFileSync, writeFileSync, renameSync, mkdirSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

export const readLimits = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return {}
  }
}

// When the file was last written (ms), or undefined when there is no file.
export const limitsWrittenMs = (path) => {
  try {
    return statSync(path).mtimeMs
  } catch {
    return undefined
  }
}

// Write to a temporary file, then rename, so a reader never sees half a file.
export const writeLimits = (path, limits) => {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(limits)}\n`)
  renameSync(tmp, path)
}
