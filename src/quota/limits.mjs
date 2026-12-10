// Claude usage limits, as Claude Code gives them to a status line command.
// Pure functions only.
//
// Status line input (only the part we use):
//   { "rate_limits": {
//       "five_hour": { "used_percentage": 34, "resets_at": 1746540000 },
//       "seven_day": { "used_percentage": 12, "resets_at": 1746900000 } } }
// Each window can be absent. resets_at is in Unix seconds.

import { pipe, pathOr, pick, map, filter, mergeRight, isNil, propOr, clamp, reject, join } from 'ramda'

export const WINDOWS = ['five_hour', 'seven_day']

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v)

const toWindow = (raw) =>
  isNumber(raw?.used_percentage)
    ? reject(isNil, { used: clamp(0, 100, raw.used_percentage), resetsAt: isNumber(raw.resets_at) ? raw.resets_at : undefined })
    : undefined

// Status line JSON -> { five_hour?: { used, resetsAt? }, seven_day?: ... }
export const limitsFromStatusline = pipe(
  pathOr({}, ['rate_limits']),
  pick(WINDOWS),
  map(toWindow),
  reject(isNil),
)

// Keep the last known value of a window that the new input does not have.
export const mergeLimits = (previous, next) => mergeRight(previous ?? {}, next ?? {})

// Percent remaining in one window at nowMs. A window past its reset time is full again.
export const remainingIn = (nowMs) => (window) =>
  isNil(window)
    ? undefined
    : isNumber(window.resetsAt) && nowMs >= window.resetsAt * 1000
      ? 100
      : 100 - window.used

// Percent used in one window at nowMs. A window past its reset time is at 0 again.
export const usedIn = (nowMs) => (window) => {
  const remaining = remainingIn(nowMs)(window)
  return isNil(remaining) ? undefined : 100 - remaining
}

// limits -> { fiveHour, weekly } in percent used; undefined when unknown.
// This is what the S14Clock shows: a tachometer that rises as you use Claude.
export const quotaUsed = (limits, nowMs) => ({
  fiveHour: usedIn(nowMs)(propOr(undefined, 'five_hour', limits)),
  weekly: usedIn(nowMs)(propOr(undefined, 'seven_day', limits)),
})

// limits -> { fiveHour, weekly } in percent remaining; undefined when unknown.
export const quotaRemaining = (limits, nowMs) => ({
  fiveHour: remainingIn(nowMs)(propOr(undefined, 'five_hour', limits)),
  weekly: remainingIn(nowMs)(propOr(undefined, 'seven_day', limits)),
})

// What the S14Clock shows for one gauge: a bar of 10 digits x 14 segments,
// and the percent rounded down. A change in either one is worth showing.
export const BAR_STEPS = 140
export const toSteps = (pct) => (isNil(pct) ? -1 : Math.round((clamp(0, 100, pct) * BAR_STEPS) / 100))
export const toShownNumber = (pct) => (isNil(pct) ? -1 : Math.floor(clamp(0, 100, pct)))

const gaugeKey = (pct) => `${toSteps(pct)}:${toShownNumber(pct)}`

export const quotaKey = ({ fiveHour, weekly }) => `${gaugeKey(fiveHour)}/${gaugeKey(weekly)}`

// Short text for the Claude Code status line.
export const statusText = (limits, nowMs) => {
  const { fiveHour, weekly } = quotaRemaining(limits, nowMs)
  const part = (label, pct) => (isNil(pct) ? undefined : `${label} ${Math.round(pct)}% left`)
  return pipe(filter((s) => s !== undefined), join(' · '))([part('5h', fiveHour), part('7d', weekly)])
}
