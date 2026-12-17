#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

for tool in rsvg-convert magick; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "error: $tool not found (brew install librsvg imagemagick)" >&2
    exit 1
  fi
done

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

pngs=""
for size in 16 32 48 64 128; do
  rsvg-convert -w "$size" -h "$size" src/img/favicon.svg -o "$tmp/favicon-$size.png"
  pngs="$pngs $tmp/favicon-$size.png"
done

# shellcheck disable=SC2086
magick $pngs src/img/favicon.ico
magick identify src/img/favicon.ico
