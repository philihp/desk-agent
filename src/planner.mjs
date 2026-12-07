// Decides what the S14Clock shows. Pure: (state, inputs) -> { state, actions }.
//
// Priority:
//   1. Calendar countdown, while an event starts in 30 minutes or less.
//      It stays until the event starts. The text changes each minute.
//      If you push the clock button (or press Clear in Home Assistant)
//      during a countdown, that event is dismissed.
//   2. Quota bar, for quota.showSeconds, when the bar changes by at least
//      one step, and again every quota.everyMinutes.
//
// Actions:
//   { type: 'show',  text, duration }      -> <base>/show
//   { type: 'quota', fiveHour, weekly, duration } -> <base>/quota
//   { type: 'clear' }                      -> <base>/clear

import { isNil, includes, append, takeLast, all } from 'ramda'
import { warningFor } from './calendar/countdown.mjs'
import { quotaRemaining, quotaKey } from './quota/limits.mjs'

export const initialState = Object.freeze({
  mode: undefined,      // 'calendar' | 'quota' | undefined
  shownText: undefined, // last countdown text sent
  eventKey: undefined,  // event of the countdown on the clock
  calendarAt: undefined, // ms when the countdown started on the clock
  dismissed: [],        // event keys you dismissed
  quotaKey: undefined,  // bar steps last sent
  quotaAt: undefined,   // ms of the last bar
})

const calendarStep = (nowMs) => (state, warning) =>
  state.mode === 'calendar' && state.shownText === warning.text && state.eventKey === warning.key
    ? { state, actions: [] }
    : {
        state: {
          ...state,
          mode: 'calendar',
          shownText: warning.text,
          eventKey: warning.key,
          calendarAt: state.mode === 'calendar' && state.eventKey === warning.key ? state.calendarAt : nowMs,
        },
        actions: [{ type: 'show', text: warning.text, duration: 0 }],
      }

const endCalendar = (state) =>
  state.mode === 'calendar'
    ? {
        state: { ...state, mode: undefined, shownText: undefined, eventKey: undefined, calendarAt: undefined },
        actions: [{ type: 'clear' }],
      }
    : { state, actions: [] }

const quotaStep = (config, nowMs) => ({ state, actions }) => {
  const remaining = quotaRemaining(config.limits, nowMs)
  const key = quotaKey(remaining)
  const known = !all(isNil, [remaining.fiveHour, remaining.weekly])
  const changed = key !== state.quotaKey
  const stale = isNil(state.quotaAt) || nowMs - state.quotaAt >= config.everyMinutes * 60000
  return known && (changed || stale)
    ? {
        state: { ...state, mode: 'quota', quotaKey: key, quotaAt: nowMs },
        actions: [...actions, { type: 'quota', ...remaining, duration: config.showSeconds }],
      }
    : { state, actions }
}

// inputs: { nowMs, events, limits, calendar: { enabled, warnMinutes }, quota: { enabled, showSeconds, everyMinutes } }
export const decide = (state, inputs) => {
  const warning = inputs.calendar.enabled ? warningFor(inputs.calendar.warnMinutes)(inputs.events, inputs.nowMs) : undefined
  const active = warning && !includes(warning.key, state.dismissed)
  if (active) return calendarStep(inputs.nowMs)(state, warning)
  const afterCalendar = endCalendar(state)
  return inputs.quota.enabled
    ? quotaStep({ ...inputs.quota, limits: inputs.limits }, inputs.nowMs)(afterCalendar)
    : afterCalendar
}

// The clock reports its "override" sensor. OFF during our countdown means
// that you cleared it on the clock or in Home Assistant: dismiss that event.
// An OFF in the first GRACE_MS of a countdown can be the end of an older
// quota bar that was still on its way, so it does not count.
export const GRACE_MS = 5000

export const onOverride = (state, isOn, nowMs) =>
  !isOn && state.mode === 'calendar' && nowMs - state.calendarAt >= GRACE_MS
    ? {
        ...state,
        mode: undefined,
        shownText: undefined,
        eventKey: undefined,
        calendarAt: undefined,
        dismissed: takeLast(50, append(state.eventKey, state.dismissed)),
      }
    : state

// After a reconnect, send the current screen again.
export const onReconnect = (state) => ({ ...state, shownText: undefined, quotaKey: undefined, quotaAt: undefined })
