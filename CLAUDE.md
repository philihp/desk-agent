# CLAUDE.md

Context for Claude when it works on this repository. Read README.md for the user-facing description.

## What this is

The one desktop program on the owner's Mac. It replaced `host/` in `gmmk-philihp-keyboard-firmware` (the owner asked for a new repo). It drives:

- the GMMK Pro keyboard clock over Raw HID (protocol: README.md of the keyboard repo), and
- the S14Clock over MQTT (firmware branch `mqtt-home-assistant` of `~/work/s14clock`, protocol in its `MQTT.md`).

## Design

- `src/planner.mjs` is pure: `decide(state, inputs) -> { state, actions }`, `onOverride`, `onMessage`, `onReconnect`. Put every new display rule here and test it in `planner.test.mjs`.
- `bin/desk-agent.mjs` holds the only mutable values (`state`, `events`, `calendarAt`). Keep it thin.
- `desk-agent send ...` (`src/send/args.mjs`, pure) turns a command line into one planner action and sends it with `actionToMessage`, so it tests the same messages as the agent. The owner chose this over making `s14send` (in the s14clock repo) read the desk-agent config: the clock repo stays independent of desk-agent.
- I/O modules: `keyboard/sync.mjs`, `s14clock/client.mjs`, `calendar/events-file.mjs`, `quota/store.mjs`, `config.mjs` (`loadConfig`, `mqttPassword`).
- The agent sends nothing while MQTT is offline. After a connect it sends the current screen again.

## Decisions and their reasons

- Quota sources: (1) the Claude Code status line JSON (`rate_limits.five_hour/seven_day`, documented), first; (2) the undocumented `api/oauth/usage` endpoint with the Claude Code token from the Keychain (`Claude Code-credentials`), only when `limits.json` is older than 2 min, at most every 3 min. The owner chose (2) because he mostly uses the Claude desktop app, which runs no status line. desk-agent only reads the token; never refresh or write it (rotating refresh tokens would sign Claude Code out). Renewal (owner's request, 2026-12-11): on `Q2` only, desk-agent runs Claude Code one time (`claude -p ... --model haiku --max-turns 1`, in the temporary folder) so that Claude Code renews its own token; at most one attempt each `quota.renew.minHours` (6, owner's choice), with the attempt time written to `renew.json` before the run (survives restarts). No separate desk-agent OAuth sign-in: `claude setup-token` lacks `user:profile` (403 on the usage endpoint), and a sign-in through Claude Code's OAuth client would impersonate Claude Code. Code: `src/quota/renew.mjs`. Endpoint failures show on the clock as `QUOTA ERR Q1..Q5` (owner's request); README.md has the table of what to do. Keep the codes and the README table in step.
- Values on the clock are percent **used** (owner changed this from remaining: "a tachometer"). After `resets_at`, a half is 0 %.
- Calendar: macOS Calendar through DeskAgentCalendar.app, a Swift EventKit agent app (LSUIElement), chosen by the owner. It runs as its own LaunchAgent in `--watch` mode and writes `events.json` each minute; desk-agent filters by `calendar.calendars` in JS. Reason: a helper that node starts gets node's calendar access (TCC attributes it to the responsible process), and that was denied; an app bundle owns its own access.
- Quota bar (owner's request, 2026-12-10): the bar shows for `quota.activeMinutes` (5) after a quota change, and while the Claude desktop app is in use plus `activeMinutes` (owner's request: "show the gauges when claude is in front and taking inputs"; desktop app only, not the website). In use = front app (`lsappinfo`) is Claude and `HIDIdleTime` (ioreg) ≤ `claudeApp.idleSeconds`. Reason: the usage endpoint gives whole percents only, about one each 6 minutes during a chat, so the change rule alone left gaps. While the end moves later, the bar is sent again each `QUOTA_REFRESH_MS` (60 s); the firmware redraws a bar that is already up without a blank frame. A clear on the clock (OFF before `quotaSentUntil`) stops the refresh until the next change. While the app is in use, the endpoint is asked each `usageApi.activeEverySeconds`. It has priority over the time and over a quota error (the error waits until the bar ends), but not over a countdown or a message. The agent knows about a message from `<base>/message`: the firmware publishes the text there, and an empty text during the bar or the time. `<base>/override` is ON for the bar too, so it cannot tell the two apart.
- The bar is sent with `duration` = the time that remains of the active time. The clock ends the bar by itself. The agent never sends `clear` for the bar, so it cannot remove a message of another program.
- Countdown: starts at ≤ 30 minutes (owner's request), changes each minute (`IN 12M`), ends at the start time. Each new text comes in with a built-in transition to catch the eye (owner's request); `calendar.transition`, default `flash` (choice not specified by the owner). Text: upper case ASCII, no `~` or `%` (token characters on the clock), at most 24 characters.
- Choices that the owner did not specify (ask before you change them): a quota change is one bar step (1/126 of a bar), a new 5-hour window end (rounded to the minute) or a change of the shown whole percent; the first quota value after a start is not a change; a window that resets (back to 100 %) is a change; a bar that the owner clears stays off until the next change; the clock button or Clear dismisses the countdown for that event; an OFF in the first 5 s of a countdown does not dismiss it; all-day and declined events are ignored.
- The event key is `id@start`, because recurring events share one id.

## Not tested yet

- DeskAgentCalendar.app: the TCC prompt through `open ... --args --request-access`, and access when launchd starts it. One-shot mode and `--list-calendars` worked on the Mac (run from Terminal).
- node-hid and the keyboard on this code path (the code is the same as the old host program).
- The Claude app check on the Mac: the bundle ID `com.anthropic.claudefordesktop` is not confirmed (the name `Claude` is the fallback). The `lsappinfo` and `ioreg` formats are now from real output on the owner's Mac (`bundleID="..."`, `"Name" ASN:...`, `"HIDIdleTime" = <ns>`). The log line `claude app: in use` confirms it.

## Owner preferences

- Functional, deterministic code. Small pure functions. Ramda functions imported by name. map/filter/reduce, not loops. Built-in Node test runner.
- Docs in ASD-STE100 Simplified Technical English.
- Build for the long term. If you take a short-term approach, say so first.
- Check in at least every 10 minutes during a long task.
