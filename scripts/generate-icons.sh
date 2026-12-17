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

for spec in apple-touch-icon.png:180 impro-logo-192.png:192 impro-logo-512.png:512; do
  name="${spec%%:*}"
  size="${spec##*:}"
  rsvg-convert -w "$size" -h "$size" -b white src/img/logo.svg -o "src/img/$name"
done

rsvg-convert -w 1008 -h 1008 -b white src/img/logo.svg -o "$tmp/impro-logo-1008.png"
magick "$tmp/impro-logo-1008.png" -quality 92 src/img/impro-logo.jpg

rsvg-convert -w 1200 -h 630 src/img/impro-logo-og.svg -o "$tmp/impro-logo-og.png"
magick "$tmp/impro-logo-og.png" -quality 92 src/img/impro-logo-og.jpg

magick identify src/img/favicon.ico src/img/apple-touch-icon.png src/img/impro-logo-192.png src/img/impro-logo-512.png src/img/impro-logo.jpg src/img/impro-logo-og.jpg
