# How SproutCode takes upstream updates

[What the fork adds](README.md) / [Feature log and patches](UPSTREAM.md)

I follow T3 Code's nightly releases. The goal is to keep upstream's fixes and still be able to tell if a merge quietly dropped something I use.

## Where the fork lives

Most of a change belongs in files that only the fork owns. A small hook in an upstream file calls that code. A comment such as `fork: one-shot` names the feature, and [FORK.md](../FORK.md) records why the fork touches that file. Older changes still have larger edits, especially where several features share a screen.

Take one-shot threads. The [server](../apps/server/src/server.ts) starts a [worker](../apps/server/src/orchestration-v2/ForkOneShotSettleReactor.ts) that listens for successful runs. The worker checks for a pin, unfinished work and pending questions before it settles a thread. If upstream changes how the server starts workers, I can move that call and keep the rules in one place.

Some conflicts disappear when the fork stops editing a shared file. For example, [this change](https://github.com/mimen/sproutcode/commit/07a7d6c214e) left the web and mobile translation catalogs to upstream. Text added here uses its English source. The fork also has its [own README](README.md), which leaves the [original README](../README.md) intact.

## From a nightly tag to an installed build

1. **Find the next update.** The nightly job checks which upstream tags have already merged into the fork. It takes pending updates in order on a separate branch. Git history records progress. [Here is a real merge](https://github.com/mimen/sproutcode/commit/8f2462e8e70).
2. **Resolve conflicts.** When upstream moves code, keep its new structure and reconnect the fork's behavior there. The file list gives the reason for each edit. Record the resolutions in the merge commit so the next person can see the decisions.
3. **Check the merged tree.** Run the [fork checks](../scripts/fork/check.sh) before advancing `main`. They include formatting, lint, types, selected desktop and build tests, and a check that the README and feature log cover the tags in [FORK.md](../FORK.md). A failed sync stays off `main`.
4. **Ship from the fork.** A push to `main` starts the [release workflow](workflows/fork-release.yml). It repeats the checks before publishing a [desktop release](https://github.com/mimen/sproutcode/releases). Desktop downloads the update in the background and installs it on quit. The [iPhone step](../scripts/fork/mobile-release.sh) uses an over-the-air update when the native build matches. A native change needs a new build through TestFlight.

## Why the internal names stay put

SproutCode uses its own [artwork](../assets/sprout) and [release feed](https://github.com/mimen/sproutcode/releases). Its [desktop identity](../scripts/lib/fork-identity.ts) keeps the bundle ID, profile and state paths of the earlier fork. Its [mobile identity](../apps/mobile/app.config.fork.ts) keeps the same signing and update project. Changing those identifiers could turn an upgrade into a separate install.

The build replaces the product name in first-party interface copy. For translated messages, the [catalog helper](../packages/client-runtime/fork/brandCatalog.cjs) preserves upstream keys and adds lookup keys for the new name. Upstream translation files stay untouched. The `t3` command, protocol names and T3 Connect keep their existing names.

## What a clean merge can miss

Imagine upstream reorganizes server startup and the call that starts the one-shot worker disappears. The worker can still compile and pass its own tests. A real one-shot thread could stay open after the run ends. The next round of upgrade work targets failures like this.

The following work is still in development. The [release workflow](workflows/fork-release.yml) shows what runs today.

- Connect each feature to a test that fails when the behavior disappears. Compare the fork's edits before and after a merge, and require a reason for an intentional removal.
- Shrink the hooks in files that change most often. Rebuild generated files from their sources. Try the ordinary merge first and ask an agent to resolve only what remains.
- Replay a difficult nightly and a catch-up after a week away in a disposable copy. Compare web and phone screens and run feature tests. Deliberately drop hooks to check the alarms and make harmless edits to check for false positives.
- Interrupt an update and try a broken one. Both should leave the last working release available. Then verify that the next good update can still ship and repeat the exercise on a real nightly.

## When upstream adopts a change

The [feature log](UPSTREAM.md) separates changes that stand alone from ones that depend on this setup. Once an upstream release covers the same behavior, compare it against the feature test, remove the redundant hook and fork code, and link the upstream change in the log. That gives the next merge one fewer place to disagree.
