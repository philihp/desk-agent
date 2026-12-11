// Decides what the S14Clock shows. Pure: (state, inputs) -> { state, actions }.
//
// Priority:
//   1. Calendar countdown, while an event starts in 30 minutes or less.
//      It stays until the event starts. The text changes each minute.
//      If you push the clock button (or press Clear in Home Assistant)
//      during a countdown, that event is dismissed.
//   2. A quota error (QUOTA ERR Q1 to Q5). It stays on the clock while the
//      error continues, because the gauges then show old values. If you
//      clear it, or another message ends, it comes back. A message from
//      another program that replaces it is not replaced; the error comes
//      back when that message ends. When the error stops, the clock is cleared.
//   3. A message from another program (the Message entity in Home Assistant,
//      or <base>/show). The agent does not replace it.
//   4. Quota bar, while the quota changed by at least one bar step in the
//      last quota.activeMinutes, or while you use the Claude desktop app
//      (in front, with keyboard or mouse input; see activity/claude-app.mjs)
//      and for quota.activeMinutes after that. A countdown, a quota error or a
//      message replaces it. While the end
//      moves later, the bar is sent again once each QUOTA_REFRESH_MS with
//      the new duration. Each change sends the new bar and starts
//      the time again. Then the clock shows the time by itself, because the
//      bar is sent with the time that remains as its duration.
//      The first value after a start is not a change.
//
// Actions:
//   { type: 'show',  text, duration, transition? } -> <base>/show
//   { type: 'quota', fiveHour, weekly, duration } -> <base>/quota
//   { type: 'clear' }                      -> <base>/clear

import { isNil, includes, append, takeLast, all, isEmpty } from 'ramda'
import { warningFor } from './calendar/countdown.mjs'
import { quotaUsed, quotaGauges, quotaKey } from './quota/limits.mjs'

export const initialState = Object.freeze({
  mode: undefined,      // 'calendar' | 'error' | 'quota' | undefined
  shownText: undefined, // last countdown text sent
  eventKey: undefined,  // event of the countdown on the clock
  calendarAt: undefined, // ms when the countdown started on the clock
  dismissed: [],        // event keys you dismissed
  quotaKey: undefined,  // bar steps last seen
  quotaChangedAt: undefined, // ms of the last change of the bar steps
  quotaSentKey: undefined, // bar steps on the clock, sent by us
  quotaActiveAt: undefined, // ms when the Claude app was last in use
  quotaSentUntil: undefined, // ms when the bar on the clock ends by itself
  quotaCleared: false,  // you cleared the bar; no refresh until the next change
  messageOn: false,     // the clock reports a message text
  errorCode: undefined, // current quota error code
  errorShownAt: undefined, // ms when the error was last sent to the clock
})

// A quota source error (QUOTA_ERRORS in quota/usage-api.mjs) stays on the
// clock (duration 0) while it continues. The countdown has priority.
export const QUOTA_REFRESH_MS = 60000

export const errorText = (code) => `QUOTA ERR ${code}`

const errorOn = (state) => state.mode === 'error'

// -> { state, actions, shown }; shown is true while the error owns the screen,
// also while it waits for a message from another program to end.
const errorStep = (code, nowMs) => ({ state, actions }) =>
  !code
    ? {
        state: { ...state, mode: errorOn(state) ? undefined : state.mode, errorCode: undefined, errorShownAt: undefined },
        actions: errorOn(state) ? [...actions, { type: 'clear' }] : actions,
        shown: false,
      }
    : errorOn(state) && state.errorCode === code
      ? { state, actions, shown: true }
      : state.messageOn && !errorOn(state)
        ? { state: { ...state, errorCode: code }, actions, shown: true }
        : {
            state: { ...state, mode: 'error', errorCode: code, errorShownAt: nowMs, quotaSentKey: undefined, quotaSentUntil: undefined },
            actions: [...actions, { type: 'show', text: errorText(code), duration: 0 }],
            shown: true,
          }

// Each new countdown text (once a minute) comes in with a transition, to catch the eye.
const calendarStep = (nowMs, transition) => (state, warning) =>
  state.mode === 'calendar' && state.shownText === warning.text && state.eventKey === warning.key
    ? { state, actions: [] }
    : {
        state: {
          ...state,
          mode: 'calendar',
          shownText: warning.text,
          eventKey: warning.key,
          quotaSentKey: undefined, // the countdown replaces the bar
          calendarAt: state.mode === 'calendar' && state.eventKey === warning.key ? state.calendarAt : nowMs,
        },
        actions: [{ type: 'show', text: warning.text, duration: 0, ...(transition ? { transition } : {}) }],
      }

const endCalendar = (state) =>
  state.mode === 'calendar'
    ? {
        state: { ...state, mode: undefined, shownText: undefined, eventKey: undefined, calendarAt: undefined },
        actions: [{ type: 'clear' }],
      }
    : { state, actions: [] }

