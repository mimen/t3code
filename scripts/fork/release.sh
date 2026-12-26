#!/usr/bin/env bash
# Build the fork's macOS desktop app on the Mac Mini, sign it, and publish it as a
# prerelease on mimen/sproutcode. Installed "SproutCode" apps find it through their
# update check: the nightly channel reads nightly-mac.yml from the newest prerelease.
#
#   scripts/fork/release.sh [--dry-run] [<ref>]      default ref: origin/main
#
# Idempotent: exits 0 without building when the newest release already targets <ref>.
set -euo pipefail

# The push workflow and an upstream sync session can release at once; the second waits, then finds the commit released.
lock="$HOME/Library/Caches/t3code-fork-release.lock"
[[ -n "${FORK_RELEASE_LOCKED:-}" ]] || FORK_RELEASE_LOCKED=1 exec lockf -k "$lock" bash "$0" "$@"

REPO=mimen/sproutcode
IDENTITY="Apple Development: Created via API (5VG478JB32)"
KEYCHAIN="$HOME/Library/Keychains/fork-signing.keychain-db"
SIGNING_ITEM="op://Sol/T3 Code Fork Signing"

dry_run=false
[[ "${1:-}" == "--dry-run" ]] && { dry_run=true; shift; }
ref="${1:-origin/main}"

root="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
git -C "$root" fetch -q origin
# Only version tags: upstream force-moves floating tags such as android-nightly.
git -C "$root" fetch -q upstream 'refs/tags/v*:refs/tags/v*'
sha="$(git -C "$root" rev-parse --verify "$ref^{commit}")"

latest="$(gh release list -R "$REPO" --exclude-drafts --limit 1 --json tagName --jq '.[0].tagName // ""')"
prev_sha="$([[ -n "$latest" ]] && gh release view "$latest" -R "$REPO" --json targetCommitish --jq .targetCommitish || true)"
if [[ "$prev_sha" == "$sha" ]]; then
  echo "release: $latest already targets $sha"
  exit 0
fi

upstream_tag="$(git -C "$root" for-each-ref --count=1 --merged "$sha" --sort=-creatordate --format='%(refname:short)' 'refs/tags/v*-nightly.*')"
core="$(sed -E 's/^v([0-9]+\.[0-9]+\.[0-9]+).*/\1/' <<<"$upstream_tag")"
[[ "$core" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "release: no upstream nightly tag merged into $sha" >&2; exit 1; }
# The trailing number orders same-day builds: 1HHMM in UTC. Upstream uses its run number. A fixed
# width keeps GitHub's releases page, which sorts tag names as text, in build order.
version="$core-nightly.$(date -u +%Y%m%d).$((10000 + 10#$(date -u +%H%M)))"

cache="$HOME/Library/Caches/t3code-fork-release"
work="$cache/src-$sha"
out="$cache/out-$sha"
# Published outputs live on GitHub, and a run killed before its EXIT trap leaves its src-* behind.
mkdir -p "$cache"
find "$cache" -mindepth 1 -maxdepth 1 \( -name 'src-*' -o -name 'out-*' \) ! -name "src-$sha" ! -name "out-$sha" -exec rm -rf {} +
# A run killed while its trap removed the checkout leaves part of it, so an existing one is never reused.
rm -rf "$work"
git -C "$root" worktree prune
git -C "$root" worktree add -q --detach "$work" "$sha"
trap 'git -C "$root" worktree remove --force "$work" >/dev/null 2>&1 || true' EXIT

security unlock-keychain -p "$(op read "$SIGNING_ITEM/keychain_password")" "$KEYCHAIN"

cd "$work"
# Upstream's public T3 Connect client config. The app hides T3 Connect unless every key is set.
while IFS= read -r line; do export "$line"; done < <(grep -E '^T3CODE_(CLERK_PUBLISHABLE_KEY|CLERK_JWT_TEMPLATE|CLERK_CLI_OAUTH_CLIENT_ID|RELAY_URL)=' .env.example)
vp install
# The Apple Speech helper needs the macOS 26 SDK; without it the build ships with Mac dictation unavailable.
sdk="$(xcrun --show-sdk-version)"
if (( ${sdk%%.*} < 26 )); then
  echo "release: macOS SDK $sdk predates 26, skipping the Apple Speech helper" >&2
  export T3CODE_FORK_SKIP_APPLE_SPEECH=true
fi
rm -rf "$out"
CSC_NAME="$IDENTITY" CSC_KEYCHAIN="$KEYCHAIN" \
  T3CODE_DESKTOP_UPDATE_REPOSITORY="$REPO" \
  vp run dist:desktop:artifact --platform mac --target dmg --arch arm64 \
  --build-version "$version" --output-dir "$out" ${T3CODE_FORK_RELEASE_VERBOSE:+--verbose}

grep -q "version: $version" "$out/nightly-mac.yml" || { echo "release: nightly-mac.yml does not name $version" >&2; exit 1; }
app_zip="$(ls "$out"/*.zip)"
check="$(mktemp -d)"
ditto -x -k "$app_zip" "$check"
codesign --verify --deep --strict "$check"/*.app
signature="$(codesign -dv "$check"/*.app 2>&1)"
[[ "$signature" == *"TeamIdentifier=458KZD965T"* ]] || { echo "release: app is not signed by team 458KZD965T" >&2; exit 1; }
rm -rf "$check"

if $dry_run; then
  echo "release: dry run, built $version from $sha into $out"
  exit 0
fi

gh release create "v$version" -R "$REPO" --target "$sha" --prerelease \
  --title "SproutCode $version" \
  --notes "$("$root/scripts/fork/release-notes.sh" "$prev_sha" "$sha")" \
  "$out"/*.dmg "$out"/*.zip "$out"/*.blockmap "$out"/nightly-mac.yml
echo "release: https://github.com/$REPO/releases/tag/v$version"
