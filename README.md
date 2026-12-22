# desk-agent

desk-agent is one program that runs on the Mac at login. It does these tasks:

- **Keyboard clock.** It sends the local time to the GMMK Pro every 15 seconds over Raw HID. The keyboard needs the firmware from [gmmk-philihp-keyboard-firmware](https://github.com/philihp/gmmk-philihp-keyboard-firmware). desk-agent replaces the `host/` program in that repo.
- **Calendar countdown.** When an event in macOS Calendar starts in 30 minutes or less, the S14Clock shows a countdown, for example `STANDUP IN 12M`. The text changes each minute. Each minute, the countdown shows for 30 seconds. Then the clock shows what it otherwise shows (the time, the quota bar or a quota error) until the next minute. At the start time, the clock shows its usual content again.
- **Claude quota gauges.** The S14Clock shows the used 5-hour quota and the used weekly quota, each as a number and a bar, like a tachometer (see `MQTT.md` in the s14clock repo). The bars grow as you use Claude. `FU` means that you reached the limit. The box in the middle shows the time left in the 5-hour window. desk-agent sends the window end, and the clock counts down from its own time.
- **Mumble talkers.** While a user talks in Mumble, the S14Clock shows the name, for example `ASHER ELIAS`. Mumble needs the `deskagent` plugin (branch `philihp` of the Mumble repo in `~/work/mumble`, see `philihp/README.md` there).

## Rules for the S14Clock display

1. A countdown has priority over a quota error, a message and the quota bar.
2. Each new countdown text (one each minute) comes in with the clock's built-in transition and stays for `calendar.showSeconds` (30). Then the clock removes it by itself, and desk-agent sends the quota error or the quota bar again if one applies. With `showSeconds` set to `0`, the countdown stays until the event starts. If you push the clock button, or press **Clear** in Home Assistant, desk-agent snoozes that event for half of the time that remains until it starts. For example, if you dismiss it at 26 minutes before, the countdown comes back at 13 minutes before. Each dismiss halves the time again. You can dismiss only while the countdown text is on the clock.
3. desk-agent ignores all-day events and events that you declined.
4. A message has priority over the quota bar. A message is a text from the **Message** entity in Home Assistant or from the `<base>/show` topic. desk-agent does not replace it.
5. The quota bar has priority over the time. The bar shows:
   - while you use the Claude desktop app, and for 5 minutes after that. "Use" means that the app is in front, and that you used the keyboard or the mouse in the last 2 minutes.
   - for 5 minutes after the quota changes. A change is one step of the bar or more (one segment, 1/126 of a bar), or a change of the number (the whole percent), or a new 5-hour window.

   While you use the app, desk-agent sends the bar again once each minute with the new end time, and asks the usage endpoint each 2 minutes (not each 3 minutes). After the 5 minutes, the clock shows the time.
6. If a message ends while the bar is active, the bar shows for the time that remains.
7. If you push the clock button during the bar, the bar stays off until the next quota change, also while you use the app.
8. The first quota value after desk-agent starts is not a change. But if you use the app at that time, the bar shows.
9. A quota error (see **Quota errors on the clock** below) stays on the clock while the error continues. It replaces the quota bar, because the bar then shows old values. If you clear the error, it comes back. A message from another program can replace the error; the error comes back when that message ends. When the error stops, the clock shows the time or the bar again.
10. The names of the users who talk in Mumble have priority over all other content. The newest talker comes first, and `+` is between the names. The text is upper case ASCII, at most 24 characters. Your own voice does not show. The name stays for `mumble.lingerSeconds` (1) after the last user stops. Then desk-agent sends again what rules 1 to 9 put on the clock, or clears the clock. While a name is on the clock, desk-agent does not send the countdown, the quota error or the bar, and a push of the clock button is not a dismissal. A message from another program that is on the clock when a user starts to talk is replaced and does not come back.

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

Each start writes `start: pid ...`. When desk-agent stops, the log tells why: `exit: got SIGTERM; stopping`, `exit: uncaught exception: ...`, `exit: unhandled rejection: ...` or `exit: code N`. If a start line comes after no exit line, macOS stopped the process with SIGKILL (for example, when memory was low), which a program cannot catch. To see what launchd recorded:

```sh
launchctl print gui/$(id -u)/com.philihp.desk-agent | grep -E 'last exit|runs'
```

The watchdog writes `watchdog: event loop blocked (...)` when the program did not run for 10 seconds or more, and `watchdog: the Mac probably slept (...)` when only the wall clock moved. It writes `watchdog: a tick has run for N s and has not ended` when one update of the clock runs for 60 seconds or more (for example, a request or a child process that does not end).

## How the quota gets to the clock

desk-agent has two sources for the quota. Both write `~/.local/state/desk-agent/limits.json`, and desk-agent reads that file.

1. **The Claude Code status line (first source).** Claude Code in a terminal runs the status line command each time its screen changes. It gives the command a JSON object that contains `rate_limits.five_hour` and `rate_limits.seven_day`, each with `used_percentage` and `resets_at`. `bin/statusline.mjs` writes these values to the file. This source is documented, but it works only while you use Claude Code in a terminal. The Claude desktop app and the web do not run a status line.
2. **The usage endpoint (second source).** When the file is older than 2 minutes, desk-agent asks `https://api.anthropic.com/api/oauth/usage`, at most every 3 minutes. It uses the Claude Code token from the Keychain item `Claude Code-credentials`. desk-agent only reads this token. It never refreshes or changes it. **Anthropic does not document this endpoint.** It can change or stop without warning. If it fails, the clock shows an error (see the next section).

Rules:

- The clock shows the quota **used** (0 % = fresh, 100 % = limit, shown as `FU`).
- After `resets_at`, desk-agent shows that half as 0 %, because the window started again.
- A window can be absent from the input. Then desk-agent keeps the last known value.
- The first time desk-agent reads the Keychain item, macOS asks: "security wants to use your confidential information stored in "Claude Code-credentials"". Click **Always Allow**.

## Quota errors on the clock

When desk-agent uses the usage endpoint and the endpoint fails, the clock shows what is wrong, for example `CLAUDE TOKEN EXPIRED`. The table below gives the text on the clock, and the code that the log shows. The message stays on the clock until the error stops. The countdown for an event has priority; after the countdown, the error comes back.

The log has the details:

```sh
grep 'quota:' ~/Library/Logs/com.philihp.desk-agent.log | tail -5
```

| Code | Clock | Problem | What to do |
|---|---|---|---|
| `Q1` | `CANT READ CLAUDE TOKEN` | There is no Claude Code token in the Keychain, or desk-agent cannot read it. | 1. Do this command: `security find-generic-password -s "Claude Code-credentials"`. If it finds no item, start `claude` in a terminal and sign in with `/login`. 2. If you clicked **Deny** when macOS asked about the Keychain, open **Keychain Access**, find `Claude Code-credentials`, open **Access Control**, and add `/usr/bin/security`. Or delete the item and sign in to Claude Code again. |
| `Q2` | `CLAUDE TOKEN EXPIRED` | The Claude Code token expired. | desk-agent renews it by itself (see **Token renewal** below). It runs Claude Code one time, at most one time in 6 hours. If the error continues, use Claude Code one time (in the desktop app or in a terminal). Claude Code gets a new token. desk-agent tries again in 3 minutes or less. |
| `Q3` | `CLAUDE TOKEN REJECTED` | The endpoint refused the token (HTTP 401 or 403). | Sign in again: start `claude` in a terminal and do `/login`. If the error continues after you sign in, Anthropic possibly changed the endpoint. Then do the steps for `Q4`. |
| `Q4` | `USAGE API ERROR 502` (with the HTTP status), or `USAGE API BAD REPLY` | The endpoint changed or is gone (another HTTP error, or an answer without `five_hour` and `seven_day`). | The log shows the HTTP status. Look for news about `api/oauth/usage` (for example, in the issues of open-source Claude Code status line tools). Then update `src/quota/usage-api.mjs`. Until then, you can turn the endpoint off: set `"usageApi": { "enabled": false }` in `quota` in the configuration file, and restart desk-agent. Then the quota comes only from the terminal status line, and the error stops. |
| `Q5` | `CANT REACH USAGE API` | desk-agent cannot connect to the endpoint. | Make sure that the Mac is online. If you use a firewall or a VPN that controls apps (for example, Little Snitch), let `node` connect to `api.anthropic.com`. |
| `Q6` | `USAGE API RATE LIMITED` | The endpoint answered HTTP 429: desk-agent asks too often. desk-agent waits as long as the `Retry-After` header says, or else 2 minutes, then 4, 8 and at most 15 minutes. The clock shows this error only when the gauges are more than 15 minutes old. | Nothing. The error stops when the endpoint answers again. If it continues for hours, set a larger `quota.usageApi.everySeconds` and `activeEverySeconds` in the configuration file. |

When the source works again, the error stops. When the status line writes new data, the error also stops, because desk-agent then does not use the endpoint.

### Token renewal

The Claude Code token expires after some hours. Only Claude Code can renew it, when you use Claude Code. desk-agent does not read the refresh token and does not write the Keychain item.

When the usage endpoint gives `Q2` (the token expired), desk-agent runs Claude Code one time:

```sh
claude -p "Reply with OK." --model haiku --max-turns 1
```

Claude Code renews its token before it sends this short prompt. Then desk-agent asks the usage endpoint again, and the error stops. The prompt uses a very small part of your quota.

Safeguard: desk-agent makes this attempt at most one time in 6 hours. It writes the time of the attempt to `~/.local/state/desk-agent/renew.json` before the run, so a restart or a crash cannot cause a second run. A run that takes more than 120 seconds is stopped.

desk-agent looks for `claude` in `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin` and `/usr/local/bin`. If your `claude` is in a different folder, set `quota.renew.command` in the configuration file.

To turn this off, set `"renew": { "enabled": false }` in `quota` in the configuration file. To change the safeguard, set `quota.renew.minHours`.

The log shows each attempt:

```sh
grep 'renew:' ~/Library/Logs/com.philihp.desk-agent.log | tail -5
```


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
| `quota.activeMinutes` | `5` | The bar shows for this time after a quota change or after you use the Claude app |
| `quota.claudeApp.enabled` | `true` | Show the bar while you use the Claude desktop app |
| `quota.claudeApp.bundleIds`, `quota.claudeApp.names` | `["com.anthropic.claudefordesktop"]`, `["Claude"]` | The front app is Claude if its bundle ID or its name is in one of these lists |
| `quota.claudeApp.idleSeconds` | `120` | The app is in use if the last keyboard or mouse input is at most this old |
| `quota.file` | `~/.local/state/desk-agent/limits.json` | File from the status line hook |
| `quota.usageApi.enabled` | `true` | Use the undocumented usage endpoint when the status line data is old |
| `quota.usageApi.olderThanSeconds` | `120` | Use the endpoint when `limits.json` is older than this |
| `quota.usageApi.everySeconds` | `180` | Do not ask the endpoint more often than this |
| `quota.usageApi.activeEverySeconds` | `60` | The same, while you use the Claude app |
| `quota.usageApi.keychainService` | `Claude Code-credentials` | Keychain item with the Claude Code token |
| `calendar.enabled` | `true` | Countdown on or off |
| `calendar.warnMinutes` | `30` | Start the countdown this many minutes before an event |
| `calendar.transition` | `flash` | Transition for each new countdown text: `none`, `shutter`, `shift`, `drip`, `flip`, `flash` or `spin` |
| `calendar.showSeconds` | `30` | Each minute, the countdown shows for this many seconds; then the clock shows what it otherwise shows. `0` keeps the countdown on the clock until the event starts |
| `watchdog.stallSeconds` | `10` | Log when the program did not run for this many seconds |
| `watchdog.tickSeconds` | `60` | Log when one update runs this many seconds |
| `calendar.pollSeconds` | `60` | Time between reads of the events file |
| `calendar.calendars` | `[]` | Calendar names to use. Empty = all calendars. `~/.local/bin/desk-agent-calendar --list-calendars` prints the names. |
| `calendar.eventsFile` | `~/.local/state/desk-agent/events.json` | File that DeskAgentCalendar writes |
| `mumble.enabled` | `true` | Names of the Mumble talkers on or off |
| `mumble.port` | `47823` | UDP port on `127.0.0.1` for the `deskagent` plugin of Mumble. The plugin uses the same number (or `DESKAGENT_MUMBLE_PORT`). |
| `mumble.lingerSeconds` | `1` | The name stays this long after the last user stops |
| `mumble.staleSeconds` | `6` | Without data from Mumble for this long, the names are dropped (the plugin sends each 2 seconds during a talk) |
| `mumble.showSeconds` | `30` | The clock removes a name by itself after this time. desk-agent sends the name again before that, so this is only for when desk-agent stops. |

The environment variables `DESK_AGENT_MQTT_URL`, `DESK_AGENT_MQTT_USER`, `DESK_AGENT_MQTT_PASS`, `DESK_AGENT_S14_TOPIC` and `DESK_AGENT_CONFIG` replace the file values.

## Send a message by hand

`desk-agent send` sends one message to the S14Clock, then stops. It uses the broker, user, password and topic from your config file. Use it to test the clock.

```sh
cd ~/work/desk-agent
node bin/desk-agent.mjs send quota                      # the current gauges, from the quota file
node bin/desk-agent.mjs send quota --five-hour 40 --weekly 10 --resets-in 150 --duration 60
node bin/desk-agent.mjs send show "HELLO" --duration 30 --transition spin
node bin/desk-agent.mjs send clear
```

- `--resets-in MINUTES` or `--resets-at UNIX_SECONDS` sets the end of the 5-hour window. The box in the middle of the clock shows the time to it.
- Without `--five-hour` and `--weekly`, the command sends the values that desk-agent has now.
- The agent that runs in the background can replace your message at its next change.

## Files

| Path | Contents |
|---|---|
| `bin/desk-agent.mjs` | The agent. Timers and I/O only. Also `desk-agent send`. |
| `bin/statusline.mjs` | Claude Code status line hook |
| `src/planner.mjs` | All decisions for the S14Clock (pure) |
| `src/calendar/` | Countdown text and calendar filter (pure), and the events file reader |
| `src/quota/` | Usage limit math (pure) and the limits file |
| `src/s14clock/` | MQTT messages (pure) and the client |
| `src/keyboard/` | Raw HID time report (pure) and the sync |
| `src/activity/` | Is the Claude desktop app in use (`lsappinfo`, `ioreg`) |
| `src/mumble/` | Names of the Mumble talkers: clock text (pure) and the UDP listener |
| `src/send/` | `desk-agent send`: command line to one action (pure) |
| `calendar/` | DeskAgentCalendar: Swift EventKit agent app, its Info.plist and `build.sh` |
| `launchd/install.sh` | LaunchAgent installer |
| `e2e/` | End-to-end test with a real MQTT broker |

## Tests

```sh
npm test
```

The end-to-end test starts an MQTT broker (aedes) and the real agent, and writes an events file as DeskAgentCalendar would.
