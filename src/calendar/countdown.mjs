// Calendar countdown text for the S14Clock. Pure functions only.
//
// Event, as the calendar helper prints it:
//   { id, title, start, end, allDay, calendar, status }
// start and end are ISO 8601 strings. status is the user's answer:
// "accepted", "declined", "tentative", "pending", "none" or "other".

import { pipe, filter, sortBy, head, toUpper, replace, trim, reject, propEq, either, isEmpty, includes } from 'ramda'

export const DISPLAY_WIDTH = 24

// One key per occurrence: recurring events share one id.
export const eventKey = (event) => `${event.id}@${event.start}`

// Upper case printable ASCII only. '~' and '%' are format tokens on the clock.
export const cleanTitle = pipe(
  (title) => title ?? '',
  (title) => title.normalize('NFKD'),
  replace(/[^\x20-\x7e]/g, ''),
  replace(/[~%]/g, ''),
  replace(/\s+/g, ' '),
  trim,
  toUpper,
)

export const minutesUntil = (startMs, nowMs) => Math.ceil((startMs - nowMs) / 60000)

const startMs = (event) => Date.parse(event.start)

// The next event that starts in (0, warnMinutes] minutes, or undefined.
// Keep only events from the named calendars. No names = all calendars.
export const inCalendars = (calendars) => (event) =>
  isEmpty(calendars ?? []) || includes(event.calendar, calendars)

export const nextWarning = (warnMinutes, calendars = []) => (events, nowMs) =>
  pipe(
    filter(inCalendars(calendars)),
    reject(either(propEq(true, 'allDay'), propEq('declined', 'status'))),
    filter((event) => Number.isFinite(startMs(event))),
    filter((event) => startMs(event) > nowMs && startMs(event) - nowMs <= warnMinutes * 60000),
    sortBy((event) => `${String(startMs(event)).padStart(16, '0')} ${event.title ?? ''}`),
    head,
  )(events ?? [])

// "STANDUP IN 12M", cut so that it fits on the display.
export const countdownText = (title, minutes, width = DISPLAY_WIDTH) => {
  const suffix = `IN ${minutes}M`
  const room = width - suffix.length - 1
  const name = cleanTitle(title).slice(0, Math.max(room, 0)).trim()
  return name ? `${name} ${suffix}` : `EVENT ${suffix}`
}

export const warningFor = (warnMinutes, calendars = []) => (events, nowMs) => {
  const event = nextWarning(warnMinutes, calendars)(events, nowMs)
  return event
    ? { key: eventKey(event), startMs: startMs(event), text: countdownText(event.title, minutesUntil(startMs(event), nowMs)) }
    : undefined
}
