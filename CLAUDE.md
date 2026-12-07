# CLAUDE.md

Context for Claude when it works on this repository. Read README.md for the user-facing description.

## What this is

The one desktop program on the owner's Mac. It replaced `host/` in `gmmk-philihp-keyboard-firmware` (the owner asked for a new repo). It drives:

- the GMMK Pro keyboard clock over Raw HID (protocol: README.md of the keyboard repo), and
- the S14Clock over MQTT (firmware branch `mqtt-home-assistant` of `~/work/s14clock`, protocol in its `MQTT.md`).

## Design

- `src/planner.mjs` is pure: `decide(state, inputs) -> { state, actions }`, `onOverride`, `onReconnect`. Put every new display rule here and test it in `planner.test.mjs`.
- `bin/desk-agent.mjs` holds the only mutable values (`state`, `events`, `calendarAt`). Keep it thin.
- I/O modules: `keyboard/sync.mjs`, `s14clock/client.mjs`, `calendar/eventkit.mjs`, `quota/store.mjs`, `config.mjs` (`loadConfig`, `mqttPassword`).
- The agent sends nothing while MQTT is offline. After a connect it sends the current screen again.

## Decisions and their reasons

- Quota source: the Claude Code status line JSON (`rate_limits.five_hour/seven_day`, documented). We do not use the undocumented usage API with the Keychain token.
- Values on the clock are percent **remaining** (100 − used). After `resets_at`, a half is 100 %.
- Calendar: macOS Calendar through a Swift EventKit helper, chosen by the owner. The helper has an embedded Info.plist for the privacy text, and an ad-hoc signature.
- Countdown: starts at ≤ 30 minutes (owner's request), changes each minute (`IN 12M`), ends at the start time. Text: upper case ASCII, no `~` or `%` (token characters on the clock), at most 24 characters.
- Choices that the owner did not specify (ask before you change them): the quota bar shows for 20 s on each change of one bar step and every 10 min; the clock button or Clear dismisses the countdown for that event; an OFF in the first 5 s of a countdown does not dismiss it; all-day and declined events are ignored.
- The event key is `id@start`, because recurring events share one id.

## Not tested yet

- The Swift helper: written without a Mac compiler. Check `calendar/build.sh` and the TCC prompt on the Mac. Risk: a helper that the LaunchAgent starts can get a different TCC decision than the same helper started from Terminal.
- node-hid and the keyboard on this code path (the code is the same as the old host program).

## Owner preferences

- Functional, deterministic code. Small pure functions. Ramda functions imported by name. map/filter/reduce, not loops. Built-in Node test runner.
- Docs in ASD-STE100 Simplified Technical English.
- Build for the long term. If you take a short-term approach, say so first.
- Check in at least every 10 minutes during a long task.
