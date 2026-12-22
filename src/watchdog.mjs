// Finds stalls and stuck ticks. Pure; bin/desk-agent.mjs does the timers and the log.
//
// A stall: a timer that should run each everySeconds ran stallSeconds or more
// late. Two clocks are compared. The wall clock (Date.now) continues while the
// Mac sleeps. The monotonic clock (performance.now) can stop during sleep.
// Thus a large wall gap with a small monotonic gap is sleep, not a hang. The
// log gives both values, so you can see which one it was.
//
// A stuck tick: one tick of the main loop runs tickSeconds or more (for
// example, a child process or an HTTP request that does not end). The event
// loop is then not blocked, but the clock gets no updates. It is logged once
// for each tick.

export const stallOf = ({ everySeconds, stallSeconds }) => (before, now) => {
  const wallMs = now.wallMs - before.wallMs - everySeconds * 1000
  const monoMs = now.monoMs - before.monoMs - everySeconds * 1000
  return Math.max(wallMs, monoMs) >= stallSeconds * 1000
    ? { wallSeconds: Math.round(wallMs / 1000), monoSeconds: Math.round(monoMs / 1000), sleep: monoMs < stallSeconds * 1000 }
    : undefined
}

export const stallText = ({ wallSeconds, monoSeconds, sleep }) =>
  sleep
    ? `watchdog: the Mac probably slept (wall clock ${wallSeconds} s late, monotonic clock ${monoSeconds} s late)`
    : `watchdog: event loop blocked (wall clock ${wallSeconds} s late, monotonic clock ${monoSeconds} s late)`

// -> seconds that the tick has run, when it is stuck and not reported yet
export const stuckTickSeconds = ({ tickSeconds }) => ({ startedMs, reported }, nowMs) =>
  startedMs === undefined || reported || nowMs - startedMs < tickSeconds * 1000
    ? undefined
    : Math.round((nowMs - startedMs) / 1000)

export const exitText = (code) => `exit: code ${code}`
export const signalText = (signal) => `exit: got ${signal}; stopping`
