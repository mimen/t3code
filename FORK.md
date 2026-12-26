---
upstream: pingdotgg/t3code
sync_tags: v*-nightly.*
check: scripts/fork/check.sh
release: scripts/fork/release.sh
release_on: push
---

# SproutCode

Milad's unofficial fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code), rebuilt from upstream `v0.0.46-nightly.20261010.2908` on 2026-10-10. The pre-reset fork is archived on the `archive/fork-pre-reset-2026-10-10` branch.

Releases are built from `main` on the Mac Mini; installed fork apps download each one in the background and install it the next time the app quits; the in-app update button restarts into it sooner. The desktop app ships as "SproutCode": its own bundle id, profile, `~/.t3-fork` state directory, and update feed (prereleases on mimen/sproutcode, built and signed on the Mac Mini by `scripts/fork/release.sh`). The hourly hub Updates job merges each new upstream nightly tag once a night. Every push to `main` runs `.github/workflows/fork-release.yml`. The Desktop Linux runner checks the full history with `scripts/fork/check.sh`, then the Mini signs and releases the build, so merging to `main` is the whole ship step. Other threads working on `mimen/sproutcode` must notify T3 Fork Lead (`mcp:launch:e59422a9e0a67bdb061ead30066b9fe520f69a4972ce90b50df40fb8d160514e`, `mode: "queue"`) before pushing to `main` so branch and conflict hygiene stays with one owner. Upstream's own workflows are disabled on this repo. Nothing restarts the app on its own. Rules for changing anything here: the `fork` skill.

