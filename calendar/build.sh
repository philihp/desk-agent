#!/bin/sh
# Builds the calendar helper and installs it to ~/.local/bin.
# Needs the Xcode command line tools (xcode-select --install).
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)"
OUT="$HOME/.local/bin/desk-agent-calendar"
mkdir -p "$(dirname "$OUT")"
swiftc -O "$DIR/desk-agent-calendar.swift" -o "$OUT" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$DIR/Info.plist"
codesign --force --sign - --identifier com.philihp.desk-agent-calendar "$OUT"
echo "Installed $OUT"
echo "Now run once from Terminal and allow access:  $OUT --request-access"
