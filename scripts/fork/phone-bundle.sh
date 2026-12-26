#!/usr/bin/env bash
# Builds the iPhone app's bundle the way its over-the-air update does. React Native refuses things
# that no type check or test sees, such as a shared file with an export called `Commands`.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)/apps/mobile"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
APP_VARIANT=fork CI=1 node_modules/.bin/expo export --platform ios --max-workers 4 --output-dir "$out/dist" > "$out/log" 2>&1 || {
  tail -40 "$out/log"
  echo "The iPhone app's bundle does not build."
  exit 1
}
modules=$(grep -oE '[0-9]+ modules' "$out/log" | tail -1) || {
  # A bundler that was stopped from outside, say for want of memory, still exits 0.
  tail -40 "$out/log"
  echo "The iPhone app's bundle was not finished: the bundler stopped early."
  exit 1
}
echo "The iPhone app's bundle builds ($modules)."
