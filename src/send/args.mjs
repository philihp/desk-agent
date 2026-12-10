// `desk-agent send ...`: command line -> one planner action. Pure functions only.
// bin/desk-agent.mjs sends the action with the same MQTT messages as the agent.

import { pipe, splitEvery, fromPairs, map, over, lensIndex, replace, isNil, reject, has, cond, propEq, T, always } from 'ramda'
import { quotaGauges } from '../quota/limits.mjs'

export const TRANSITIONS = ['none', 'shutter', 'shift', 'drip', 'flip', 'flash', 'spin']

const fail = (message) => { throw new Error(message) }

// ["--five-hour", "40", "--weekly", "70"] -> { 'five-hour': '40', weekly: '70' }
export const parseFlags = pipe(splitEvery(2), map(over(lensIndex(0), replace(/^--/, ''))), fromPairs)

const number = (flags, name) => {
  if (!has(name, flags)) return undefined
  const v = Number(flags[name])
  return Number.isFinite(v) ? v : fail(`--${name} must be a number`)
}

// --resets-at UNIX_SECONDS or --resets-in MINUTES -> Unix seconds, or undefined.
const resetsAt = (flags, nowMs) => {
  const at = number(flags, 'resets-at')
  const inMinutes = number(flags, 'resets-in')
  return !isNil(at) ? Math.round(at) : !isNil(inMinutes) ? Math.round(nowMs / 1000 + inMinutes * 60) : undefined
}

// Values from the flags; without --five-hour and --weekly, the current gauges.
export const quotaAction = (flags, { nowMs, limits }) => {
  const fromFlags = reject(isNil, {
    fiveHour: number(flags, 'five-hour'),
    weekly: number(flags, 'weekly'),
    fiveHourResetsAt: resetsAt(flags, nowMs),
  })
  const values = has('fiveHour', fromFlags) || has('weekly', fromFlags) ? fromFlags : { ...quotaGauges(limits, nowMs), ...fromFlags }
  return reject(isNil, { type: 'quota', ...values, duration: number(flags, 'duration') })
}

const transition = (flags) =>
  isNil(flags.transition) || TRANSITIONS.includes(flags.transition)
    ? flags.transition
    : fail(`--transition must be one of ${TRANSITIONS.join(', ')}`)

export const showAction = (text, flags) =>
  text
    ? reject(isNil, { type: 'show', text, duration: number(flags, 'duration'), transition: transition(flags) })
    : fail('show needs a message')

// argv after "send" -> action. context: { nowMs, limits } (limits from the quota file).
export const sendAction = ([command, ...rest], context) =>
  cond([
    [propEq('quota', 'command'), () => quotaAction(parseFlags(rest), context)],
    [propEq('show', 'command'), () => showAction(rest[0], parseFlags(rest.slice(1)))],
    [propEq('clear', 'command'), always({ type: 'clear' })],
    [T, () => fail(`unknown command: ${command ?? '(none)'}`)],
  ])({ command })

export const sendUsage = always(`usage:
  desk-agent send quota [--five-hour PCT] [--weekly PCT] [--resets-in MINUTES | --resets-at UNIX_SECONDS] [--duration SECONDS]
      Without --five-hour and --weekly: the current gauges from the quota file.
      --resets-in and --resets-at set the end of the 5-hour window (the box in the middle).
  desk-agent send show "MESSAGE" [--duration SECONDS] [--transition ${TRANSITIONS.join('|')}]
  desk-agent send clear

The MQTT broker, user, password and clock topic come from the desk-agent config file.`)
