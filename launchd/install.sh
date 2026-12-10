#!/bin/sh
# Installs the macOS LaunchAgents that run desk-agent and DeskAgentCalendar at
# login and keep them running.
# It also stops the older com.philihp.gmmk-pro-clock agent and deletes its
# plist, because desk-agent now sends the time to the keyboard. If the plist
# stayed, the old agent would start again at the next login.
set -eu
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"
LABEL="com.philihp.desk-agent"
OLD="com.philihp.gmmk-pro-clock"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/$LABEL.log"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
# >| overwrites the old plist even when the shell has noclobber set.
cat >| "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$DIR/bin/desk-agent.mjs</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST

if launchctl print "gui/$(id -u)/$OLD" >/dev/null 2>&1; then
  launchctl bootout "gui/$(id -u)/$OLD" || true
  echo "Stopped $OLD (desk-agent replaces it)."
fi
rm -f "$HOME/Library/LaunchAgents/$OLD.plist"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed $LABEL. Log: $LOG"

# Second agent: DeskAgentCalendar.app (built by calendar/build.sh) writes the
# next events to a file each minute. It runs as its own app, so macOS asks
# for calendar access for this app, not for node.
CAL_LABEL="com.philihp.desk-agent-calendar"
CAL_BIN="$HOME/Applications/DeskAgentCalendar.app/Contents/MacOS/desk-agent-calendar"
CAL_PLIST="$HOME/Library/LaunchAgents/$CAL_LABEL.plist"
CAL_LOG="$HOME/Library/Logs/$CAL_LABEL.log"
EVENTS="$HOME/.local/state/desk-agent/events.json"
if [ ! -x "$CAL_BIN" ]; then
  echo "Skipped $CAL_LABEL: run calendar/build.sh first."
  exit 0
fi
cat >| "$CAL_PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$CAL_LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$CAL_BIN</string><string>--watch</string><string>$EVENTS</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardErrorPath</key><string>$CAL_LOG</string>
</dict>
</plist>
PLIST
launchctl bootout "gui/$(id -u)/$CAL_LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$CAL_PLIST"
echo "Installed $CAL_LABEL. Events: $EVENTS  Log: $CAL_LOG"
