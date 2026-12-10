#!/bin/sh
# Builds DeskAgentCalendar.app, a small agent app (no window, no Dock icon)
# that reads macOS Calendar. As an app bundle, it gets its own entry in
# System Settings > Privacy & Security > Calendars.
#   App:   ~/Applications/DeskAgentCalendar.app
#   CLI:   ~/.local/bin/desk-agent-calendar (a link to the app's program)
# Needs Xcode or the Xcode command line tools.
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/Applications/DeskAgentCalendar.app"
BIN="$APP/Contents/MacOS/desk-agent-calendar"

mkdir -p "$APP/Contents/MacOS"
cp "$DIR/Info.plist" "$APP/Contents/Info.plist"
swiftc -O "$DIR/desk-agent-calendar.swift" -o "$BIN"
codesign --force --sign - --identifier com.philihp.desk-agent-calendar "$APP"

mkdir -p "$HOME/.local/bin"
ln -sfn "$BIN" "$HOME/.local/bin/desk-agent-calendar"

echo "Built $APP"
echo "Now allow calendar access for the app itself (macOS asks once):"
echo "  open \"$APP\" --args --request-access"
