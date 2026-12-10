// Reads the events file that the calendar helper writes in watch mode.
//
//   desk-agent-calendar --watch ~/.local/state/desk-agent/events.json
//
// File: { "updatedAt": ISO, "events": [ ... ] }   or   { "updatedAt": ISO, "error": "..." }
// The helper runs as its own LaunchAgent, so macOS gives calendar access to
// the helper itself. (A helper that node starts gets node's access: none.)

import { readFileSync } from 'node:fs'

// The helper writes each minute. Older than this, the file is stale.
export const STALE_MS = 5 * 60000

// Parsed file + now -> { events, error }. Pure.
export const eventsFromFile = (file, nowMs, staleMs = STALE_MS) => {
  const updatedMs = Date.parse(file?.updatedAt)
  if (!Number.isFinite(updatedMs)) return { events: [], error: 'events file has no updatedAt' }
  if (nowMs - updatedMs > staleMs) {
    return { events: [], error: `events file is stale (updated ${file.updatedAt}); is the desk-agent-calendar LaunchAgent running?` }
  }
  if (file.error) return { events: [], error: file.error }
  return Array.isArray(file.events) ? { events: file.events, error: undefined } : { events: [], error: 'events file has no events list' }
}

// I/O: read and parse. A missing or broken file is an error, never a crash.
export const readEventsFile = (path, nowMs) => {
  try {
    return eventsFromFile(JSON.parse(readFileSync(path, 'utf8')), nowMs)
  } catch (error) {
    return { events: [], error: `cannot read ${path}: ${error.code ?? error.message}` }
  }
}
