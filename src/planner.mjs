// Decides what the S14Clock shows. Pure: (state, inputs) -> { state, actions }.
//
// Priority:
//   0. The names of the users who talk in Mumble (inputs.mumble, onTalkers).
//      While a user talks, the clock shows the names (newest first). The
//      name stays for mumble.lingerSeconds after the last user stops, so a
//      short pause does not make the clock flicker. Then the agent sends
//      again what the rules below put on the clock (countdown, quota error
//      or bar), or clears the clock. While a name is on the clock, the rules
//      below continue to run, but their messages are not sent.
//      The text is sent with duration mumble.showSeconds and sent again
//      before that time ends: if the agent stops, the clock removes the name
//      by itself. If no datagram comes for mumble.staleSeconds (Mumble
//      stopped), the names are dropped.
//   1. Calendar countdown, while an event starts in 30 minutes or less.
//      The text changes each minute. Each new text is sent with
//      duration calendar.showSeconds (30): the clock removes it by itself
//      after that time and shows the time again. For the remainder of the
//      minute, the agent sends what the clock otherwise shows (a quota error
//      or the bar, by the rules below). showSeconds 0 keeps the countdown
//      on the clock until the event starts.
//      If you push the clock button (or press Clear in Home Assistant)
//      during a countdown, that event is snoozed for half of the time that
//      remains until it starts: a dismiss at 26 minutes before brings the
//      countdown back at 13 minutes before. Each dismiss halves it again.
//   2. A quota error (a text such as CLAUDE TOKEN EXPIRED). It stays on the clock while the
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

import { isNil, append, takeLast, all, isEmpty, any } from 'ramda'
import { talkText } from './mumble/talkers.mjs'
import { warningFor } from './calendar/countdown.mjs'
import { quotaUsed, quotaGauges, quotaKey } from './quota/limits.mjs'

export const initialState = Object.freeze({
  mode: undefined,      // 'calendar' | 'error' | 'quota' | undefined
  shownText: undefined, // last countdown text sent
  eventKey: undefined,  // event of the countdown on the clock
  calendarAt: undefined, // ms when the countdown text was last sent
  calendarUntil: undefined, // ms when the clock removes the countdown text; undefined = it stays
  eventStartMs: undefined, // start of the event of the countdown on the clock
  dismissed: [],        // { key, untilMs }: events you snoozed, and until when
  quotaKey: undefined,  // bar steps last seen
  quotaChangedAt: undefined, // ms of the last change of the bar steps
  quotaSentKey: undefined, // bar steps on the clock, sent by us
  quotaActiveAt: undefined, // ms when the Claude app was last in use
  quotaSentUntil: undefined, // ms when the bar on the clock ends by itself
  quotaCleared: false,  // you cleared the bar; no refresh until the next change
  messageOn: false,     // the clock reports a message text
  errorText: undefined, // current quota error text
  errorShownAt: undefined, // ms when the error was last sent to the clock
  talkNames: [],        // users who talk in Mumble, newest first (last datagram)
  talkAt: undefined,    // ms of the last datagram from Mumble
  talkEmptyAt: undefined, // ms when the list of talkers became empty
  talkText: undefined,  // names on the clock, sent by us; undefined = none
  talkSentAt: undefined, // ms when talkText was last sent
  talkEndedAt: undefined, // ms when we took the names off the clock
})

// A quota source error stays on the clock (duration 0) while it continues.
// inputs.quotaError is its clock text (quotaErrorText in quota/usage-api.mjs).
// The countdown has priority.
export const QUOTA_REFRESH_MS = 60000

const errorOn = (state) => state.mode === 'error'

// -> { state, actions, shown }; shown is true while the error owns the screen,
// also while it waits for a message from another program to end.
const errorStep = (text, nowMs) => ({ state, actions }) =>
  !text
    ? {
        state: { ...state, mode: errorOn(state) ? undefined : state.mode, errorText: undefined, errorShownAt: undefined },
        actions: errorOn(state) ? [...actions, { type: 'clear' }] : actions,
        shown: false,
      }
    : errorOn(state) && state.errorText === text
      ? { state, actions, shown: true }
      : state.messageOn && !errorOn(state)
        ? { state: { ...state, errorText: text }, actions, shown: true }
        : {
            state: { ...state, mode: 'error', errorText: text, errorShownAt: nowMs, quotaSentKey: undefined, quotaSentUntil: undefined },
            actions: [...actions, { type: 'show', text, duration: 0 }],
            shown: true,
          }

// True while the countdown text is on the clock. With a duration, the clock
// removes the text by itself at calendarUntil.
const calendarOnScreen = (nowMs) => (state) =>
  state.mode === 'calendar' && (isNil(state.calendarUntil) || nowMs < state.calendarUntil)

