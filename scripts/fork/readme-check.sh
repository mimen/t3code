#!/usr/bin/env bash
# FORK.md puts tags before reasons ("inbox: ..."). The public pages use
# "features:" comments so one entry can cover several related tags.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export LC_ALL=C

in_fork="$(grep '^| `' FORK.md | grep -oE '(\| |; )[a-z][a-z0-9]*(-[a-z0-9]+)*: ' | tr -d '|;: ' | sort -u)"
for page in .github/README.md .github/UPSTREAM.md; do
  in_page="$(grep -oE 'features: [a-z0-9 -]+' "$page" | sed 's/^features: //; s/ *--$//' | tr ' ' '\n' | sed '/^$/d' | sort -u)"
  missing="$(comm -23 <(echo "$in_fork") <(echo "$in_page"))"
  stale="$(comm -13 <(echo "$in_fork") <(echo "$in_page"))"
  [[ -z "$missing" ]] || printf 'In FORK.md but not described in %s:\n%s\n' "$page" "$missing" >&2
  [[ -z "$stale" ]] || printf 'In %s but no longer in FORK.md:\n%s\n' "$page" "$stale" >&2
  [[ -z "$missing$stale" ]] || exit 1
done
echo "readme-check: $(echo "$in_fork" | wc -l | tr -d ' ') tags match the README and feature log"
