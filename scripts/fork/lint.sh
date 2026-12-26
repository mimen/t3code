#!/usr/bin/env bash
# The lint and type check of `vp run check`, in parts. In one go it takes 10 to 16 GB, and a machine
# that also runs other work killed it again and again. No part takes more than 8.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

free_gb() {
  if [ -r /proc/meminfo ]; then awk '/MemAvailable/ {print int($2 / 1048576)}' /proc/meminfo; else echo 99; fi
}

part() {
  local log code try
  log=$(mktemp)
  for try in 1 2 3; do
    for _ in $(seq 60); do [ "$(free_gb)" -ge 9 ] && break || sleep 5; done
    code=0
    node_modules/.bin/effect-tsgo vp lint --threads=4 --type-aware --type-check "$@" 2>&1 | tee "$log" || code=$?
    [ "$code" -eq 0 ] && break
    # Only a run that something outside stopped goes again. A finding never does.
    if [ "$code" -ne 143 ] && [ "$code" -ne 137 ] && ! grep -qE 'signal: (9|15) \(SIG(KILL|TERM)\)' "$log"; then break; fi
    echo "Something outside stopped this part (try $try of 3)."
  done
  rm -f "$log"
  return "$code"
}

tracked() { git -c core.quotePath=false ls-files "$@"; }
folders=$(tracked | grep / | cut -d/ -f1 | sort -u | grep -vxE 'apps|packages|\.repos')
files=$(tracked | grep -v / | grep -E '\.[cm]?[jt]sx?$')
others=$(tracked apps | cut -d/ -f1,2 | sort -u | grep -vxE 'apps/(server|web|mobile|mobile-nitro)')

failed=0
part apps/server || failed=1
part apps/web || failed=1
part apps/mobile apps/mobile-nitro || failed=1
part packages || failed=1
# shellcheck disable=SC2086
part $others $folders $files || failed=1
exit "$failed"
