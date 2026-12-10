# desk-agent

desk-agent is one program that runs on the Mac at login. It does these tasks:

- **Keyboard clock.** It sends the local time to the GMMK Pro every 15 seconds over Raw HID. This task was the `host/` program in `gmmk-philihp-keyboard-firmware`.
- **Calendar countdown.** When an event in macOS Calendar starts in 30 minutes or less, the S14Clock shows a countdown, for example `STANDUP IN 12M`. The text changes each minute. At the start time, the clock shows its usual content again.
- **Claude quota gauges.** The S14Clock shows the used 5-hour quota and the used weekly quota, each as a number and a bar, like a tachometer (see `MQTT.md` in the s14clock repo). The bars grow as you use Claude. `FU` means that you reached the limit.

## Rules for the S14Clock display

1. A countdown has priority over a message and over the quota bar.
2. A countdown stays on the clock until the event starts. If you push the clock button, or press **Clear** in Home Assistant, desk-agent stops the countdown for that event.
3. desk-agent ignores all-day events and events that you declined.
4. A message has priority over the quota bar. A message is a text from the **Message** entity in Home Assistant or from the `<base>/show` topic. desk-agent does not replace it.
5. The quota bar has priority over the time. The bar shows while the quota changed in the last 5 minutes. A change is one step of the bar or more (one segment, 1/140 of a bar), or a change of the number (the whole percent). Each change sends the new bar and starts the 5 minutes again. After 5 minutes without a change, the clock shows the time.
6. If a message ends in those 5 minutes, the bar shows for the time that remains.
7. If you push the clock button during the bar, the bar stays off until the next change.
8. The first quota value after desk-agent starts is not a change.

You can change the times in the configuration file.

## Requirements

- macOS with Node.js 20 or later.
- The Xcode command line tools, for the calendar helper: `xcode-select --install`.
- An MQTT broker (the Mosquitto add-on in Home Assistant) and the S14Clock with the MQTT firmware.

## Installation

1. Install the packages:

   ```sh
   npm install
   ```

2. Build the calendar app, `DeskAgentCalendar.app`. It is a small agent app with no window and no Dock icon. Then open it one time, and allow calendar access when macOS asks:

   ```sh
   calendar/build.sh
   open ~/Applications/DeskAgentCalendar.app --args --request-access
   ```

   macOS keeps the access for the app itself. You can see it in System Settings > Privacy & Security > Calendars. The LaunchAgent (step 6) runs the app in watch mode. Each minute, it writes the events of the next 3 hours from all calendars to `~/.local/state/desk-agent/events.json`. desk-agent reads that file and keeps only the calendars in `calendar.calendars`.

   To see the calendar names for the config: `~/.local/bin/desk-agent-calendar --list-calendars`.

3. Put the MQTT password in the Keychain:

   ```sh
   security add-generic-password -s desk-agent-mqtt -a desk-agent -w
   ```

4. Copy `config.example.json` to `~/.config/desk-agent/config.json`. Set `s14clock.topic` to the topic base on the clock's `/mqtt` page, and set the MQTT user.

5. Set the Claude Code status line. In `~/.claude/settings.json`:

   ```json
   "statusLine": { "type": "command", "command": "/Users/philihp/work/desk-agent/bin/statusline.mjs" }
   ```

   If you have a status line command already, keep it: set `DESK_AGENT_STATUSLINE_NEXT` to that command in the same settings file (`"env": { "DESK_AGENT_STATUSLINE_NEXT": "..." }`).

6. Install the LaunchAgent:

   ```sh
   launchd/install.sh
   ```

   This also stops the old `com.philihp.gmmk-pro-clock` agent and deletes its plist, because desk-agent now sends the time to the keyboard.

If the MQTT password is not in the Keychain yet, desk-agent still sends the time to the keyboard. It looks for the password again each minute.

The log is `~/Library/Logs/com.philihp.desk-agent.log`.

## How the quota gets to the clock

Claude Code runs the status line command each time its screen changes. It gives the command a JSON object that contains `rate_limits.five_hour` and `rate_limits.seven_day`, each with `used_percentage` and `resets_at`. `bin/statusline.mjs` keeps the last values in `~/.local/state/desk-agent/limits.json`. desk-agent reads that file.

- The values are only new while you use Claude Code.
- After `resets_at`, desk-agent shows that half as full (100 %), because the window started again.
- A window can be absent from the input. Then desk-agent keeps the last known value.

## Configuration

`~/.config/desk-agent/config.json`. All keys are optional.

| Key | Default | Meaning |
|---|---|---|
| `mqtt.url` | `mqtt://homeassistant.local:1883` | Broker |
| `mqtt.username` | none | Broker user |
| `mqtt.password` | none | Broker password (use `passwordCommand` if you can) |
| `mqtt.passwordCommand` | none | Shell command that prints the password |
| `s14clock.topic` | none | Topic base of the clock. Without it, the S14Clock part is off. |
| `keyboard.enabled` | `true` | Keyboard clock on or off |
| `keyboard.syncSeconds` | `15` | Time between keyboard syncs |
| `quota.enabled` | `true` | Quota bar on or off |
| `quota.activeMinutes` | `5` | The bar shows while the quota changed in this time |
| `quota.file` | `~/.local/state/desk-agent/limits.json` | File from the status line hook |
| `calendar.enabled` | `true` | Countdown on or off |
| `calendar.warnMinutes` | `30` | Start the countdown this many minutes before an event |
| `calendar.transition` | `flash` | Transition for each new countdown text: `none`, `shutter`, `shift`, `drip`, `flip`, `flash` or `spin` |
| `calendar.pollSeconds` | `60` | Time between reads of the events file |
| `calendar.calendars` | `[]` | Calendar names to use. Empty = all calendars. `~/.local/bin/desk-agent-calendar --list-calendars` prints the names. |
| `calendar.eventsFile` | `~/.local/state/desk-agent/events.json` | File that DeskAgentCalendar writes |

The environment variables `DESK_AGENT_MQTT_URL`, `DESK_AGENT_MQTT_USER`, `DESK_AGENT_MQTT_PASS`, `DESK_AGENT_S14_TOPIC` and `DESK_AGENT_CONFIG` replace the file values.

## Files

| Path | Contents |
|---|---|
| `bin/desk-agent.mjs` | The agent. Timers and I/O only. |
| `bin/statusline.mjs` | Claude Code status line hook |
| `src/planner.mjs` | All decisions for the S14Clock (pure) |
| `src/calendar/` | Countdown text and calendar filter (pure), and the events file reader |
| `src/quota/` | Usage limit math (pure) and the limits file |
| `src/s14clock/` | MQTT messages (pure) and the client |
| `src/keyboard/` | Raw HID time report (pure) and the sync |
| `calendar/` | DeskAgentCalendar: Swift EventKit agent app, its Info.plist and `build.sh` |
| `launchd/install.sh` | LaunchAgent installer |
| `e2e/` | End-to-end test with a real MQTT broker |

## Tests

```sh
npm test
```

The end-to-end test starts an MQTT broker (aedes) and the real agent, and writes an events file as DeskAgentCalendar would.
