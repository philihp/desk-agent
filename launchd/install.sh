#!/bin/sh
# Installs the macOS LaunchAgent that runs desk-agent at login and keeps it running.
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
