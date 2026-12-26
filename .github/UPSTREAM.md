# SproutCode feature log and patches

[Fork overview](README.md) / [How updates work](UPGRADES.md) / [Release history](https://github.com/mimen/sproutcode/releases)

Each patch below works independently of the rest of my fork. Pick one to see its source, the upstream revision I tested and what still needs review. These are suggestions for the T3 Code maintainers.

## Try one change

| Change                                                          | What it touches                      | Patch                                                                     |
| --------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------- |
| [Settle from the composer](#settle-from-the-composer)           | Web, desktop and both mobile clients | [Original commit](https://github.com/mimen/sproutcode/commit/ce46195c745) |
| [Pause the previous preview](#pause-the-previous-preview)       | Web and desktop audio players        | [Isolated commit](https://github.com/mimen/sproutcode/commit/e497accc552) |
| [Block live providers in tests](#test-server-safeguards)        | Server startup and provider sessions | [Isolated commit](https://github.com/mimen/sproutcode/commit/6d63c950e38) |
| [Seek in audio attachments](#seek-in-audio-attachment-previews) | Web and desktop attachment controls  | [Extract three files](#seek-in-audio-attachment-previews)                 |

Tested December 23, 2026. Start each block on a clean branch of an upstream checkout with dependencies installed. The commands use Bash or Zsh and fetch from the fork without adding a remote. Recheck against your target revision before merging.

### Settle from the composer

Pick `/settle` or type it as the whole message to run the existing Settle action without sending text to the agent. This is the first patch I would offer. It needs no new server method, saved state or wire format. <!-- features: settle-command -->

```bash
git fetch https://github.com/mimen/sproutcode.git main
git cherry-pick -x ce46195c745dffb62a83ccb0c484e1852b2db6c9
vp test run packages/client-runtime/src/state/{composerDispatch,threadListLayout}.test.ts \
  packages/shared/src/composerTrigger.test.ts \
  apps/mobile/src/features/threads/use-composer-command-menu{.test.ts,.select.test.tsx}
```

On [c32c30dfd57](https://github.com/pingdotgg/t3code/commit/c32c30dfd57), the commit applied cleanly and 77 tests passed. I also tried both entry points in the fork's web app. The built-in takes precedence over a same-named provider command. Mobile device behavior still needs a check. The [fork's Inbox wiring](https://github.com/mimen/sproutcode/commit/2ecfd2fa758) stays here.

### Pause the previous preview

Start a second preview to pause the first without losing its position. This works across an inline player and the file viewer. The [original test](https://github.com/mimen/sproutcode/commit/493ecc65563) used the fork's seek bar. The isolated test sets the playback position directly. <!-- features: single-audio -->

```bash
git fetch https://github.com/mimen/sproutcode.git picks/single-audio
git cherry-pick -x e497accc55253ce60de0f8407169541105f047c6
vp test run apps/web/src/components/files/forkSingleAudio.browser.test.tsx
```

Both browser tests passed on [ca6bfa9b2c9](https://github.com/pingdotgg/t3code/commit/ca6bfa9b2c9). The patch covers the shared web player. [Mobile playback](../apps/mobile/src/lib/forkSingleAudio.test.ts) needs a separate parity review.

### Test server safeguards

Use `--disable-providers` to allow only Replay, the test provider, and suppress automatic continuation on restart. Use `--no-restart-continuation` alone to prevent automatic resumption while keeping live providers available. The [original change](https://github.com/mimen/sproutcode/commit/6aa18190057) includes fork-specific documentation. The isolated patch leaves that out and updates two imports. <!-- features: live-turn-guard test-harness-provider-safety -->

```bash
git fetch https://github.com/mimen/sproutcode.git picks/test-server-guards
git cherry-pick -x 6d63c950e382b956cf4dd1c63bc103aeeecdc8c0
vp test run apps/server/src/forkLiveTurnGuard.test.ts
```

Three tests passed on [ca6bfa9b2c9](https://github.com/pingdotgg/t3code/commit/ca6bfa9b2c9). They cover flag and environment settings, provider selection and skipping a continuation. A full server restart with a copied database remains untested here.

### Seek in audio attachment previews

Upstream already has seeking for voice messages. This adds a slider to ordinary audio attachments in chat. The [original commit](https://github.com/mimen/sproutcode/commit/24f55abc60b) includes older translations and fork notes. Extract just the player, slider and test. <!-- features: audio-seek -->

```bash
git fetch https://github.com/mimen/sproutcode.git main
git diff 24f55abc60b^ 24f55abc60b -- apps/web/src/components/files | git apply --3way
vp test run apps/web/src/components/files/ForkAudioSeek.browser.test.tsx
```

This leaves a staged diff. Both browser tests passed on [ca6bfa9b2c9](https://github.com/pingdotgg/t3code/commit/ca6bfa9b2c9). Review [the mobile control](../apps/mobile/src/features/threads/ForkAudioSeek.tsx) and upstream translations before proposing it.

## Other candidates

Each link points to an example from 2026. These changes still need to be separated or checked against upstream.

| Change                                                                                | What a smaller upstream change could do                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Dec 23](https://github.com/mimen/sproutcode/commit/8b432a9db07) Meeting times        | Reuse the calendar and editing logic to pick free times. **Draft message** passes the chosen times to the agent to prepare a reply. The Inbox handles the request and Comma handles the draft. <!-- features: inbox natural-snooze --> |
| [Dec 23](https://github.com/mimen/sproutcode/commit/e40955b23cb) Settled threads      | Show settled threads as individual rows while preserving their groups for when they reopen. Check ordering and pagination across clients. <!-- features: flat-settled -->                                                              |
| [Dec 21](https://github.com/mimen/sproutcode/commit/089d4e44e05) Agent tools          | Split the thread search filter, per-task model choice and cross-project delegation into separate proposals. The commit bundles all three. <!-- features: scheduled-task-model scheduled-task-gate-script cross-project-delegate -->    |
| [Dec 21](https://github.com/mimen/sproutcode/commit/49143f45fae) Empty project labels | Omit the icon and name on projectless rows. The original patch overlaps bot and Inbox rows. <!-- features: no-project-label -->                                                                                                        |
| [Dec 15](https://github.com/mimen/sproutcode/commit/3c22368f2a8) CLI delivery         | Let a script explicitly queue a message with `t3 thread send --mode`. The Inbox option depends on bots. <!-- features: cli-send-mode -->                                                                                               |
| [Dec 14](https://github.com/mimen/sproutcode/commit/8c91f5aa464) Thread rows          | Make the pin movable. Review [icon-only status](https://github.com/mimen/sproutcode/commit/d988de74b29) separately from the bot tree. <!-- features: pin-chip compact-status -->                                                       |
| [Dec 6](https://github.com/mimen/sproutcode/commit/8824526083c) Inbox                 | Start with a list of [open decisions](https://github.com/pingdotgg/t3code/discussions/40237) across projects. The Inbox also handles drafts, sign-ins and tasks. **Mark done** accepts optional notes. <!-- features: inbox -->        |
| [Nov 30](https://github.com/mimen/sproutcode/commit/128c1580439) Search               | Search archived threads and agent handoffs. Searching answers also needs the fork's question history. <!-- features: fleet-search -->                                                                                                  |
| [Nov 23](https://github.com/mimen/sproutcode/commit/3566ee234dc) Move a thread        | Move an unassigned thread into a project. Port the command to the current project tools and check workspace ownership. <!-- features: thread-project-move -->                                                                          |
| [Nov 9](https://github.com/mimen/sproutcode/commit/213ba55b6ae) Machine choice        | Remember the last machine used for a projectless thread. Check how each client handles a disconnected machine. <!-- features: scratch-machine -->                                                                                      |
| [Oct 30](https://github.com/mimen/sproutcode/commit/b1d82c16bdb) Thread targets       | Reject a misspelled target field before a tool can act on the calling thread. Recheck upstream validation first. <!-- features: strict-thread-target -->                                                                               |
| [Oct 19](https://github.com/mimen/sproutcode/commit/dada3d110b9) Pairing              | Handle a new pairing link in a tab already on the pairing screen. The route has changed since this fix. <!-- features: pairing-hash -->                                                                                                |
| [Oct 11](https://github.com/mimen/sproutcode/commit/633f9f86a6f) Sender device        | Identify which device sent a message. Review the [earlier proposal](https://github.com/pingdotgg/t3code/pull/20112) before revisiting what agents should see. <!-- features: device-sender -->                                         |
| [Oct 10](https://github.com/mimen/sproutcode/commit/42b3b543711) One-shot threads     | Settle on successful completion while respecting pins and open questions. Compare [the related request](https://github.com/pingdotgg/t3code/discussions/13070) before deciding when to hide the thread. <!-- features: one-shot -->    |

## What stays in this fork

- **Today.** The [shared daily briefing](../packages/client-runtime/src/state/forkToday.ts) links priorities to live Inbox items across bots. Its timeline shows the length of each appointment and the gaps between them. **Falling behind** groups overdue items and work the bot flagged for follow-up. The [publisher](../apps/server/src/mcp/toolkits/thread/forkToday.ts) checks the bot's subscription and the original links. It depends on the fork's bot reports, Inbox and reply delivery. <!-- features: today -->
- **SproutCode.** The [Pixel icon](../assets/sprout), [sidebar wordmark](../apps/web/src/components/SproutBrand.tsx), [pixel landscapes](../apps/web/src/components/SproutLandscape.tsx), [app identity](../scripts/lib/fork-identity.ts) and [build-time labels](../scripts/fork/brand.cjs) distinguish this unofficial fork from T3 Code. The [sidebar](../apps/web/src/components/sidebar/SidebarChrome.tsx) measures the name at the project breadcrumb's font size to keep the navigation arrows in view. The landscape leaves extra space above Search. It follows local time unless you [choose a fixed scene](../apps/web/src/components/settings/useSproutHeaderOptions.ts). Leave these changes out when taking patches upstream. <!-- features: branding -->
- **Flat tabs.** The [tab style](../apps/web/src/components/ui/sproutTabs.ts) marks the active view with an underline. The [shared toggle group](../apps/web/src/components/ui/toggle-group.tsx) applies it to segmented controls on web and desktop, including the [Inbox views](../apps/web/src/components/inbox/InboxPage.tsx) and [filters](../apps/web/src/components/inbox/InboxList.tsx). This is a design preference that can stay here. <!-- features: flat-tabs -->
- **Replies outside SproutCode.** The [Inbox reply check](../apps/server/src/forkCommaDrafts/CommaDrafts.ts) needs Comma's authenticated reply lookup. A bot follows an exact conversation ID and rechecks the question when the user replies. The server queues a check without submitting an answer.
- **Bots.** The [sidebar directory](../apps/web/src/components/ForkBotDirectory.tsx) uses the fork's [bot groups and parent links](../packages/client-runtime/src/state/forkBotsSection.ts) to show each bot once. [Standing instructions](https://github.com/mimen/sproutcode/commit/e4eeecb9d55), [grouping](https://github.com/mimen/sproutcode/commit/de0febc4cef), [ownership](https://github.com/mimen/sproutcode/commit/27f8be2ec42), [mobile navigation](https://github.com/mimen/sproutcode/commit/505c5befd41) and [subscription switching](https://github.com/mimen/sproutcode/commit/14aefb187f1) share a long-lived bot model. <!-- features: bots bot-rails bots-tab owner-item -->
- **Shared threads.** [Bot collaborators](https://github.com/mimen/sproutcode/commit/e6323ee444c) use the fork's bot inbox to collect activity without waking the owners. <!-- features: collab -->
- **Personal workflows.** The [Codex adapter](../apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts) translates standalone `/q` and `/squeeze` to Codex skill mentions. The [Squeeze shortcut](../apps/web/src/components/chat/ForkQuestionsButton.tsx) needs a personal `/squeeze` skill. The [question shortcut](https://github.com/mimen/sproutcode/commit/285da28faa2), [new thread notices](https://github.com/mimen/sproutcode/commit/c0150a73c36), [push rules](https://github.com/mimen/sproutcode/commit/4a970fc35c7) and [timeouts](https://github.com/mimen/sproutcode/commit/5e46320b7f6) reflect how I route work. [Message drafts](https://github.com/mimen/sproutcode/commit/08a85411e83) depend on Comma. <!-- features: questions-button new-thread-notify urgent-picker-push stale-picker comma-drafts -->
- **Distribution and development.** [Desktop updates](https://github.com/mimen/sproutcode/commit/8d409a34c8b), the [iPhone channel](https://github.com/mimen/sproutcode/commit/2ba0f780c3c), [catalogs](https://github.com/mimen/sproutcode/commit/07a7d6c214e), [SDK compatibility](https://github.com/mimen/sproutcode/commit/efe721cf0eb) and [older test exceptions](../scripts/fork/legacy-mock-soup-allowlist.json) support this build. <!-- features: auto-update mobile-channel upstream-catalogs apple-speech-skip mock-allowlist -->
- **Local defaults.** This setup [preserves machine names](https://github.com/mimen/sproutcode/commit/18a254da346), [filters the provider environment](https://github.com/mimen/sproutcode/commit/c4c8fc43903), [defaults pull requests to the fork](https://github.com/mimen/sproutcode/commit/052b0c3da21) and walks an [ordered fallback list for text generation](../apps/server/src/textGeneration/forkTextGenerationFallbacks.ts) (defaulting to Gemini Helium → Claude Sonnet 5.6 → GPT-6.2 Sol) whenever the primary model is unavailable, out of usage or fails at runtime. <!-- features: env-name antigravity-env-strip fork-default-origin text-generation-fallbacks -->

- [Crash recovery](../apps/server/src/orchestration-v2/ForkCrashResumeReactor.ts) uses the fork’s [server jobs](../apps/server/src/forkServer.ts) to resume interrupted runs. <!-- features: crash-resume server -->

## Keeping the log current

The [contributor checks](../scripts/fork/rules.ts) protect the fork’s hooks. The [desktop identity](../apps/desktop/src/app/DesktopAppIdentity.ts) keeps the fork separate from upstream. <!-- features: fork-rules identity -->

Update the entry when a feature changes. Add the source, the smallest useful change, dependencies and any evidence. For a new standalone patch, record its base, date and test command. If upstream adopts it, link the upstream change and retire the fork's tag. [Log history](https://github.com/mimen/sproutcode/commits/main/.github/UPSTREAM.md) preserves earlier assessments.