// Each new countdown text (once a minute) comes in with a transition, to catch
// the eye, for showSeconds. After that, the same text is not sent again: the
// countdown gives the screen back (mode undefined) until the next text.
const calendarStep = (nowMs, { transition, showSeconds = 0 }) => (state, warning) =>
  state.shownText === warning.text && state.eventKey === warning.key
    ? { state: calendarOnScreen(nowMs)(state) ? state : { ...state, mode: state.mode === 'calendar' ? undefined : state.mode }, actions: [] }
    : {
        state: {
          ...state,
          mode: 'calendar',
          shownText: warning.text,
          eventKey: warning.key,
          eventStartMs: warning.startMs,
          quotaSentKey: undefined, // the countdown replaces the bar
          quotaSentUntil: undefined,
          calendarAt: nowMs, // GRACE_MS starts again for each text: it can replace a bar that ends now
          calendarUntil: showSeconds > 0 ? nowMs + showSeconds * 1000 : undefined,
        },
        actions: [{ type: 'show', text: warning.text, duration: showSeconds, ...(transition ? { transition } : {}) }],
      }

const noCalendar = { mode: undefined, shownText: undefined, eventKey: undefined, eventStartMs: undefined, calendarAt: undefined, calendarUntil: undefined }

// Clear only while the countdown text is on the clock: after its duration,
// the clock shows something else, and a clear would remove that.
const endCalendar = (nowMs) => (state) =>
  isNil(state.eventKey)
    ? { state, actions: [] }
    : {
        state: { ...state, ...noCalendar, mode: state.mode === 'calendar' ? undefined : state.mode },
        actions: calendarOnScreen(nowMs)(state) ? [{ type: 'clear' }] : [],
      }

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

// A dismiss snoozes the event for half of the time that remains until it starts.
export const snoozeUntil = (startMs, nowMs) => nowMs + Math.max(startMs - nowMs, 0) / 2

const snoozed = (dismissed, key, nowMs) =>
  any((entry) => entry.key === key && nowMs < entry.untilMs, dismissed)

// What the clock shows when nobody talks (rules 1 to 4).
const screen = (before, inputs) => {
  const state = trackQuota({ ...inputs.quota, limits: inputs.limits }, inputs.nowMs, inputs.claudeActive)(before)
  const warning = inputs.calendar.enabled ? warningFor(inputs.calendar.warnMinutes, inputs.calendar.calendars)(inputs.events, inputs.nowMs) : undefined
  const active = warning && !snoozed(state.dismissed, warning.key, inputs.nowMs)
  const afterCalendar = active ? calendarStep(inputs.nowMs, inputs.calendar)(state, warning) : endCalendar(inputs.nowMs)(state)
  if (calendarOnScreen(inputs.nowMs)(afterCalendar.state)) return afterCalendar
  // A quota error replaces the gauges: while it continues, their values are old.
  const { shown, ...afterError } = errorStep(inputs.quotaError, inputs.nowMs)(afterCalendar)
  if (shown) return afterError
  return inputs.quota.enabled
    ? quotaStep({ ...inputs.quota, limits: inputs.limits }, inputs.nowMs)(afterError)
    : afterError
}

// ---- Mumble talkers (rule 0) ----

// A datagram from Mumble: the full list of the users who talk, newest first.
export const onTalkers = (state, names, nowMs) => ({
  ...state,
  talkNames: names,
  talkAt: nowMs,
  talkEmptyAt: isEmpty(names) ? state.talkEmptyAt ?? nowMs : undefined,
})

// The names to show now; '' = nobody. Old names (no datagram for staleSeconds) do not count.
const talkNow = (state, nowMs, config) =>
  config?.enabled && !isNil(state.talkAt) && nowMs - state.talkAt <= config.staleSeconds * 1000
    ? talkText(state.talkNames)
    : ''

// Send the same names again this long before the clock removes them.
const talkResendMs = (showSeconds) => showSeconds * 1000 - Math.min(10000, showSeconds * 500)

// -> { state, actions, on, ended }
//   on: the names own the clock after this step.
//   ended: this step took the names off; the caller sends the other screen again.
const talkStep = (config, nowMs) => (state) => {
  const text = talkNow(state, nowMs, config)
  const on = !isNil(state.talkText)
  if (!isEmpty(text)) {
    const due = on && config.showSeconds > 0 && nowMs - state.talkSentAt >= talkResendMs(config.showSeconds)
    return text === state.talkText && !due
      ? { state, actions: [], on: true, ended: false }
      : {
          state: { ...state, talkText: text, talkSentAt: nowMs },
          actions: [{ type: 'show', text, duration: config.showSeconds, transition: 'none' }],
          on: true,
          ended: false,
        }
  }
  if (!on) return { state, actions: [], on: false, ended: false }
  const lingerMs = (config?.lingerSeconds ?? 0) * 1000
  return nowMs - (state.talkEmptyAt ?? state.talkAt ?? 0) >= lingerMs
    ? { state: { ...state, talkText: undefined, talkSentAt: undefined, talkEndedAt: nowMs }, actions: [], on: false, ended: true }
    : { state, actions: [], on: true, ended: false }
}

