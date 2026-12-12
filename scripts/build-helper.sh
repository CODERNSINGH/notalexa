#!/usr/bin/env bash
# Builds the native macOS helper (arm64 only) into build/native/notalexa-helper.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/electron/native/macOSHelper/main.swift"
OUT_DIR="$ROOT/build/native"
mkdir -p "$OUT_DIR"

if ! command -v swiftc >/dev/null 2>&1; then
  echo "swiftc not found. Install Xcode Command Line Tools: xcode-select --install" >&2
  exit 1
fi

swiftc -O \
  -target arm64-apple-macos13.0 \
  -framework AppKit -framework CoreGraphics \
  -o "$OUT_DIR/notalexa-helper" \
  "$SRC"

# Ad-hoc sign so macOS privacy permissions can be attached to a stable identity.
codesign --force --sign - --identifier dev.notalexa.helper "$OUT_DIR/notalexa-helper" >/dev/null 2>&1 || true
echo "Built $OUT_DIR/notalexa-helper"