GitHub shows [the fork's README](.github/README.md) in place of upstream's untouched `README.md`. Update it and the [feature log](.github/UPSTREAM.md) in the same commit as any user-visible change. In the log, link the source, say what depends on the fork and date any test against upstream. Keep `features:` comments next to current entries on both pages. The [release check](scripts/fork/readme-check.sh) compares their tags with the table below. It cannot detect a stale description or prove a patch still applies. [How updates work](.github/UPGRADES.md) explains the merge and release process.

## Contents

| Section                                             | What it covers                                           |
| --------------------------------------------------- | -------------------------------------------------------- |
| [How to add to this fork](#how-to-add-to-this-fork) | Where to put code and how to prove it survived an update |
| [Upstream files](#upstream-files)                   | Why each shared file differs                             |

## How to add to this fork

1. Put behavior in a fork-owned file beside the caller. Keep shared client logic in `packages/client-runtime`. Give new settings, channels and migrations their own fork namespace. Keep upstream translation catalogs unchanged.
2. Add the smallest call or import upstream needs. Mark each separate edit with `// fork: <feature>` and add the path and reason below. Use a label from [features.ts](scripts/fork/features.ts).
3. Register what the user can do and the test that would fail if it disappeared. Commit the change, then run `node scripts/fork/prove.ts lost-features <id>` in a clean worktree. It runs the tests, removes the hooks temporarily and runs the tests again. Check which assertion failed. A feature that needs no edit in an upstream file still gets its own entry, with `labels: []`. There is nothing to remove then, and its test runs before every release.
4. When moving or retiring an edit, explain it on its own line in the commit message. For example, `Fork-Dropped: apps/server/src/server.ts moved the job registrations into forkServer.ts`. Prefer the reported edit ID over a whole path when other hooks share the file. After an upstream update the guard also lists upstream's changes that are not there as written. Read each one. Put it back if it is lost, or explain it with `Upstream-Dropped: <id> <why>`. It also names upstream's new code that calls something the fork has a rule about, such as "not for bots". Put the rule there too, or say why it doesn't belong with `Rule-Checked: <id> <why>`.

For example, [server.ts](apps/server/src/server.ts) calls `ForkServer.reactors.pipe(Layer.provide(layerPullRequestService))`. Add the next job in [forkServer.ts](apps/server/src/forkServer.ts). Registering every job separately in the upstream startup chain would make each change to that chain another merge to review.

If a hook needs more than six significant lines in one edit, move the branching and argument preparation behind a function or component. If the caller owns state you need, pass it through a narrow interface. Do not split one change into several edits to get past the limit.

Run `vp run check:changed` before pushing. On a rejected update, restore the missing behavior and rerun its test before explaining any intentional removal.

When both sides add imports, use Git's diff3 conflict style and try `node scripts/fork/resolveImports.ts --input path/to/conflicted.ts --output path/to/candidate.ts`. The candidate keeps both sets of named imports. Review their order and check for side effects before applying it. The tool leaves the original alone and refuses to overwrite an existing candidate.

## Upstream files

<!-- prettier-ignore-start -->
<!-- The formatter would pad this table to six times its size. -->

| Path | Why |
| --- | --- |
| `apps/server/src/orchestration-v2/Adapters/CodexAdapter.test.ts` | questions-button: verify Codex skill text; inbox: verify direct exposure of T3 questions; live-turn-guard: verify rejected user steers stay pending and hung app-server RPCs time out |
| `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts` | questions-button: normalize /q and /squeeze for Codex turns and steers; bots: `t3_code_bot_NN` turn/start entries; live-turn-guard: keep rejected user steers pending and bound app-server control/steer/rollback/fork RPCs with `withAppServerDeadline` |
| `apps/server/src/provider/agentContextBudget.json` | bots: MCP tool list budget for the bot actions and `t3_bot_status`; thread-project-move: `t3_thread_move_project` bytes; on conflict rerun `AgentContextBudget.test.ts`; fleet-search: `t3_thread_search` bytes; comma-drafts: `t3_comma_draft` bytes; inbox: verify the direct question tool; inbox: include the decision tools and provider guidance; inbox: `preview` on options; inbox: what counts as an update, its `kinds`, and the user's ratings; inbox: `calendar` on `t3_ask_user` and `requestId` on `t3_comma_draft`; inbox: conversation links for reply checks; scheduled-task-gate-script: account for `gateScript` tool schema bytes; today: account for the structured page in `t3_bot_status`; text-generation-fallbacks: account for `textGenerationModelSelection` and `forkTextGenerationFallbacks` on `t3_environment_preferences_update` |
| `apps/web/src/components/settings/settingsSearch.ts` | bots: the `/settings/bots` page path, label, nav entry and scope, and its search entries; branding: index sidebar artwork; text-generation-fallbacks: index text generation fallbacks |
| `apps/web/src/components/AppSidebarLayout.tsx` | branding: match the sidebar toggle contrast to the landscape |
| `apps/web/src/components/settings/AppearanceSettingsPanel.tsx` | branding: offer automatic and fixed day and night headers |
| `apps/web/src/components/SidebarStageBackdrop.tsx` | branding: re-export SproutLandscape as SidebarStageBackdrop for local time or a fixed preference |
| `apps/web/src/components/settings/SettingsPanels.tsx` | branding: show fork attribution in About and label the sidebar header setting; text-generation-fallbacks: render `ForkTextGenerationFallbacksRow` in Text generation |
| `apps/web/src/components/sidebar/SidebarChrome.tsx` | branding: show the wordmark and selected sidebar landscape |
| `apps/mobile/src/features/settings/ProviderAccount.tsx` | inbox: reuse account sign-in for Inbox requests |
| `apps/server/src/mcpApps/McpSignIn.test.ts` | bots: its settings layer goes after the replay harness, which exposes server settings |
| `packages/contracts/package.json` | bots: exports `forkBots.ts`, `forkBotQuestions.ts` and `forkBotHandoff.ts`; fleet-search: exports `forkFleetSearch.ts`; comma-drafts: exports `forkCommaDrafts.ts`; inbox: shared async decision schemas, `forkInboxFacts.ts` and `forkInboxList.ts`; collab: exports `forkCollab.ts`; today: export the briefing schema; text-generation-fallbacks: exports `forkTextGeneration.ts` |
| `apps/server/src/orchestration-v2/ProjectionStore.test.ts` | fleet-search: archived threads stay indexed |
| `apps/mobile-nitro/src/features/keyboard/CommandPalette.tsx` | bots: show bot identity and filter the palette to bots; today: open Today |
| `apps/mobile-nitro/src/features/keyboard/commandPaletteItems.ts` | bots: match bots by name, team and parent |
| `apps/mobile-nitro/src/features/thread/ComposerCommandMenu.tsx` | bots: show bot icons on @ results; settle-command: offers `/settle` |
| `apps/mobile-nitro/src/state/preferences.logic.ts` | bots: keep or dismiss bot suggestions on the device |
| `apps/mobile/src/features/keyboard/CommandPalette.tsx` | bots: show bot identity and filter the palette to bots; today: open Today |
| `apps/mobile/src/features/keyboard/commandPaletteItems.ts` | bots: match bots by name, team and parent |
| `apps/mobile/src/features/threads/ComposerCommandPopover.tsx` | bots: show bot icons on @ results |
| `apps/web/src/components/CommandPalette.logic.ts` | bots: search bot names and teams, with @ for bots only |
| `apps/web/src/components/CommandPaletteThreadItems.tsx` | bots: compose bot search results from the connected fleet |
| `apps/web/src/components/ThreadContextChip.tsx` | bots: render bot references with their own icon and label |
| `apps/web/src/components/chat/CollapsedComposerPromptPreview.tsx` | bots: preserve bot identity in a collapsed draft |
| `apps/web/src/components/chat/ComposerCommandMenu.tsx` | bots: show bot icons on @ results |
| `apps/web/src/components/composerContextPresentation.tsx` | bots: distinguish composer mentions from references in messages |
| `packages/client-runtime/src/composerThreadItems.ts` | bots: identify bot matches in the thread picker |
| `apps/mobile-nitro/src/features/thread/composerChips.ts` | bots: resolve bot references in native composer chips |
| `apps/mobile/modules/t3-composer-editor/ios/T3ComposerEditorView.swift` | bots: resolve bot references in native composer chips |
| `apps/mobile/src/native/T3ComposerEditor.ios.tsx` | bots: resolve bot references in native composer chips |
| `apps/mobile/src/native/T3ComposerEditor.native.tsx` | bots: resolve bot references in native composer chips |
| `apps/mobile-nitro/src/state/preferences.logic.test.ts` | bots: verify persistence of kept and dismissed suggestions |
| `apps/mobile/src/components/ComposerEditor.ios.test.tsx` | bots: isolate native editor fixtures from the bot lookup |
| `evals/mcp-tool-use/run.ts` | comma-drafts: exercise the Comma toolkit in MCP tool use evals; inbox: grade fields inside a list; the Opus 5.6 model row |
| `apps/mobile/src/features/threads/QuestionAttachments.tsx` | inbox: scope answers and attachments to the displayed request, including reported tasks |
| `apps/mobile/src/features/threads/thread-work-log.tsx` | inbox: show decision context, authors and revision times |
| `apps/mobile/src/components/ui/AppSymbol.android.tsx` | questions-button: squeeze droplet; inbox: map task, sign-in, mail and reply symbols for Android, and those in `forkInboxSymbols.ts` |
| `apps/mobile-nitro/src/routes.ts` | inbox: the Inbox's routes, the choice a picture gallery is for, and the decision a search result opens at; inbox: `forkLands` on the pull request route; today: Today view and return from linked requests |
| `packages/client-runtime/src/work-log/threadFeed.test.ts` | inbox: verify a previously collapsed decision remains reachable after paging |
| `apps/mobile-nitro/src/ui/ScrollPage.tsx` | inbox: a footer above the keyboard, and moving a lazy page to one of its blocks |
| `apps/mobile-nitro/src/features/thread/Timeline.tsx` | inbox: draws `ForkQuestionRow`; show decision context, authors and revision times |
| `apps/mobile/src/features/threads/SecretRequestCard.tsx` | inbox: guard and refresh secure responses; inbox: takes the header of an Inbox page |
| `apps/mobile/src/lib/filePreview.test.ts` | inbox: isolate native draft controls |
| `apps/server/src/provider/ProviderAuthService.test.ts` | inbox: verify flow isolation and safe sign-in completion |
| `packages/contracts/src/providerSetup.ts` | inbox: bind an optional decision to provider sign-in |
| `AGENTS.md` | fork block at the top |
| `apps/server/src/orchestration-v2/ShellStream.test.ts` | inbox: propagate decision changes without per-token updates |
| `apps/server/src/orchestration-v2/ShellStream.ts` | inbox: propagate decision changes without per-token updates |
| `apps/server/src/mcp/McpToolExposure.ts` | inbox: expose questions to fixed-tool ACP clients |
| `packages/provider-core/src/server/mcpSession.ts` | inbox: register questions directly for Codex |
| `apps/web/src/components/settings/ProviderAuthenticationSection.tsx` | inbox: resume a decision after the requested sign-in succeeds |
| `apps/mobile-nitro/src/features/settings/ProvidersScreen.tsx` | inbox: reuse account sign-in for Inbox requests |
| `packages/client-runtime/src/state/threadRequests.test.ts` | inbox: which question the composer answers, and unsent replies that outlive it |
| `apps/mobile-nitro/src/state/composerAttachments.ts` | inbox: expose attachment drafts for cleanup and recovery across request revisions |
| `apps/mobile-nitro/src/state/threadRequests.ts` | inbox: select asynchronous questions, scope answer drafts to the active request, and keep unsent replies to a closed question |
| `apps/mobile-nitro/src/state/composerDrafts.ts` | inbox: a removed environment takes its unsent replies with it |
| `apps/mobile-nitro/src/state/threadRun.ts` | inbox: the composer edits the attached reply's draft |
| `apps/mobile-nitro/src/features/home/HomeScreen.tsx` | inbox: a row on top of Chats opens the Inbox, and threads show its counts; bots: `useForkHomeSections` puts Needs you and Bots above the threads; today: open Today from Chats |
| `packages/shared/src/t3McpToolPresentation.ts` | inbox: name question tools; bots: `t3_bot_status` and `t3_thread_move_project` copy |
| `packages/provider-core/src/server/orchestrationInstructions.ts` | inbox: route human decisions to shared tools and show the ACP question format; the inbox rules in their own section, under Codex's per-entry cap |
| `packages/provider-pi/src/server/mcpExtensionSource.test.ts` | inbox: compare the delegation section, which follows the inbox rules |
| `packages/contracts/src/terminal.ts` | inbox: bind a terminal launch to the reviewed request and revision |
| `packages/client-runtime/src/state/threadStatus.ts` | inbox: distinguish blocking input from asynchronous requests |
| `packages/client-runtime/src/state/threadInbox.ts` | inbox: retain Working while answering is optional |
| `packages/client-runtime/src/state/entities.test.ts` | inbox: verify question status and Working placement |
| `apps/mobile/src/features/terminal/ThreadTerminalRouteScreen.tsx` | inbox: display the dedicated session for a reviewed access action |
| `apps/mobile-nitro/src/features/terminal/ThreadTerminalScreen.tsx` | inbox: display the dedicated session for a reviewed access action |
| `apps/server/src/orchestration-v2/ProviderSessionManager.ts` | inbox: validate the live tool credential for the requesting thread |
| `apps/server/src/orchestration-v2/ProviderSessionManager.test.ts` | inbox: verify active and stale Inbox credentials |
| `packages/client-runtime/src/state/threadRequests.ts` | inbox: select an asynchronous question without blocking chat |
| `apps/web/src/components/chat/usePendingThreadRequests.ts` | inbox: the composer answers the attached question, and a card answers its own |
| `apps/web/src/components/chat/TimelineWorkEntryRow.tsx` | inbox: draw a question where it was asked |
| `apps/web/src/components/chat/MessagesTimeline.logic.ts` | inbox: keep questions, the message before an open one, and linked work visible in folds |
| `apps/web/src/components/CommandPalette.tsx` | inbox: open Inbox from the palette; today: open Today |
| `apps/web/src/components/ChatView.tsx` | inbox: pass open questions to the conversation and the composer, and give the composer back for what only a message can carry; bots: no usage-limit banner on a bot's thread; settle-command: runs `/settle` |
| `apps/server/testkit/story/ThreadCommands.ts` | inbox: exercise the Inbox command in stories |
| `apps/server/testkit/story/Runner.ts` | bots: `forkBots` runs `ForkBotRetryReactor` in a story and rebuilds it on a restart |
| `apps/server/testkit/ProviderReplayHarness.ts` | bots: exposes server settings, which the bot reactors read |
| `apps/mobile-nitro/src/features/thread/UsageLimitRecoveryCard.tsx` | bots: not shown on a bot's thread |
| `apps/mobile/src/features/threads/UsageLimitRecoveryCard.tsx` | bots: not shown on a bot's thread |
| `apps/server/src/orchestration-v2/ThreadFind.ts` | inbox: search decision context and answers |
| `apps/server/src/orchestration-v2/ThreadFind.test.ts` | inbox: search decision context and answers |
| `apps/mobile/src/state/question-attachments.ts` | inbox: keep reported task attachment drafts independent of runtime questions |
| `apps/mobile/src/state/thread-task-permissions.test.ts` | inbox: isolate native dependencies and test task replies and stale dismissals |
| `apps/mobile/src/state/use-selected-thread-requests.ts` | inbox: one request per caller, unsent replies outlive a closed question, and typed answers mirror the composer; answer drafts live in `fork-answer-drafts.ts` |
| `apps/mobile/src/features/threads/ThreadRouteScreen.tsx` | inbox: reads the open questions for the conversation and composer; bots: the header says when a bot waits for a subscription |
| `apps/mobile/src/features/threads/floating-working-control.tsx` | inbox: an arrow on the pill that goes to a question off screen |
| `apps/mobile/src/features/threads/floating-working-status.ts` | inbox: an arrow on the pill that goes to a question off screen |
| `apps/mobile/src/features/threads/PendingUserInputCard.tsx` | inbox: render the decision context; inbox: option pictures |
| `apps/mobile-nitro/src/features/thread/ThreadScreen.tsx` | inbox: questions are cards in the conversation; the pill above the composer goes to one off screen; position the list at a decision; bots: the header says when a bot waits for a subscription |
| `apps/mobile-nitro/src/features/thread/RequestCards.tsx` | inbox: display question context, sign-ins and option pictures in a form of several questions |
| `apps/mobile-nitro/src/features/thread/AttachmentStrip.tsx` | questions-button: offer Squeeze in the composer menu |
| `apps/mobile-nitro/src/features/thread/Composer.tsx` | questions-button: send /squeeze on empty drafts; inbox: `run.reply` makes the draft, its dictation and its files an answer to a question; settle-command: runs `/settle` |
| `apps/mobile-nitro/src/features/thread/composerLocalCommands.ts` | inbox: a question in the conversation does not block `/fork`; settle-command: runs `/settle` |
| `apps/desktop/src/app/DesktopStatePaths.ts` | identity: default state directory from `FORK_IDENTITY` |
| `apps/desktop/src/app/DesktopUserData.ts` | identity: Electron profile directory from `FORK_IDENTITY` |
| `apps/desktop/src/app/DesktopEnvironment.ts` | identity: packaged app display name from `FORK_IDENTITY` |
| `apps/desktop/src/updates/DesktopUpdates.ts` | auto-update: install a background download on quit, so an unclicked button never strands a Mac |
| `apps/desktop/src/updates/DesktopUpdates.test.ts` | auto-update: background download only offers an update the selected track accepts |
| `apps/desktop/src/updates/updatesTestHarness.ts` | auto-update: harness records setAutoDownload so tests can assert it |
| `apps/desktop/src/app/DesktopEnvironment.test.ts` | identity: expects the fork's paths and name |
| `apps/desktop/src/app/DesktopUserData.test.ts` | identity: expects the fork's profile directory |
| `scripts/i18n-check.ts` | upstream-catalogs: accepts every app but checks only desktop's catalogs; web and mobile stay identical to upstream's, and fork copy renders its English source |
| `scripts/build-desktop-artifact.ts` | bundle id and nightly product name from `FORK_IDENTITY`; apple-speech-skip: skipped on a pre-26 SDK |
| `scripts/build-desktop-artifact.test.ts` | identity: expects the fork's bundle id |
| `apps/desktop/src/app/DesktopAppIdentity.test.ts` | identity: expects the fork's profile and name |
| `apps/desktop/src/app/DesktopClerk.test.ts` | identity: expects the fork's profile directory |
| `packages/shared/package.json` | one-shot: `./forkOneShot` subpath export; device-sender: `./forkUserDevice` subpath export |
| `apps/server/src/orchestration-v2/ProviderTurnStartService.ts` | bots: recovery handoff passes the bot thread so scheduled fresh runs bound history; live-turn-guard: note failed delegated completion wakes on the parent's next turn via `forkUndeliveredDelegatedTasks.ts` |
| `apps/server/src/orchestration-v2/restartSteerPrompt.ts` | one-shot: prepends the hidden instruction to the provider text; device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/serverSettings.ts` | env-name: migrates saved environment names before other migrations rewrite the settings file |
| `apps/server/src/server.ts` | stale-picker: closes abandoned pickers; server: starts the services and jobs in `forkServer.ts`; collab: includes the collaboration reactor; crash-resume: resumes interrupted agents |
| `packages/contracts/src/orchestratorMcp.ts` | one-shot: `settleWhenDone` on `create_threads` entries; bots: `inbox` send mode and delivery, so `runId` and `status` are optional; bots: `ownerBotThreadId` list filter, and `ownerBotThreadId` and `archived` on list items; bots: optional `forkBot` payload on `t3_thread_import`; scheduled-task-model: `modelSelection` on scheduled task list/create/update schemas; collab: `coOwnerBotThreadIds` on list items; scheduled-task-gate-script: expose optional `gateScript` on `schedule_task` and `list_scheduled_tasks` |
| `apps/server/src/mcp/OrchestratorMcpService.ts` | one-shot: `create_threads` attaches the record; bots: `t3_thread_send` hands `mode: "inbox"` to `forkBotInboxSend`; bots: `t3_thread_list` filters by owning bot thread or lists open threads with none; list items carry `ownerBotThreadId` and `archived`; comma-drafts: thread reads summarize a `comma_draft` item; scheduled-task-model: expose and update `modelSelection` on scheduled tasks; cross-project-delegate: allow local `delegate_task` to target another local project; collab: list items carry `coOwnerBotThreadIds`; scheduled-task-gate-script: pass `gateScript` through `scheduleTask`/`listScheduledTasks` behind `requireGateScriptAccess` |
| `apps/server/src/mcp/OrchestratorMcpService.test.ts` | bots: `t3_thread_send` results carry an optional `runId` because inbox sends start no run, so the reused-key test asserts it |
| `apps/server/src/cli/thread.ts` | bots: `thread send --wait` follows a run only when the send names one; cli-send-mode: `--mode <auto\|queue\|inbox>` forwards directly to `t3_thread_send` without touching pending questions |
| `apps/server/src/workflows/WorkflowAgentLinks.ts` | bots: a linked send that names no run fails the step; live-turn-guard: treat `thread_not_found`/`run_not_found` as stopped in `result()` via `forkWorkflowReliability.ts` |
| `apps/server/src/mcp/toolkits/project/tools.ts` | one-shot: `settleWhenDone` on `t3_thread_launch`; thread-project-move: `t3_thread_move_project` tool |
| `apps/server/src/mcp/toolkits/project/handlers.ts` | one-shot: `t3_thread_launch` attaches the record; thread-project-move: `t3_thread_move_project` handler; bots: a bot thread owns the thread it launches; bots: recreate migrated non-webhook bot schedules on `t3_thread_import` via `forkBotImport.ts` |
| `apps/server/src/mcp/toolkits/project/handlers.test.ts` | one-shot: a launch settles its thread when done only when asked to |
| `apps/server/src/mcp/toolkits/orchestrator/handlers.ts` | bots: a bot thread owns the threads `create_threads` starts; bots: forward `t3_thread_send` targeting a departed bot thread to its destination machine via `forkBotRedirect.ts`; scheduled-task-model: forward `modelSelection` on `schedule_task` updates; scheduled-task-gate-script: forward `gateScript` on `schedule_task` |
| `apps/web/src/components/chat/ComposerControlsBar.tsx` | one-shot: renders the draft toggle as the first resting block |
| `apps/web/src/components/ChatView.browser.test.tsx` | live-turn-guard: a failed message with only an image offers Copy message too |
| `apps/web/src/components/chat/useComposerSend.ts` | one-shot: send path adds the record to a first message; settle-command: runs `/settle`; live-turn-guard: offer Copy message when an attachment-only send fails after drafting new text |
| `apps/server/src/auth/EnvironmentAuth.ts` | device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/auth/utils.ts` | device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/orchestration-v2/EffectWorker.ts` | device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/orchestration-v2/Orchestrator.ts` | device-sender: carried upstream #20112, drop on merge; bots: `thread.bot.set`, `thread.bot.report`, `thread.bot.item.snooze` and `thread.bot.inbox` commands, reducer and event; bots: keep fresh-session scheduled runs as the active conversation on bot threads and verify `t3_bot_status` session ownership; cross-project-delegate: honor optional `projectId` on `delegated_task.request`; thread-project-move: adopt-folder keeps a thread's own folder when asked; bots: `thread.owner.set` command and reducer; bots: `thread.bot.reply` command and reducer; comma-drafts: `comma_draft.record` command and its dispatch; inbox: dedupe retries, stamp responses, check sign-in, landing; bots: typing to a bot stamps `botChatAt`, and settling or un-settling ends or reopens that chat without settling the bot; bots: skip `fork-bot-inbox:` steers in `notifyDroppedSteerSenders` so `ForkBotInboxReactor` requeues them without bounce wakes; bots: `ForkBotLimits` places a bot thread before its run starts or queues, queues work behind a limited run, and `resumeForkBot` lets its reactor move waiting work; inbox: `forkOffer` on `runtime-request.respond` takes the times the user picked, and a Comma draft can take an answered request's place (`forkFollows`); collab: `thread.owner.edit`; inbox: `releaseUnattendedHolds` releases held Inbox answers |
| `apps/server/src/orchestration-v2/contextBoundary.ts` | bots: scheduled fresh-context runs advance the context boundary and compaction retirement on bot threads |
| `apps/server/src/orchestration-v2/ProviderTurnControlService.ts` | device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/orchestration-v2/ThreadLaunchService.ts` | device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/orchestration-v2/ThreadManagementService.ts` | inbox: `forkOnlyRunning` makes a steer fail instead of starting a turn, so inbox notes wait; device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/orchestration-v2/ThreadManagementService.test.ts` | inbox: an inbox note does not start a turn on an idle thread |
| `apps/server/src/ws.ts` | device-sender: carried upstream #20112, drop on merge; bots: `fork.bots.list`, `fork.bots.queue` and `fork.bots.questions` handlers; inbox: `fork.inbox.*` handlers; comma-drafts: `fork.commaDrafts.act` and `fork.commaDrafts.history` handlers; inbox: `checksLanding` asks the host for the head before an approval to land |
| `apps/server/src/ws.test.ts` | device-sender: carried upstream #20112, drop on merge |
| `packages/contracts/src/orchestrationV2.ts` | device-sender: carried upstream #20112, drop on merge; bots: `botId`, `botReport`, `latestRunAgentSent`, `thread.bot.*` and its event; cross-project-delegate: optional `projectId` on `delegated_task.request`; thread-project-move: `keepWorktreePath` on `thread.project.adopt-folder`; bots: `ownerBotThreadId` and `thread.owner.set`; bots: `botReply` and `thread.bot.reply`; bots: shell fields in the shell patch; comma-drafts: `comma_draft` turn item and `comma_draft.record` internal command; inbox: decisions and authors; bots: /here sender attribution; bots: `botChatAt` on threads and shells; bots: `botLimit` on threads and shells; inbox: `forkTalk` on items, `forkInboxTalk` on messages; inbox: `forkLand` on the respond command and `forkLanding` on its item; inbox: `briefings` on `thread.bot.report`; inbox: `forkCalendar` on a question, `forkOffered` on its item, `forkOffer` on the answer (`forkCalendar.ts`); collab: `coOwnerBotThreadIds` and `thread.owner.edit`; today: publish a daily briefing with a bot report |
| `packages/contracts/src/orchestrationV2ShellWire.ts` | bots: wire policy keeps the fork's bots shell fields; collab: `coOwnerBotThreadIds` |
| `packages/provider-core/src/server/runtimeInstructions.test.ts` | device-sender: carried #20112 `withUserDevice` tests beside upstream's; bots: the bot section comes last |
| `packages/provider-core/src/server/runtimeInstructions.ts` | bots: `botInstructions` as the last section |
| `packages/provider-core/src/server/subagentProjection.ts` | bots: subagent children start with no bot or bot state; collab: a subagent drops the co-owners |
| `apps/web/src/components/auth/PairingRouteSurface.tsx` | pairing-hash: submits a pairing token that arrives by hashchange (dada3d110b) |
| `apps/web/src/routes/_chat.index.tsx` | bots: a launch onto the index opens the Chief of staff thread before any draft starts |
| `apps/web/src/state/shell.ts` | bots: `catalogIsComplete` exported, so the launch to the Chief of staff waits for a complete catalog |
| `apps/mobile/src/features/threads/ThreadDetailScreen.tsx` | inbox: questions are cards in the conversation, answered from `ForkReplyComposer`; the pill above the composer goes to one off screen; settle-command: runs `/settle` |
| `apps/web/src/components/Sidebar.tsx` | bots: bot threads split off first, the Bots section and its group headers, card layout, Bot menu dispatch; bots: a bot group header gets its Show all toggle; bots: the bot menu lists a bot's owned threads; bots: threads nested under their bot leave Pinned, Active and Working, and keep pin and snooze in their menu. Inbox: keep the global link and request count under search; no-project-label: no-project threads get no display name, and their title joins the time's line; bots: a Needs you section on top; a bot the user chats with joins the thread lists as an ordinary row, and settling it never opens another bot; flat-settled: omit group outlines in Settled |
| `apps/web/src/components/Icons.tsx` | comma-drafts: iMessage and Gmail service marks for draft cards |
| `vite.config.ts` | mock-allowlist: fork tests written before upstream banned mocks are exempt via `scripts/fork/legacy-mock-soup-allowlist.json`; port them to Story and shrink that list |
| `apps/web/src/components/Sidebar.logic.ts` | bots: `bots` section, `bots-header` and `bot-group:` markers, which take no drops; bots: `needs` section, `needs-header` marker and open chats under Bots; settling a bot chat moves on to the next thread |
| `apps/web/src/components/Sidebar.drag.ts` | bots: `bots` group, height sampling, re-emitted bots block; bots: `needs` group |
| `apps/web/src/components/sidebar/SidebarListMarkers.tsx` | bots: exports `SortableSidebarMarker` |
| `apps/mobile/src/features/threads/thread-list-items.tsx` | compact-status: `ThreadRowStatus` drops its words in the icon-only form; no-project-label: no icon or name for a thread without a project; bots: a bot in Chats keeps its icon; owner-item: the Owner item draws the owning bots; pin-chip: a pinned group's heading carries the pin, not its rows; collab: an Owners submenu in the thread menu |
| `apps/mobile-nitro/src/features/home/ThreadListRow.tsx` | compact-status: the status drops its words in the icon-only form; inbox: carry the search match to the thread; no-project-label: no icon or name for a thread without a project; bots: a bot among the threads keeps its icon; owner-item: both cards draw the owning bots; pin-chip: rows in a group draw no pin; collab: an Owners submenu in the thread menu |
| `apps/mobile-nitro/src/features/home/ThreadRowLines.tsx` | bots: a bot among the threads keeps its icon; owner-item: the Owner item draws the owning bots |
| `apps/mobile/src/features/home/HomeScreen.tsx` | inbox: `ForkInboxLink` where the Inbox has no tab, and thread counts from its list; bots-tab: `useForkBotsTabProps` filters the list to the tab it is drawn in; bots-tab: on Bots, `useForkBotsTab` swaps in the bot tree, the usual bots above it, row renderer, and the frame that indents owned rows and leads search rows with their bot; bots: `useForkNeedsYou` lifts threads waiting on the user into a section on top of Chats |
| `apps/web/src/components/threadActionMenu.logic.ts` | bots: Bot submenu splice and menu ids |
| `apps/server/src/mcp/toolkits/thread/tools.ts` | bots: `set_bot` and `clear_bot` actions with a `botId` input; `t3_bot_status` in the toolkit; fleet-search: `t3_thread_search` description, `picker` source, and `author` on hits; bots: `set_owner` and `clear_owner` organize actions; inbox: register scoped decision tools; collab: `add_owner` and `remove_owner` |
| `apps/server/src/mcp/toolkits/core.test.ts` | strict-thread-target: merge, cancel, and model change with `threadIds` stay off the caller; fleet-search: a picker hit keeps `author` and time on the wire |
| `apps/server/src/mcp/toolkits/orchestrator/tools.ts` | bots: `t3_thread_send` describes `inbox`; scheduled-task-gate-script: accept optional `gateScript` on `schedule_task` |
| `apps/web/src/hooks/useScratchProject.ts` | scratch-machine: a remembered machine wins over the primary environment for no-project threads |
| `apps/web/src/hooks/useScratchProject.test.ts` | scratch-machine: injects the remembered machine and covers its precedence |
| `apps/web/src/components/chat/useDraftEnvironmentRouting.ts` | scratch-machine: switching a no-project draft's machine remembers it |
| `apps/web/src/components/chat/ComposerAttachmentStrip.tsx` | inbox: allow attachment previews without snapshot or annotation actions |
| `apps/web/src/components/chat/ComposerPrimaryActions.tsx` | inbox: use the shared reply and completion actions for human tasks |
| `apps/web/src/components/chat/ChatComposer.tsx` | questions-button: renders `/q` and `/squeeze` beside attach, `/here` in a bot's thread, and sends it through the composer's submit path; inbox: name the question being answered, hold a reply that cannot be sent, and show what waits on the thread; settle-command: runs `/settle` |
| `packages/contracts/src/rpc.ts` | bots: `fork.bots.list`, `fork.bots.queue` and `fork.bots.questions` RPCs; inbox: `fork.inbox.*` RPCs; comma-drafts: `fork.commaDrafts.act` and `fork.commaDrafts.history` |
| `packages/contracts/src/settings.ts` | bots: `forkBotsDirectory`, `forkBotHubUrl` and `forkBotHubBearer` server settings, `forkBotRowLayoutV2` client setting; new-thread-notify: `forkNewThreadNotifyThreadId` server setting; bots: `forkBotFallbacks` server setting; text-generation-fallbacks: `forkTextGenerationFallbacks` server setting |
| `apps/server/src/auth/RpcAuthorization.ts` | bots: `fork.bots.list`, `fork.bots.queue` and `fork.bots.questions` read scope; inbox: `fork.inbox.*` read scope; comma-drafts: `fork.commaDrafts.act` and `fork.commaDrafts.history` need operate; inbox: a `terminalWrite` carrying `forkInboxAction` also needs operate |
| `apps/server/benchmarks/WireTransferBenchmarkLayers.integration.ts` | device-sender: carried upstream #20112, drop on merge |
| `apps/server/src/orchestration-v2/ProjectionControlReads.test.ts` | inbox: `ownsMcpCredential` in the session mock |
| `apps/server/src/observability/RpcInstrumentation.ts` | bots: `fork.bots.list`, `fork.bots.queue` and `fork.bots.questions` instrumentation entries; inbox: `fork.inbox.*`; comma-drafts: `fork.commaDrafts.act` and `fork.commaDrafts.history` |
| `apps/server/src/orchestration-v2/ProjectionStore.ts` | inbox: read pending report IDs to avoid duplicate promotions; bots: `thread.bot-set` keeps `updatedAt`; shells copy `botId` and `botReport` without its queue items, and derive `latestRunAgentSent` in memory and in SQL; bots: shells copy `ownerBotThreadId`; bots: shells copy `botReply`; bots: shells copy `botChatAt`; bots: shells copy `botLimit`; bots: `UsageLimitRecoveryWorker` candidates leave out bot threads; collab: shells carry `coOwnerBotThreadIds`; live-turn-guard: exclude already-armed subagents of settled/archived/deleted parents from limit recovery |
| `apps/server/src/relay/AgentAwarenessRelay.test.ts` | urgent-picker-push: verify which waits reach the relay |
| `apps/server/src/relay/AgentAwarenessRelay.ts` | bots: `thread.bot-set` raises no awareness; urgent-picker-push: pickers pass `forkGatePickerPush` before publishing; reads `ThreadManagementService` through `Effect.serviceOption` |
| `apps/server/src/orchestration-v2/ThreadForkService.ts` | bots: a forked child drops bot state (`botId`, `botReport`, `botReply`, `ownerBotThreadId`, `botInbox`, `botChatAt`); bots: a forked child drops `botLimit`; collab: a fork drops the co-owners |
| `apps/server/src/orchestration-v2/ThreadForkService.test.ts` | bots: expects the fork's bot state cleared |
| `apps/server/src/orchestration-v2/runtimeLayer.test.ts` | bots: bot set, report, and clear keep `updatedAt` and survive settle, and an ask's snooze survives a rebuild and a re-send; thread-project-move: cross-folder move tests, appended at the end |
| `apps/server/testkit/OrchestratorScenario.ts` | bots: `thread.bot.set`, `thread.bot.report`, `thread.bot.item.snooze` and `thread.bot.inbox` in the command switch; bots: `thread.owner.set` in the command switch; bots: `thread.bot.reply` in the command switch; inbox: `fork.inbox.act` in the command switch; collab: `thread.owner.edit` in the command switch |
| `apps/server/src/orchestration-v2/RunExecutionService.ts` | bots: reads the bot brief into the turn input; collab: a thread several bots own gets `forkCollabInstructions`; live-turn-guard: retry failed run-start finalization writes in service scope via `forkFinalizationRetry.ts` |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` | bots: role follows the shared operating guidance in `systemPrompt.append`; `t3_bot_status` on the read-only allow list; inbox: prefer T3 questions and route connected Inbox tools in Claude Plan mode; live-turn-guard: keep rejected user steers pending instead of marking them completed |
| `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts` | bots: launch helper takes turn overrides; bot brief tests; inbox: prefer T3 questions and route connected Inbox tools in Claude Plan mode |
| `apps/server/src/mcp/toolkits/thread/handlers.ts` | bots: `set_bot` and `clear_bot` on `t3_thread_organize`; `t3_bot_status` handler; bots: `set_owner` and `clear_owner` dispatch `thread.owner.set`; inbox: register scoped decision tools and exclude non-blocking message-mode Inbox requests from `t3_pending_request` list; collab: `add_owner` and `remove_owner` dispatch `thread.owner.edit` |
| `packages/provider-core/src/server/ProviderAdapter.ts` | bots: `botInstructions` on the turn input |
| `packages/provider-acp/src/server/adapter.ts` | bots: passes `botInstructions` to runtime instructions; live-turn-guard: emit `background_work.lost` on idle exit, report steer acceptance, and check deferred/continuation prompt outcomes via `forkAcpReliability.ts` |
| `packages/provider-cursor/src/server/adapter.ts` | bots: passes `botInstructions` to runtime instructions |
| `packages/provider-muse/src/server/adapter.ts` | bots: passes `botInstructions` to runtime instructions |
| `packages/provider-opencode/src/server/adapter.ts` | bots: carries `botInstructions` into the system prompt |
| `packages/provider-opencode/src/server/v2/adapter.ts` | bots: passes `botInstructions` to runtime instructions |
| `packages/client-runtime/package.json` | bots: `./state/fork-bots` subpath export; inbox: export shared decision links and the list rules, `./state/fork-inbox-list`; bots: `./state/fork-bots-section` subpath export, the bots section logic web and mobile share; inbox: `./state/fork-inbox-{actions,atoms,phone,session,text}`, the Inbox logic web and both phone apps share; inbox: `./state/fork-inbox-{briefings,requests}`, what the Reports section and a report's requests do on every client; inbox: `./state/fork-calendar*` and `./state/fork-times`; today: export the shared briefing views |
| `packages/client-runtime/src/state/models.ts` | bots: `botId`, `botReport`, and `latestRunAgentSent` on thread shells; bots: shells carry `botReply`; bots: shells carry `ownerBotThreadId`; bots: shells carry `botChatAt`; bots: shells carry `botLimit`; collab: `coOwnerBotThreadIds` on thread shells |
| `packages/client-runtime/src/state/orchestrationV2Projection.ts` | bots: applies `thread.bot-set` |
| `packages/client-runtime/src/operations/commands.ts` | bots: give `forkCommands.ts` upstream's own sender; inbox: `startTurn` passes `forkInboxTalk` and `forkBotResolutions`, `respondToThreadUserInput` passes `forkLand`, `forkOffer` and `forkRevision` |
| `packages/client-runtime/src/state/threadCommands.test.ts` | bots: a bot or owner change is dropped when the history was rewound |
| `packages/client-runtime/src/state/threadCommands.ts` | bots: `setBot` command and optimistic update, `snoozeBotItem` command; inbox: `actOnInbox` command; collab: `editOwner` command and optimistic update |
| `packages/client-runtime/src/state/threadShellUpdates.ts` | bots: optimistic settle and un-settle of a bot chat follow the server rule |
| `apps/web/src/components/sidebar/SidebarThreadGroup.tsx` | bots: a bot section's groups stay pinnable, since upstream's `threadGroupPinnable` only takes its own sections, and so do its Needs you groups; pin-chip: a pinned group's heading carries the pin |
| `apps/web/src/components/sidebar/SidebarThreadRow.tsx` | bots: a card with a `bot` view sits on the tray at the old bot row's height, with a fixed-width status slot and an icon-only Settle, draws bot items and status (an asking bot keeps the row status), dims, adds a hover-card line; exported `RelativeTimeLabel`; bots: a bot row's hover action sits beside Settle; compact-status: status words carry `data-status-text` and hide in the icon-only form; bot-rails: a bot row draws `ForkBotRail`; pin-chip: the pin draws where the layout puts the Pin item (folder and outline rows keep it fixed and hide it when Pin is hidden); no-project-label: no icon for a thread without a project; bots: a bot among the threads carries its own icon; owner-item: the Owner item draws the owning bots where the layout puts it; pin-chip: rows of a pinned group draw no pin |
| `apps/web/src/components/chat/ChatHeader.tsx` | bots: renders the bot breadcrumb; bots: an owned thread's header names its owning bot |
| `apps/web/src/components/CommandPaletteThreadActions.tsx` | bots: leaves the Bot submenu out of the palette, where a bare bot name read like a jump to that bot |
| `apps/web/src/components/settings/SettingsSidebarNav.tsx` | bots: the Bots nav icon |
| `apps/web/src/routeTree.gen.ts` | bots: generated entries for the fork-owned `/settings/bots`, `/bots/questions`, and `/bots/map` routes; today: generated route for /bots/today |
| `apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx` | bots: exports `OptionRadio` for the bot questions view; inbox: render the decision context and draw a question card in the conversation |
| `apps/web/src/contextMenuFallback.ts` | bots: `bot` icon for the Bot submenu |
| `apps/web/src/hooks/useThreadActionMenu.ts` | bots: Bot submenu state and dispatch; bots: the bot menu lists a bot's owned threads |
| `apps/web/src/hooks/useThreadActionMenu.test.ts` | bots: mocks the bots state module |
| `packages/client-runtime/src/threadRowLayout.ts` | bots: bot item ids parse and type as row items, and `DefaultStoredLayout` is exported; compact-status: Time and status takes an icon-only form, and `forkCompactStatus.ts` is re-exported; pin-chip: a Pin item sits in the defaults, and `forkPinStoredLayout` (in `forkPinChip.ts`) gives layouts saved before it the pin where it was drawn; no-project-label: re-exports `forkNoProject.ts`; owner-item: an Owner item sits in the defaults, and `forkOwnerStoredLayout` (in `forkOwnerItem.ts`) puts it first on the bottom line of layouts saved before it |
| `apps/mobile/src/features/settings/SettingsThreadRowsRouteScreen.tsx` | owner-item: the item picker pictures sample owners |
| `apps/mobile-nitro/src/features/home/ThreadListParts.tsx` | pin-chip: a pinned group's heading carries the pin |
| `packages/client-runtime/src/state/threadGroups.ts` | owner-item: mobile group rows show the owning bots after the title |
| `apps/web/src/components/settings/SidebarRowLayoutRow.tsx` | bots: the editor edits the layout a `ForkRowLayoutTargetContext` names, with its labels, icons, and preview; editor exported |
| `apps/web/src/components/chat/MessagesTimeline.browser.test.tsx` | audio-seek: check the scrubber as recording duration becomes known |
| `apps/web/src/components/files/AudioPreview.tsx` | audio-seek: the inline audio chip renders the fork scrubber between its name and its time |
| `apps/web/src/components/chat/MessagesTimeline.tsx` | bots: an unseen reply on a bot thread opens in view; inbox: jump to answers and linked work across history pages, mark the passage of an open question, and go to one out of view |
| `apps/mobile/eas.json` | mobile-channel: the `fork` build and submit profiles |
| `apps/mobile/app.config.ts` | mobile-channel: an `APP_VARIANT=fork` with its own name, bundle id, Apple team and Expo project (identity in `app.config.fork.ts`); issue #4 |
| `apps/server/src/orchestration-v2/ThreadSearch.ts` | fleet-search: an agent's search reads archived threads, sent-in messages, question-card answers, picker answers and the messages of title-matched threads, tags each hit's author, and ranks the user's words first; inbox: include Inbox decisions in thread search |
| `apps/server/src/orchestration-v2/ThreadSearch.test.ts` | fleet-search: an agent's search also returns a title-matched thread's message |
| `apps/server/src/orchestration-v2/messageSearchIndex.ts` | fleet-search: the index holds messages agents send in; exports foldedMessageSearchText; fleet-search: archived threads stay in the index, and `searchableThreadCondition` takes `includeArchived` |
| `apps/server/src/persistence/Sqlite.ts` | fleet-search: one-time index upgrade after migrations; bots: ensure fork-owned projection indexes via `forkSqliteIndexes.ts` |
| `apps/server/src/persistence/Migrations/069_ThreadMessageSearch.test.ts` | fleet-search: expects sent-in notices indexed |
| `apps/server/src/mcp/McpHttpServer.ts` | comma-drafts: registers the `t3_comma_draft` toolkit; strict-thread-target: `refusesUnknownKeys` marks the tools in `forkStrictTools.ts` strict as every toolkit registers |
| `apps/server/src/orchestration-v2/runtimeLayer.ts` | comma-drafts: provides `CommaDrafts`; bots: provides `ForkBotLimits` to the orchestrator |
| `apps/server/src/provider/AgentContextBudget.test.ts` | comma-drafts: mocks `CommaDrafts` |
| `packages/contracts/src/clientRpcPermissions.ts` | comma-drafts: `fork.commaDrafts.act` and `fork.commaDrafts.history` need operate |
| `packages/client-runtime/src/state/server.ts` | comma-drafts: `actOnCommaDraft` and `getCommaDraftHistory` commands |
| `packages/client-runtime/src/work-log/threadFeed.ts` | comma-drafts: `comma_draft` is standalone, with icon, title, preview, and `isCommaDraftActivityGroup`; inbox: link and date replies to visible decision cards; inbox: match decision IDs in collapsed work; inbox: link delayed answers to their original question |
| `packages/shared/src/turnFoldReplies.ts` | comma-drafts: `comma_draft` counts as an interactive card; inbox: keep the message before an open question |
| `apps/web/src/session-logic.ts` | comma-drafts: `comma_draft` is a standalone, persistent card; inbox: keep linked work visible and link delayed replies to visible decision cards |
| `apps/web/src/components/chat/TimelineV2EventRow.tsx` | comma-drafts: draws `CommaDraftCard` |
| `apps/mobile/src/features/threads/ThreadFeed.tsx` | comma-drafts: draws `CommaDraftCard`; inbox: draws `ForkQuestionRow`, marks the message a question follows, tracks cards off screen, and expands the matched decision |
| `packages/client-runtime/src/turnFoldReplies.ts` | inbox: export the rule that keeps the message before an open question |
| `packages/client-runtime/src/turnFoldReplies.test.ts` | inbox: an open question keeps the message before it out of the fold |
| `apps/web/src/questionAttachments.ts` | inbox: keep an unsent reply when its question closes somewhere else |
| `apps/web/test/fakeEnvironment.ts` | inbox: replace a served thread, as a server update would |
| `apps/server/src/orchestration-v2/threadHistoryPaging.ts` | inbox: do not defer the message before an open question |
| `apps/mobile-nitro/src/features/thread/AgentRequestCards.tsx` | comma-drafts: draws `CommaDraftCard`; inbox: `SecretRequestCard` is exported and takes the header of an Inbox page |
| `apps/server/src/orchestration-v2/ForkNewThreadReactor.ts` | new-thread-notify: fork-owned. A new top-level thread with no bot queues `New thread: <id> · <title>` to the thread named by `forkNewThreadNotifyThreadId`, once per thread |
| `apps/server/src/orchestration-v2/ForkNewThreadReactor.test.ts` | new-thread-notify: fork-owned. Which threads are announced, and that a replayed event log sends nothing more |
| `apps/mobile/src/features/threads/ThreadComposer.tsx` | questions-button: shows question and squeeze shortcuts beside attach; inbox: `forkReply` makes the draft an answer to a question; settle-command: runs `/settle` |
| `apps/mobile/src/features/threads/NewTaskDraftScreen.tsx` | one-shot: draws `ForkOneShotToggle` and adds its record to the first message |
| `apps/mobile/src/features/threads/ThreadInlineFilePreview.tsx` | audio-seek: the progress bar is `ForkAudioSeek`, draggable to seek |
| `apps/mobile/src/features/threads/NewTaskRouteScreen.tsx` | scratch-machine: a thread without a project starts on the remembered machine |
| `apps/mobile/src/features/threads/new-task-flow-provider.tsx` | scratch-machine: switching a no-project draft's machine remembers it |
| `apps/mobile/src/persistence/mobile-preferences.ts` | scratch-machine: `forkScratchEnvironmentId` preference |
| `apps/mobile/src/features/threads/new-task-flow-provider.test.tsx` | scratch-machine: mocks `forkScratchMachine` |
| `apps/mobile/src/features/layout/workspace/navigation-tab-order.ts` | bots-tab: `bots` in the tab order, after Chats, and its label; inbox: `inbox` after Chats, placed in a saved order by `forkInboxTab.ts` |
| `apps/mobile/src/features/layout/workspace/navigation-tab-order.test.ts` | bots-tab: expected visible tabs include Bots; inbox: a saved order takes Inbox in without losing a tab |
| `apps/mobile/src/features/layout/workspace/navigation-tabs.ts` | bots-tab: Bots icon (the `robot` glyph; tab bars draw the lucide `bot` PNG); Bots is hidden off iOS; inbox: the Inbox icon; hidden off iOS, where Chats leads to it |
| `apps/mobile/src/features/layout/workspace/workspace-tabs-state.ts` | bots-tab: Bots tab state, sharing the Chats search (`forkBotsTabState.ts`); inbox: Inbox tab state with its own search |
| `apps/mobile/src/features/layout/workspace/WorkspaceTabsContext.tsx` | bots-tab: a Bots scroll offset slot; inbox: an Inbox scroll offset slot |
| `apps/mobile/src/features/layout/workspace/WorkspaceRootScreen.tsx` | bots-tab: the Bots tab draws Home; inbox: the Inbox tab draws `ForkInboxTab` |
| `apps/mobile/src/features/layout/workspace/WorkspaceToolbar.tsx` | bots-tab: Bots search reads "Search threads"; inbox: the Inbox title, search and History button |
| `apps/mobile/src/features/layout/AdaptiveWorkspaceLayout.tsx` | bots-tab: iOS Chats never returns to a bot thread (`forkChatsSelectionCheck`) |
| `apps/mobile/modules/t3-native-controls/ios/T3SidebarTabBarView.swift` | bots-tab: the Bots tab bar item and its lucide `bot` icon; inbox: the Inbox tab bar item and its indigo count |
| `apps/mobile/modules/t3-native-controls/ios/T3NativeControls.podspec` | bots-tab: bundles `bot*.png` with the tab icons |
| `apps/mobile/modules/t3-native-controls/ios/T3NativeControlsModule.swift` | inbox: `forkInboxBadge` on the sidebar tab bar, the `forkInboxTab` constant JS checks before it uses it, `offerFileChoice` and its event; inbox: the `ContentBackSwipeOff` view |
| `apps/mobile/src/features/layout/workspace/WorkspaceTabDock.ios.tsx` | inbox: `ForkTabBar` until the native bar knows Inbox |
| `apps/mobile/src/features/layout/workspace/WorkspaceNativeTabs.ios.tsx` | bots-tab: the system tab bar draws the lucide `bot` PNG |
| `apps/mobile/src/features/layout/workspace/WorkspaceSectionToolbar.tsx` | bots-tab: the toolbar tabs draw the lucide `bot` PNG |
| `apps/mobile/src/features/threads/thread-list-scroll-anchor.ts` | bots-tab: anchor items include the Bots tab rows; bots: and the Needs you heading |
| `packages/source-control-github/src/server/GitHubSourceControlProvider.test.ts` | fork-default-origin: verify which repository receives the provider request |
| `packages/source-control-github/src/server/GitHubSourceControlProvider.ts` | fork-default-origin: unmarked `FORK.md` checkouts default to `origin` via `resolveForkDefaultOrigin` so PR tools never target `upstream` |
| `apps/server/src/provider/antigravityAuthSupport.ts` | antigravity-env-strip: strips ambient credential env vars (except `SSH_AUTH_SOCK`) from `antigravityEnvironment` via `isStrippedAntigravityCredentialEnvKey` |
| `apps/server/src/provider/antigravityAuthSupport.test.ts` | antigravity-env-strip: verifies credential env vars (including empty values) are dropped while `SSH_AUTH_SOCK`, `PATH`, `HOME`, and configured auth key stay |
| `.agents/skills/test-t3-app/references/sqlite-fixtures.md` | test-harness-provider-safety: document `--disable-providers` / `--no-restart-continuation` guards for isolated dev servers against copied live `statev2.sqlite` |
| `apps/server/src/config.ts` | live-turn-guard: optional `disableProviders` and `noRestartContinuation` flags on `ServerConfig` |
| `apps/server/src/cli/serverFlags.ts` | live-turn-guard: exposes `--disable-providers` and `--no-restart-continuation` flags |
| `apps/server/src/cli/config.ts` | live-turn-guard: resolves `--disable-providers` / `T3CODE_DISABLE_PROVIDERS` and `--no-restart-continuation` / `T3CODE_NO_RESTART_CONTINUATION` |
| `apps/server/src/orchestration-v2/ProviderRuntimeRecoveryService.ts` | live-turn-guard: disables startup/shutdown restart continuations when guarded; bots: a restart does not hold the queue of a bot waiting for a subscription; inbox: retry cut Inbox answers instead of holding them for thread queue review |
| `apps/server/src/orchestration-v2/RestartContinuation.ts` | live-turn-guard: skips `continueRestartedRun` when guarded |
| `apps/server/src/orchestration-v2/ProviderAdapterRegistry.ts` | live-turn-guard: blocks non-replay provider `openSession` calls when `--disable-providers` is set |
| `apps/web/src/components/sidebar/SidebarDraftBlock.tsx` | no-project-label: no icon for a draft without a project |
| `apps/web/src/components/ui/badge.tsx` | inbox: the `input` variant, in the color of a thread that waits on an answer |
| `apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx` | inbox: `startCondensed` opens the header the way scrolling leaves it, for the pull request inside an Inbox item; inbox: `landing` puts Approve to land in place of every way to merge |
| `apps/mobile-nitro/src/features/home/PendingTaskRow.tsx` | no-project-label: no icon for a pending task without a project |
| `apps/mobile-nitro/src/App.tsx` | inbox: `installForkInbox` sends saved answers and shows their Undo |
| `apps/mobile-nitro/src/features/files/FilePreviews.tsx` | inbox: a Choose button in the gallery when its pictures are a question's options |
| `apps/mobile-nitro/src/features/pull-requests/PullRequestOverview.tsx` | inbox: `MergeControls` is exported, for the merge row of an Inbox page; inbox: no merge row on a pull request opened from an item its bot lands |
| `apps/mobile-nitro/Modules/T3UIKit/` | inbox: `setContentBackSwipe` and `prefersReducedMotion` on `T3UIKit`, for swiping between Inbox items. Android does nothing |
| `apps/mobile-nitro/src/ui/uikit.ts` | inbox: `setContentBackSwipe` and `prefersReducedMotion` |
| `apps/mobile/src/features/pull-requests/usePullRequestDiff.ts` | inbox: `forkLands` on the pull request route |
| `apps/mobile/src/features/pull-requests/PullRequestRouteScreen.tsx` | inbox: no merge row on a pull request opened from an item its bot lands |
| `apps/mobile-nitro/src/navigation/appLinks.ts` | inbox: `bots/questions` opens the Inbox; today: parse bots/today and the requested view |
| `apps/mobile-nitro/src/navigation/detailScreens.tsx` | inbox: registers the Inbox's four screens; today: register the briefing screen |
| `apps/mobile-nitro/src/navigation/rootNavigation.ts` | inbox: where an Inbox link and an undone answer open; today: route links to Today |
| `apps/mobile-nitro/src/state/threadList.ts` | inbox: exports every machine's connection, which the Inbox list reads |
| `apps/mobile/src/App.tsx` | inbox: `installForkInboxDelivery` sends saved answers |
| `apps/mobile/src/Stack.tsx` | inbox: the Inbox's five routes; `bots/questions` opens it; today: bots/today opens the briefing |
| `apps/mobile/src/components/ui/FilePreviewModal.android.tsx` | inbox: a Choose button when the pictures are a question's options |
| `apps/mobile/src/components/ui/FilePreviewModal.tsx` | inbox: offers Choose where the native viewer has it |
| `apps/mobile/src/components/ui/FilePreviewModal.types.ts` | inbox: `forkChoose`, what choosing a picture does |
| `apps/mobile/src/components/ui/FilePreviewSession.tsx` | inbox: passes `forkChoose` through to the viewer |
| `apps/mobile/src/features/settings/SettingsRouteScreen.tsx` | inbox: an Inbox with no place in the tab bar leads Settings with its count |
| `apps/mobile/src/state/presentation.ts` | inbox: exports every machine's connection, which the Inbox list reads |
| `apps/mobile-nitro/src/navigation/appLinks.test.ts` | inbox: `bots/questions` still leads to the Inbox |
| `apps/mobile/modules/t3-native-controls/ios/T3NativeImageViewer.swift` | inbox: a Choose button when the pictures are a question's options |
| `apps/server/src/orchestration-v2/EventSink.ts` | inbox: Undo reopens an item without the answer it recorded |
| `apps/server/src/orchestration-v2/WireProjection.ts` | inbox: a thread goes to clients with a count of its reports, not months of them; a question goes without its calendar, which only the opened Inbox item carries |
| `packages/provider-core/src/server/McpProviderSessions.ts` | inbox: `findHtmlRender` reads a published page without consuming it, for the page a bot sends as a report |
| `apps/mobile/src/features/threads/HtmlRenderWebView.tsx` | inbox: `forkPage` draws a report as tall as its page, so the screen scrolls it (`forkPageHeight.ts`) |
| `apps/server/src/orchestration-v2/threadGroups.ts` | bots: `canShareGroup` excludes bot threads (`botId != null`) so bots do not auto-group launched or forked threads |
| `apps/mobile/src/features/threads/use-composer-command-menu.test.ts` | settle-command: verify `/settle` replaces a provider command of that name |
| `apps/mobile/src/features/threads/use-composer-command-menu.ts` | settle-command: offers `/settle` |
| `apps/web/src/components/chat/useComposerMenuItems.ts` | settle-command: offers `/settle` |
| `docs/user/composer.md` | settle-command: documents `/settle` |
| `packages/client-runtime/src/state/composerDispatch.test.ts` | settle-command: verify `/settle` runs in the composer |
| `packages/client-runtime/src/state/composerDispatch.ts` | settle-command: `/settle` never queues or steers |
| `packages/client-runtime/src/state/threadListLayout.ts` | settle-command: `threadTakesListActions`, split out of `threadTitleActions`; flat-settled: show individual settled rows on mobile |
| `packages/shared/src/composerTrigger.ts` | settle-command: parses `/settle` |
| `apps/server/src/orchestration-v2/toolItemStorage.ts` | inbox: the thread's record of a tool call leaves a calendar's events out |
| `apps/server/src/provider/EventNdjsonLogger.ts` | inbox: a calendar a bot asked with is left out of the provider event log |
| `apps/mobile/src/features/threads/threadList.test.ts` | flat-settled: verify settled paging and preserved membership |
| `packages/client-runtime/src/state/threadList.ts` | flat-settled: preserve settlement order across groups |
| `apps/desktop/src/app/DesktopClerk.ts` | auto-update: a launch during an install closes again and is reopened afterwards, instead of cancelling the update; live-turn-guard: handle provider auth return links on cold-start argv and closed-window macOS launches via `forkProviderAuthReturn.ts` |
| `scripts/check-changed.ts` | fork-rules: check hooks and feature coverage before a push |
| `apps/web/src/components/pullRequest/PullRequestDetailPanel.permissions.browser.test.tsx` | inbox: check approval of the displayed commit when a bot merges |
| `packages/provider-core/src/server/failure.ts` | crash-resume: retain signal exits during Claude startup |
| `apps/web/src/components/auth/PairingRouteSurface.browser.test.tsx` | pairing-hash: exercise a second pairing link in the open page |

## SproutCode branding

| Path | Why |
| --- | --- |
| `apps/desktop/gnome-extension/captureFeedback.js` | branding: identify SproutCode in GNOME screenshot errors |
| `apps/desktop/gnome-extension/captureService.js` | branding: name the authorized app in capture errors |
| `apps/desktop/gnome-extension/captureService.test.js` | branding: check the capture refusal identifies the fork |
| `apps/desktop/gnome-extension/metadata.json` | branding: give the GNOME extension a matching display name |
| `apps/desktop/package.json` | branding: name the desktop app in package metadata |
| `apps/desktop/resources/installer.nsh` | branding: recognize both app names during a Windows upgrade |
| `apps/desktop/scripts/dev-app-cleanup.ts` | branding: recognize the development app during cleanup |
| `apps/desktop/scripts/dev-electron.mjs` | branding: brand the macOS development bundle |
| `apps/desktop/scripts/electron-launcher.mjs` | branding: launch the renamed development bundle |
| `apps/desktop/src/app/DesktopAppIdentity.ts` | branding: credit upstream in the About panel |
| `apps/desktop/src/app/DesktopAssets.ts` | branding: resolve the Pixel app icon |
| `apps/desktop/src/app/DesktopCliShim.ts` | branding: keep CLI ownership and report a moved install under its new name |
| `apps/desktop/src/app/DesktopPreReadyPlatform.test.ts` | branding: check the desktop name before launch |
| `apps/desktop/src/app/DesktopStartupRecovery.ts` | branding: identify the app on the recovery screen |
| `apps/desktop/src/i18n/messages.ts` | branding: apply the fork name to translated desktop messages |
| `apps/desktop/src/permissions/MacPermissionHelper.ts` | branding: name the requesting desktop app |
| `apps/desktop/src/preview/BrowserSession.test.ts` | branding: expect the new desktop name in browser sessions |
| `apps/desktop/vite.config.ts` | branding: apply the name to packaged interface copy |
| `apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/HybridT3Platform.kt` | branding: use the fork name in native Android controls and prompts |
| `apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/T3AndroidOSIntegrations.kt` | branding: use the fork name in native Android controls and prompts |
| `apps/mobile-nitro/Modules/T3Platform/android/src/main/java/com/margelo/nitro/app/t3platform/T3FirebaseMessagingService.kt` | branding: use the fork name in native Android controls and prompts |
| `apps/mobile-nitro/Modules/T3UIKit/android/src/main/java/com/margelo/nitro/app/t3uikit/HybridNavigationBarItems.kt` | branding: use the fork name in native Android controls and prompts |
| `apps/mobile-nitro/Modules/T3UIKit/android/src/main/java/com/margelo/nitro/app/t3uikit/HybridT3UIKit.kt` | branding: use the fork name in native Android controls and prompts |
| `apps/mobile-nitro/Modules/T3UIKit/ios/HybridNavigationBarItems.swift` | branding: use the fork name in native iOS controls and prompts |
| `apps/mobile-nitro/Modules/T3UIKit/ios/ImageViewer.swift` | branding: use the fork name in native iOS controls and prompts |
| `apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/AgentActivityWidgetProvider.kt` | branding: show the fork name and mark in the activity widget |
| `apps/mobile-nitro/android/app/src/main/java/com/t3tools/nitrotrial/SubscriptionUsageWidgetProvider.kt` | branding: show the fork name and mark in the usage widget |
| `apps/mobile-nitro/android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png` | branding: use the Pixel sprout on Android launchers |
| `apps/mobile-nitro/android/app/src/main/res/drawable/agent_activity_mark.xml` | branding: draw the sprout on the Android activity widget |
| `apps/mobile-nitro/android/app/src/main/res/drawable/ic_t3_wordmark.xml` | branding: use the fork wordmark on Android |
| `apps/mobile-nitro/android/app/src/main/res/layout/widget_agent_activity.xml` | branding: show the fork name and mark in the activity widget |
| `apps/mobile-nitro/android/app/src/main/res/layout/widget_subscription_usage.xml` | branding: show the fork name and mark in the usage widget |
| `apps/mobile-nitro/android/app/src/main/res/values/colors.xml` | branding: use the Pixel icon background on Android |
| `apps/mobile-nitro/android/app/src/main/res/values/strings.xml` | branding: show SproutCode in launcher and widget labels |
| `apps/mobile-nitro/app.json` | branding: name the Nitro mobile app |
| `apps/mobile-nitro/ios/ReactNitro.xcodeproj/project.pbxproj` | branding: use the fork name in the iOS app and widget targets |
| `apps/mobile-nitro/ios/ReactNitro/AppIcon.icon/icon.json` | branding: build the iOS Pixel app icon |
| `apps/mobile-nitro/ios/ReactNitro/Assets.xcassets/T3Wordmark.imageset/Contents.json` | branding: configure the iOS wordmark asset |
| `apps/mobile-nitro/ios/ReactNitro/Assets.xcassets/T3Wordmark.imageset/wordmark.svg` | branding: use the SproutCode wordmark on iOS |
| `apps/mobile-nitro/ios/ReactNitro/Info.plist` | branding: identify the fork in iOS permissions and app labels |
| `apps/mobile-nitro/ios/ReactNitroWidgets/AgentActivityWidget.swift` | branding: show the fork name and mark in the activity widget |
| `apps/mobile-nitro/ios/ReactNitroWidgets/Assets.xcassets/T3Mark.imageset/T3Mark.svg` | branding: draw the sprout in the iOS widget |
| `apps/mobile-nitro/ios/ReactNitroWidgets/HomeWidget.swift` | branding: show the fork name and mark in the activity widget |
| `apps/mobile-nitro/ios/ReactNitroWidgets/SubscriptionUsageWidget.swift` | branding: show the fork name and mark in the usage widget |
| `apps/mobile-nitro/ios/ReactNitroWidgets/WidgetModels.swift` | branding: show the fork name and mark in the activity widget |
| `apps/mobile-nitro/ios/T3Intents/T3IntentDispatch.swift` | branding: name the app when opening a shortcut |
| `apps/mobile-nitro/ios/T3Intents/T3Intents.swift` | branding: label App Shortcuts with the new name |
| `apps/mobile-nitro/src/features/settings/AboutScreens.tsx` | branding: link to the fork and credit upstream in About |
| `apps/mobile/metro.config.js` | branding: apply fork copy and translation keys during mobile builds |
| `apps/mobile/modules/t3-agent-notifications/android/src/main/res/drawable/agent_activity_mark.xml` | branding: draw the sprout on the Android activity widget |
| `apps/mobile/modules/t3-composer-editor/android/src/main/java/expo/modules/t3composereditor/T3ComposerEditorModule.kt` | branding: use the fork name in native Android controls and prompts |
| `apps/mobile/modules/t3-native-controls/android/src/main/java/expo/modules/t3nativecontrols/T3NativeControlsModule.kt` | branding: use the fork name in native Android controls and prompts |
| `apps/mobile/plugins/withWidgetLogoAsset.cjs` | branding: supply the Pixel sprout to the widget extension |
| `apps/mobile/src/components/CompactBrandTitle.tsx` | branding: use the fork wordmark in compact headers |
| `apps/mobile/src/features/settings/SettingsAboutRouteScreen.tsx` | branding: link to the fork and credit upstream in About |
| `apps/server/src/provider/codexAuthCallback.raw.html` | branding: identify the app on the Codex sign-in page |
| `apps/server/src/speech/signIn.raw.html` | branding: identify the app on speech sign-in |
| `apps/server/src/startup.raw.html` | branding: identify the app during startup |
| `apps/server/vite.config.ts` | branding: apply the name to packaged interface copy |
| `apps/web/src/branding.ts` | branding: use the fork name in web titles |
| `apps/web/src/components/T3Wordmark.tsx` | branding: render the fork wordmark at the existing component boundary |
| `apps/web/src/components/chat/TimelineToolActivityIcon.tsx` | branding: show the Pixel sprout on tool activity |
| `apps/web/src/components/chat/V2LifecycleRow.tsx` | branding: use the sprout for lifecycle events |
| `apps/web/src/components/clerk/MobileClientsUserProfilePage.tsx` | branding: distinguish the official mobile downloads from the fork |
| `apps/web/src/components/desktopUpdate.logic.ts` | branding: route desktop updates to the fork |
| `apps/web/src/components/onboarding/WelcomePage.tsx` | branding: use the new mark on the welcome page |
| `apps/web/src/components/settings/MobileAppSettingsRow.tsx` | branding: label upstream store links as official T3 Code downloads |
| `apps/web/src/components/ui/standalone-page.tsx` | branding: show the complete wordmark once on standalone pages |
| `apps/web/src/lib/bootError.ts` | branding: point startup recovery to the fork |
| `apps/web/vite.config.ts` | branding: apply the name to packaged interface copy |
| `knip.jsonc` | branding: pair the CommonJS build helpers with their declaration files; fork-rules: register the proof command as a Knip entry point |
| `packages/client-runtime/src/githubStarPrompt.ts` | branding: point the source link at the fork |
| `packages/shared/src/cliRelease.ts` | branding: link to the fork for desktop downloads |
| `scripts/export-brand-icons.ts` | branding: keep upstream icon generation separate from the fork artwork |
| `scripts/lib/brand-assets.ts` | branding: resolve every channel to the Pixel artwork |
| `t3.json` | branding: show the Pixel icon in the project list |
| `apps/web/src/components/ui/popover.tsx` | bots: softer shadow and corners on the sidebar directory |
| `apps/web/src/components/ui/toggle-group.tsx` | flat-tabs: underline the selected view on web and desktop |
| `apps/server/src/textGeneration/TextGeneration.ts` | text-generation-fallbacks: walk configured fallback models on unavailability, usage exhaustion, or runtime failure |
| `apps/server/src/mcp/toolkits/environment/tools.ts` | text-generation-fallbacks: expose `textGenerationModelSelection` and `forkTextGenerationFallbacks` on environment tools |
| `apps/server/src/mcp/toolkits/environment/handlers.ts` | text-generation-fallbacks: return `textGenerationModelSelection` and `forkTextGenerationFallbacks` in environment preferences |
| `apps/web/src/components/CustomSnoozeDialog.tsx` | natural-snooze: mounts `ForkSnoozeField` above the date/time and duration controls |
| `apps/server/testkit/story/ProviderEvents.ts` | bots: allow `turnFailed` to carry `retryable: null` so outage stories match adapters |
| `apps/desktop/src/electron/ElectronUpdater.ts` | auto-update: track macOS autoInstallOnAppQuit staging in `forkMacPrepareInstall.ts` so clicking install right after download does not call native `checkForUpdates()` twice |
| `apps/server/src/peer/handoff/ThreadHandoff.ts` | bots: carry bot identity, Inbox items, inbox queue, and non-webhook schedules across moves via `forkBotHandoff.ts`; refuse non-PR-watch background commands via `forkThreadHandoffGuard.ts`; preserve attachment notices, include source schedule notices, and fail unlinked confirming moves |
| `apps/server/src/peer/handoff/ThreadHandoff.test.ts` | bots: verify background-command refusal, bot-thread handoff, attachment notices, schedule handoff notices, and unlinked confirming move failure |
| `apps/server/src/orchestration-v2/ThreadImportService.ts` | bots: restore bot fields and pending Inbox requests atomically on `t3_thread_import` via `forkBotImport.ts` |
| `packages/client-runtime/src/state/peerLinks.ts` | bots: `threadCanMoveNow` excludes non-PR-watch background work |
| `apps/server/src/peer/handoff/HandoffGit.ts` | live-turn-guard: use `lstat` so force-added ignored directory/broken symlinks survive handoff pack |
| `apps/server/src/peer/handoff/HandoffGit.test.ts` | live-turn-guard: verify force-added ignored directory/broken symlinks survive handoff pack |
| `apps/server/stories/QueueAndHolds.story.ts` | live-turn-guard: verify promoting held queued messages clears `queueHeld` |
| `apps/server/src/orchestration-v2/DelegateLaunches.ts` | live-turn-guard: carried upstream #59725 quota-hold revalidation via `forkDelegateQuotaRevalidate.ts`, drop on merge |
| `apps/server/stories/DelegatedTasks.story.ts` | live-turn-guard: verify failed delegated completion wakes are noted on the parent's next turn |
| `apps/server/src/provider/acp/AntigravityProtocol.ts` | live-turn-guard: do not release deferred steers on step 1's own `tool_call` after `usage_update` |
| `apps/server/src/orchestration-v2/Adapters/AntigravityAdapter.test.ts` | live-turn-guard: verify idle-exit `background_work.lost`, steer acceptance/step-1 tool boundary, and deferred outcome checks |
| `apps/server/src/scheduledTasks/ScheduledTaskService.ts` | live-turn-guard: retry failed `once` scheduled tasks within a bounded window via `forkOnceRetry.ts` when no command receipt exists; persist accepted immediate webhooks in `scheduled_task_webhook_pending` via `forkImmediateWebhookQueue.ts` so restarts recover them |
| `apps/server/src/scheduledTasks/ScheduledTaskService.test.ts` | live-turn-guard: verify transient failed `once` scheduled tasks schedule a bounded retry |
| `apps/server/src/persistence/AuthSessions.ts` | live-turn-guard: exclude the caller's own proof-key thumbprint chain when revoking other sessions so renewed DPoP sockets stay alive |
| `apps/server/src/requestUrl.ts` | live-turn-guard: parse comma-separated and mixed-case `x-forwarded-proto` headers |
| `apps/mobile-nitro/src/state/threadOutbox.ts` | live-turn-guard: mint a fresh `commandId` on chat retry and set `resendAfterSocketLoss: false` on outbox sends |
| `apps/mobile/src/state/threadOutboxDelivery.ts` | live-turn-guard: set `resendAfterSocketLoss: false` on outbox new-thread sends |
| `apps/mobile/src/state/threadOutboxDelivery.permissions.test.ts` | live-turn-guard: an outbox new-thread send must carry `resendAfterSocketLoss: false` |
| `apps/server/src/workspace/WorkspaceFileSystem.ts` | live-turn-guard: reject writes to server-internal state and secrets paths via `isServerInternalPath` |
| `apps/server/src/workspace/TaskFolders.ts` | live-turn-guard: compare canonicalized paths in `removeWorktree` so symlinked worktree aliases clean up task folders; lease sibling repositories in `locked` via `forkTaskFolderWorkspaceLease.ts` |
| `apps/server/src/storageCleanup.ts` | live-turn-guard: clean parent root-scope checkpoint refs inside Git submodules before erasing scope rows via `forkSubmoduleCheckpointCleanup.ts`; lease all sibling repositories in `removeTaskFolder` and `keepAndFree` via `forkTaskFolderWorkspaceLease.ts` and record `taskFolder.root` when kept |
| `apps/server/src/git/sharedCheckoutGuard.ts` | live-turn-guard: walk initialized Git submodules to enclosing superproject checkouts via `forkSubmoduleCheckoutGuard.ts` |
| `apps/server/src/workspace/workspaceLease.ts` | live-turn-guard: expose `workspaceLeaseKeys` for canonicalized multi-repository rollback leasing |
| `apps/server/src/orchestration-v2/CheckpointRollbackService.ts` | live-turn-guard: lease and reserve sibling tracked repositories in a `TaskFolder` during rollback via `forkRollbackWorkspaceLease.ts` |
| `apps/server/src/orchestration-v2/CheckpointCaptureService.ts` | live-turn-guard: remove orphaned refs written by an in-flight capture after conversation-only rollback via `forkRolledBackCaptureCleanup.ts` |
| `apps/server/src/outboundHttp.ts` | live-turn-guard: skip unparseable OS certificates during `trustSystemCertificates` via `forkSafeX509.ts` |
| `apps/server/src/git/GitWorkflowService.ts` | live-turn-guard: pass `beforeCheckout` to `pullCurrentBranch` and `beforeWorktreeRefresh` to `preparePullRequestThread` |
| `apps/server/src/git/GitManager.ts` | live-turn-guard: lease and idle-check reused PR worktrees via `forkReusedWorktreeGuard.ts` |
| `apps/desktop/src/ssh/DesktopSshPasswordPrompts.ts` | live-turn-guard: cancel pending SSH password prompts on renderer reload or crash via `forkSshPromptDisconnect.ts` |
| `apps/desktop/src/window/DesktopWindow.ts` | live-turn-guard: mark connecting splash window `{ auxiliary: true }` so `currentMainOrFirst` skips it |
| `apps/desktop/src/app/DesktopApp.ts` | live-turn-guard: provide `ensureMainWindow` opener for provider OAuth return links via `forkProviderAuthReturn.ts` |
| `packages/source-control-github/src/server/gitHubRepositoryResolution.ts` | fork-default-origin: ignore non-GitHub remotes instead of returning null from `selectGitHubBaseRepository` |
| `packages/source-control-github/src/server/gitHubAgentEnvironment.ts` | fork-default-origin: default unmarked `FORK.md` checkouts to `origin` when selecting `GH_TOKEN` |
| `apps/server/src/project/RepositoryIdentityResolver.ts` | fork-default-origin: default unmarked `FORK.md` checkouts to `origin` via `forkDefaultOriginIdentity.ts` |
| `apps/server/src/pullRequest/PullRequestService.ts` | inbox: bound `serveHeld` and `summary` stale fallbacks to `STALE_DETAIL_WINDOW` and publish `stateChanges` after `runAction` via `forkPullRequestReliability.ts` |
| `apps/server/src/terminal/Manager.ts` | live-turn-guard: interruptibly flush unpersisted history on shutdown via `forkTerminalReliability.ts` and advance `snapshotFloor` on `cleared` |
| `apps/server/src/usage/UsageLimitSources.ts` | bots: exclude Claude `monthly_spend` and Codex `individual` from `hubPoolResetAt` and add optional origin-scoped `refreshOrigin` for `layerResetFallback` via `forkUsageLimitSources.ts` |
| `apps/server/src/provider/ProviderRegistry.ts` | live-turn-guard: keep `refreshAll` claim-and-fork uninterruptible via `forkProviderRegistryRefresh.ts` |
| `apps/server/src/orchestration-v2/StepRetention.ts` | live-turn-guard: track compacted output watermarks per `(thread_id, provider_thread_id)` with `(ordinal, turn_item_id)` pagination via `forkStepRetention.ts` |
| `apps/server/src/orchestration-v2/ProjectionMaintenance.ts` | live-turn-guard: delete all per-provider-thread `expired-output` marks on purge via `forkDeleteExpiredOutputMarks` |
| `apps/server/src/workflows/WorkflowAgentThreads.ts` | live-turn-guard: treat deleted local workflow threads as stopped and follow moved local project IDs via `forkWorkflowReliability.ts` |
| `apps/server/src/workflows/WorkflowEngine.ts` | live-turn-guard: honor `pruneTriggers` to preserve trigger watermarks across partial loads and return idempotent `202` for pruned skipped webhooks via `forkWorkflowReliability.ts` |
| `apps/server/src/workflows/WorkflowRuntime.ts` | live-turn-guard: disable `pruneTriggers` when workflow files are broken, held, or transiently unreadable |
| `packages/client-runtime/src/state/environmentThreads.ts` | live-turn-guard: force a full snapshot on warm reopens and reconnects with active subagents via `forkLiveSubagentReload.ts` |
| `packages/client-runtime/src/state/threads-sync.test.ts` | live-turn-guard: a dropped connection reloads a thread whose subagent was running |
| `packages/client-runtime/src/state/projectGrouping.ts` | no-project-label: a thread without a project gets no project name on any client |
| `apps/web/src/lib/attachmentUploadQueue.ts` | live-turn-guard: re-upload or re-verify failed same-environment ready uploads on retry via `forkAttachmentUploadRetry.ts` |
| `apps/web/src/previewStateStore.ts` | live-turn-guard: back `previewStateAtom` with a non-`keepAlive` sparse family and evict idle/cleared threads via `forkPreviewStateCleanup.ts` |
| `apps/web/src/components/preview/usePreviewSession.ts` | live-turn-guard: evict idle empty preview threads when the session sync finalizer runs |
| `apps/web/src/components/preview/agentOpenedPreviews.ts` | live-turn-guard: unsubscribe evicted threads from `followed` via `forkPruneUnfollowedPreviewThreads` |
| `apps/web/src/browserHistoryStore.ts` | live-turn-guard: unsubscribe evicted threads from `followed` via `forkPruneUnfollowedPreviewThreads` |
| `apps/web/src/components/chat/chatViewSend.ts` | live-turn-guard: back `draftFanoutSelectionsAtom` with a non-`keepAlive` sparse family and sweep idle `draftSendState` entries via `forkChatViewSendCache.ts` |
| `apps/web/src/components/chat/QueuedRunsControl.tsx` | live-turn-guard: scope busy/steer/expand state per thread via `forkQueuedRunsThreadState.ts` across unkeyed thread switches |

<!-- prettier-ignore-end -->