// Remember the bar steps and the time of their last change.
const trackQuota = ({ enabled, limits }, nowMs, claudeActive) => (state) => {
  const used = quotaUsed(limits, nowMs)
  const key = quotaKey(quotaGauges(limits, nowMs))
  const known = enabled && !all(isNil, [used.fiveHour, used.weekly])
  const changed = known && !isNil(state.quotaKey) && key !== state.quotaKey
  return known
    ? {
        ...state,
        quotaKey: key,
        quotaChangedAt: changed ? nowMs : state.quotaChangedAt,
        quotaActiveAt: claudeActive ? nowMs : state.quotaActiveAt,
        quotaCleared: changed ? false : state.quotaCleared,
      }
    : state
}

// Time left of the bar: activeMinutes after the last change or the last use of the app.
const activeMsLeft = (state, activeMinutes, nowMs) => {
  const last = Math.max(state.quotaChangedAt ?? -Infinity, state.quotaActiveAt ?? -Infinity)
  return Number.isFinite(last) ? last + activeMinutes * 60000 - nowMs : 0
}

const quotaStep = (config, nowMs) => ({ state, actions }) => {
  const leftMs = activeMsLeft(state, config.activeMinutes, nowMs)
  if (leftMs <= 0) {
    return {
      state: { ...state, mode: state.mode === 'quota' ? undefined : state.mode, quotaSentKey: undefined, quotaSentUntil: undefined },
      actions,
    }
  }
  const endMs = nowMs + leftMs
  const fresh = state.quotaKey === state.quotaSentKey
  const longer = !state.quotaCleared && !isNil(state.quotaSentUntil) && endMs - state.quotaSentUntil >= QUOTA_REFRESH_MS
  return state.messageOn || (fresh && !longer)
    ? { state, actions }
    : {
        state: { ...state, mode: 'quota', quotaSentKey: state.quotaKey, quotaSentUntil: endMs },
        actions: [
          ...actions,
          { type: 'quota', ...quotaGauges(config.limits, nowMs), duration: Math.ceil(leftMs / 1000) },
        ],
      }
}

// inputs: { nowMs, events, limits, quotaError?, claudeActive?, calendar: { enabled, warnMinutes }, quota: { enabled, activeMinutes } }
export const decide = (before, inputs) => {
  const state = trackQuota({ ...inputs.quota, limits: inputs.limits }, inputs.nowMs, inputs.claudeActive)(before)
  const warning = inputs.calendar.enabled ? warningFor(inputs.calendar.warnMinutes, inputs.calendar.calendars)(inputs.events, inputs.nowMs) : undefined
  const active = warning && !includes(warning.key, state.dismissed)
  if (active) return calendarStep(inputs.nowMs, inputs.calendar.transition)(state, warning)
  const afterCalendar = endCalendar(state)
  // A quota error replaces the gauges: while it continues, their values are old.
  const { shown, ...afterError } = errorStep(inputs.quotaError, inputs.nowMs)(afterCalendar)
  if (shown) return afterError
  return inputs.quota.enabled
    ? quotaStep({ ...inputs.quota, limits: inputs.limits }, inputs.nowMs)(afterError)
    : afterError
}

// The clock reports its message text (<base>/message). The text is empty
// while the clock shows the time or the bar. A text replaces the bar, so the
// bar is sent again after the message ends, if the quota is still active.
// If our error is no longer the text (you cleared it, or another message
// replaced it), the error is sent again when the clock is free. A report in
// the first GRACE_MS after we sent the error can be an old one: it does not count.
const errorGone = (state, text, nowMs) =>
  errorOn(state) && text !== errorText(state.errorCode) && !(nowMs - state.errorShownAt < GRACE_MS)

export const onMessage = (state, text, nowMs) => ({
  ...state,
  ...(isEmpty(text) ? { messageOn: false } : { messageOn: true, quotaSentKey: undefined }),
  ...(errorGone(state, text, nowMs) ? { mode: undefined } : {}),
})

// The clock reports its "override" sensor. OFF during our countdown means
// that you cleared it on the clock or in Home Assistant: dismiss that event.
// An OFF in the first GRACE_MS of a countdown can be the end of an older
// quota bar that was still on its way, so it does not count.
export const GRACE_MS = 5000

// OFF while our bar still had time left means that you cleared the bar:
// it stays off until the quota changes, even while you use the app.
const clearedBar = (state, nowMs) =>
  state.mode === 'quota' && !isNil(state.quotaSentUntil) && nowMs < state.quotaSentUntil - GRACE_MS

export const onOverride = (state, isOn, nowMs) =>
  !isOn && clearedBar(state, nowMs)
    ? { ...state, quotaCleared: true }
    : !isOn && state.mode === 'calendar' && nowMs - state.calendarAt >= GRACE_MS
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
export const onReconnect = (state) => ({ ...state, shownText: undefined, quotaSentKey: undefined, mode: errorOn(state) ? undefined : state.mode })