// The names replaced the screen of the rules 1 to 4. Make those rules send
// their screen again. A bar that you cleared stays off.
const forResend = (state) => ({
  ...state,
  quotaSentKey: state.quotaCleared ? state.quotaSentKey : undefined,
  mode: errorOn(state) ? undefined : state.mode,
})

// The countdown text for the time that remains of its showSeconds, without a transition.
const countdownAgain = (nowMs) => (state) =>
  calendarOnScreen(nowMs)(state)
    ? [{ type: 'show', text: state.shownText, duration: isNil(state.calendarUntil) ? 0 : Math.ceil((state.calendarUntil - nowMs) / 1000) }]
    : []

// After the names: the screen of the rules 1 to 4, or a clear when they show nothing.
const afterTalk = (state, inputs) => {
  const restored = screen(forResend(state), inputs)
  const again = isEmpty(restored.actions) ? countdownAgain(inputs.nowMs)(restored.state) : restored.actions
  return { state: restored.state, actions: isEmpty(again) ? [{ type: 'clear' }] : again }
}

// inputs: { nowMs, events, limits, quotaError?, claudeActive?, calendar: { enabled, warnMinutes },
//           quota: { enabled, activeMinutes }, mumble?: { enabled, lingerSeconds, staleSeconds, showSeconds } }
export const decide = (before, inputs) => {
  const talk = talkStep(inputs.mumble, inputs.nowMs)(before)
  if (talk.ended) return afterTalk(talk.state, inputs)
  const next = screen(talk.state, inputs)
  return talk.on ? { state: next.state, actions: talk.actions } : next
}

// While the names are on the clock, and for GRACE_MS after that, the reports
// of the clock (message text, override) are about our own names and about
// the screen that we sent again. They are not a message of another program
// and not a dismissal.
const talkBusy = (state, nowMs) => !isNil(state.talkText) || nowMs - (state.talkEndedAt ?? -Infinity) < GRACE_MS

// The clock reports its message text (<base>/message). The text is empty
// while the clock shows the time or the bar. A text replaces the bar, so the
// bar is sent again after the message ends, if the quota is still active.
// If our error is no longer the text (you cleared it, or another message
// replaced it), the error is sent again when the clock is free. A report in
// the first GRACE_MS after we sent the error can be an old one: it does not count.
const errorGone = (state, text, nowMs) =>
  errorOn(state) && text !== state.errorText && !(nowMs - state.errorShownAt < GRACE_MS)

// Our own countdown text is not a message from another program.
const ownCountdown = (state, text) => !isNil(state.shownText) && text === state.shownText

export const onMessage = (state, text, nowMs) => talkBusy(state, nowMs) && !isEmpty(text) ? state : ({
  ...state,
  ...(isEmpty(text) || ownCountdown(state, text) ? { messageOn: false } : { messageOn: true, quotaSentKey: undefined }),
  ...(errorGone(state, text, nowMs) ? { mode: undefined } : {}),
})

// The clock reports its "override" sensor. OFF during our countdown means
// that you cleared it on the clock or in Home Assistant: snooze that event
// (see snoozeUntil).
// An OFF in the first GRACE_MS of a countdown can be the end of an older
// quota bar that was still on its way, so it does not count. An OFF in the
// last GRACE_MS before calendarUntil is the natural end of the countdown
// text (the clock removes it after its duration), so it does not count.
export const GRACE_MS = 5000

// OFF while our bar still had time left means that you cleared the bar:
// it stays off until the quota changes, even while you use the app.
const clearedBar = (state, nowMs) =>
  state.mode === 'quota' && !isNil(state.quotaSentUntil) && nowMs < state.quotaSentUntil - GRACE_MS

export const onOverride = (state, isOn, nowMs) =>
  talkBusy(state, nowMs)
    ? state
    : !isOn && clearedBar(state, nowMs)
    ? { ...state, quotaCleared: true }
    : !isOn && state.mode === 'calendar' && nowMs - state.calendarAt >= GRACE_MS &&
        (isNil(state.calendarUntil) || nowMs < state.calendarUntil - GRACE_MS)
    ? {
        ...state,
        ...noCalendar,
        dismissed: takeLast(50, append({ key: state.eventKey, untilMs: snoozeUntil(state.eventStartMs ?? nowMs, nowMs) }, state.dismissed)),
      }
    : state

// After a reconnect, send the current screen again.
export const onReconnect = (state) => ({ ...state, talkText: undefined, shownText: undefined, quotaSentKey: undefined, mode: errorOn(state) ? undefined : state.mode })
