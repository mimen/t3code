// oxlint-disable effecttsgo/node-builtin-import -- The release check runs this before anything is built.
// What this fork adds, which edits in upstream's files each part needs, and the test that notices it gone.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Edit } from "./edits.ts";

export interface Feature {
  readonly id: string;
  /** What Milad would miss. */
  readonly does: string;
  /** The `fork: <label>` marks on its edits. Empty when it lives only in the fork's own files. */
  readonly labels: ReadonlyArray<string>;
  /** Narrows a label that covers several features. The first feature that matches an edit owns it. */
  readonly paths?: RegExp;
  /** Its jobs in the fork's own `forkServer.ts`, which the one hook of the feature `server` starts. */
  readonly jobs?: ReadonlyArray<string>;
  /** Upstream does it by itself now. Losing these lines of upstream's file has to be noticed too. */
  readonly upstream?: { readonly path: string; readonly lines: RegExp };
  /** Tests that must fail once every one of those edits is gone. */
  readonly tests: ReadonlyArray<string>;
  /** Its other tests. They cover the fork's own files, so the release check runs them too. */
  readonly also?: ReadonlyArray<string>;
}

const server = "apps/server/src";
const v2 = `${server}/orchestration-v2`;
const web = "apps/web/src/components";
const runtime = "packages/client-runtime/src";
/** Boots the real server and names every job of the fork that did not start. */
const realServer = "scripts/fork/server.test.ts";

export const FEATURES: ReadonlyArray<Feature> = [
  {
    id: "collab",
    does: "Collaborators can work together in a shared thread.",
    labels: ["collab"],
    jobs: ["ForkCollabReactor"],
    tests: [`${v2}/ForkCollabReactor.test.ts`, `${server}/mcp/toolkits/thread/forkBots.test.ts`],
  },
  // Inbox
  {
    id: "today",
    does: "A daily briefing links recommendations to live Inbox items until they are answered.",
    labels: ["today"],
    tests: [
      "packages/contracts/src/forkBots.test.ts",
      `${runtime}/state/forkInboxAtoms.test.ts`,
      `${server}/mcp/toolkits/thread/forkBots.test.ts`,
      "apps/mobile-nitro/src/navigation/appLinks.test.ts",
      `${web}/ChatView.forkQuestions.browser.test.tsx`,
    ],
  },
  {
    id: "flat-tabs",
    does: "An underline follows the active view in web and desktop tab groups.",
    labels: ["flat-tabs"],
    tests: [`${web}/inbox/InboxList.browser.test.tsx`],
  },
  {
    id: "inbox-sign-in",
    does: "A sign-in an agent asks for opens from the Inbox, and the agent goes on once it is done.",
    labels: ["inbox"],
    paths: /ProviderAuth|ProviderAccounts|ProvidersScreen|providerSetup|Terminal|\/terminal/,
    tests: [`${server}/provider/ProviderAuthService.test.ts`],
  },
  {
    id: "inbox-pull-requests",
    does: "A pull request can be read and approved from the Inbox.",
    labels: ["inbox"],
    paths: /pull-?request/i,
    jobs: ["ForkInboxPullRequestReactor"],
    tests: [
      `${v2}/ForkInboxPullRequestReactor.test.ts`,
      `${web}/pullRequest/PullRequestDetailPanel.permissions.browser.test.tsx`,
    ],
  },
  {
    id: "inbox-search",
    does: "Search finds what a question said and what was answered.",
    labels: ["inbox"],
    paths: /ThreadFind|ThreadSearch/,
    tests: [`${v2}/ThreadFind.test.ts`],
  },
  {
    id: "inbox-status",
    does: "A thread with an open question still reads as Working, and counts in the Inbox.",
    labels: ["inbox"],
    paths:
      /threadStatus|threadInbox|entities|state\/models|threadCommands|Sidebar|ThreadListRow|thread-list-items|threadList\.ts/,
    tests: [`${runtime}/state/entities.test.ts`],
  },
  {
    id: "inbox-conversation",
    does: "A question stays in the conversation where it was asked, and never folds away.",
    labels: ["inbox"],
    paths: /threadFeed|turnFoldReplies|MessagesTimeline\.logic|session-logic|threadHistoryPaging/,
    tests: [
      `${runtime}/work-log/threadFeed.test.ts`,
      `${runtime}/turnFoldReplies.test.ts`,
      `${web}/ChatView.forkQuestions.browser.test.tsx`,
    ],
  },
  {
    id: "inbox-web",
    does: "Questions are cards on the web and desktop, and the composer answers the one attached to it.",
    labels: ["inbox"],
    paths: /^apps\/web\//,
    tests: [
      `${web}/ChatView.forkQuestions.browser.test.tsx`,
      `${web}/chat/ForkInboxComposer.browser.test.tsx`,
    ],
    also: [
      `${web}/inbox/InboxCalendar.browser.test.tsx`,
      `${web}/inbox/inboxEntryMenu.test.ts`,
      `${runtime}/state/threadRequests.test.ts`,
    ],
  },
  {
    id: "inbox-phone-tab",
    does: "The iPhone app has an Inbox tab with a badge.",
    labels: ["inbox"],
    paths:
      /^apps\/mobile\/(App\.tsx|src\/(App|Stack)\.tsx|modules\/.*(TabBar|ControlsModule)|src\/features\/(layout|home|settings))/,
    tests: [
      "apps/mobile/src/features/layout/workspace/navigation-tab-order.test.ts",
      "apps/mobile/src/features/layout/workspace/forkBotsTabState.test.ts",
    ],
  },
  {
    id: "inbox-phone",
    does: "Questions are cards on the iPhone, answered in place or from the composer.",
    labels: ["inbox"],
    paths: /^apps\/mobile\//,
    tests: ["apps/mobile/src/state/thread-task-permissions.test.ts"],
    also: [`${runtime}/state/forkInboxSwipe.test.ts`],
  },
  {
    id: "inbox-next-phone",
    does: "The next phone app has the Inbox too.",
    labels: ["inbox"],
    paths: /^apps\/mobile-nitro\//,
    tests: ["apps/mobile-nitro/src/navigation/appLinks.test.ts"],
  },
  {
    id: "inbox",
    does: "Agents and bots put questions in the Inbox, and an answer goes back to the thread that asked.",
    labels: ["inbox", "true", "request", "ask", "wait", "async", "only", "null", "false", "number"],
    jobs: ["ForkInboxExpiryReactor", "ForkInboxTalkReactor", "ForkInboxWakeReactor"],
    tests: [
      `${v2}/ThreadManagementService.test.ts`,
      "apps/server/stories/ForkInbox.story.ts",
      "apps/server/stories/ForkInboxTalk.story.ts",
    ],
    also: [
      "packages/provider-pi/src/server/mcpExtensionSource.test.ts",
      `${v2}/ForkInboxCalendar.test.ts`,
      `${v2}/ForkInboxIndex.test.ts`,
      `${v2}/ForkInboxTitles.test.ts`,
      `${v2}/ForkTaskCommitment.test.ts`,
      `${v2}/ShellStream.test.ts`,
      `${server}/mcp/forkUpdateRatings.test.ts`,
      "apps/server/stories/ForkInboxCalendar.story.ts",
      `${runtime}/state/forkCalendar.test.ts`,
      `${runtime}/state/forkInboxActions.test.ts`,
      `${runtime}/state/forkInboxExchange.test.ts`,
      `${runtime}/state/forkInboxList.test.ts`,
      `${runtime}/state/forkInboxRequests.test.ts`,
      `${runtime}/state/forkInboxSession.test.ts`,
    ],
  },

  // Bots
  {
    id: "thread-handoff",
    does: "A thread moves to another machine whole, carrying bot state and schedules when it is a bot, and never while background work is still running.",
    labels: ["bots"],
    paths:
      /peer\/handoff\/ThreadHandoff|orchestration-v2\/ThreadImportService|mcp\/toolkits\/(project|orchestrator)\/handlers|state\/peerLinks|contracts\/src\/orchestratorMcp/,
    tests: [
      `${server}/peer/handoff/ThreadHandoff.test.ts`,
      `${server}/peer/handoff/forkBotHandoff.test.ts`,
    ],
  },
  {
    id: "bots-limits",
    does: "A bot whose subscription runs out carries on with another provider.",
    labels: ["bots"],
    paths:
      /ProviderRuntimeRecovery|ProviderTurnStart|RunExecution|UsageLimit|contextBoundary|testkit/,
    jobs: ["ForkBotRetryReactor"],
    tests: [
      `${server}/usage/forkUsageLimitSources.test.ts`,
      "apps/server/stories/ForkBotLimits.story.ts",
    ],
    also: [`${v2}/ForkBotRetryReactor.test.ts`],
  },
  {
    id: "bots-memory",
    does: "A bot's own standing instructions and memory reach every provider it runs on.",
    labels: ["bots"],
    paths: /^packages\/provider-|Adapters\/|workflows\//,
    tests: [
      "packages/provider-core/src/server/runtimeInstructions.test.ts",
      `${v2}/Adapters/ClaudeAdapter.test.ts`,
      "packages/provider-core/src/server/subagentProjection.forkBots.test.ts",
    ],
  },
  {
    id: "bot-row-editor",
    does: "Settings, Bots arranges what bot rows show, apart from the thread rows' own layout.",
    labels: ["bots"],
    paths: /settings\/SidebarRowLayoutRow/,
    tests: [`${web}/ChatView.forkQuestions.browser.test.tsx`],
  },
  {
    id: "bots-sidebar",
    does: "Bots have their own section in the sidebar, with a robot, a status and the threads they own.",
    labels: ["bots", "bot-rails"],
    paths: /^apps\/web\/|threadRowLayout/,
    tests: [
      `${web}/Sidebar.forkBots.logic.test.ts`,
      `${web}/threadActionMenu.forkBots.test.ts`,
      `${web}/ChatView.forkQuestions.browser.test.tsx`,
    ],
    also: [
      `${web}/settings/ForkBotsMap.logic.test.ts`,
      "apps/web/src/state/forkCheckIns.test.ts",
      `${runtime}/state/forkBots.test.ts`,
      `${runtime}/state/forkBotsSection.test.ts`,
      `${runtime}/state/forkLaunchBot.test.ts`,
    ],
  },
  {
    id: "bots-phone",
    does: "Bots sit above the threads on the phone.",
    labels: ["bots"],
    paths: /^apps\/mobile/,
    tests: ["apps/mobile/src/features/home/forkBotsTabTree.test.ts"],
  },
  {
    id: "bots",
    does: "A thread can be a bot: it reports its queue, owns threads, and keeps its place.",
    labels: ["bots"],
    jobs: ["ForkBotInboxReactor", "ForkBotReplyReactor", "ForkBotHubReporter"],
    tests: [
      `${runtime}/state/threadCommands.test.ts`,
      `${v2}/forkAgentSentRun.test.ts`,
      `${v2}/ForkBots.test.ts`,
      `${server}/mcp/forkBotInbox.test.ts`,
      `${server}/mcp/forkThreadOwners.test.ts`,
      `${server}/mcp/toolkits/thread/forkBots.test.ts`,
      `${v2}/threadGroups.forkBots.test.ts`,
    ],
    also: [
      `${v2}/forkSqliteIndexes.test.ts`,
      `${v2}/ForkBotHubReporter.test.ts`,
      `${v2}/ForkBotInboxReactor.test.ts`,
      `${v2}/ForkBotQueue.test.ts`,
      `${v2}/ForkBotReplyReactor.test.ts`,
      `${v2}/ThreadForkService.test.ts`,
      "apps/server/stories/ForkBotChat.story.ts",
      "apps/server/stories/ForkBotSessionContinuity.story.ts",
    ],
  },
  {
    id: "bots-tab",
    does: "The iPhone app has a Bots tab with every bot and its threads.",
    labels: ["bots-tab"],
    tests: [
      "apps/mobile/src/features/layout/workspace/navigation-tab-order.test.ts",
      "apps/mobile/src/features/layout/workspace/forkBotsTabState.test.ts",
    ],
  },

  {
    id: "owner-item",
    does: "Thread rows show their owning bots unless the user hides Collaborators.",
    labels: ["owner-item"],
    tests: [`${runtime}/forkBotRowLayout.test.ts`],
  },
  {
    id: "flat-settled",
    does: "Settled threads stay in settlement order across groups on the phone.",
    labels: ["flat-settled"],
    tests: ["apps/mobile/src/features/threads/threadList.test.ts"],
  },
  {
    id: "settle-command",
    does: "The composer settles a thread locally when the user sends /settle.",
    labels: ["settle-command"],
    tests: [
      `${runtime}/state/composerDispatch.test.ts`,
      "apps/mobile/src/features/threads/use-composer-command-menu.test.ts",
    ],
  },

  // Everything else
  {
    id: "fleet-search",
    does: "An agent's search covers every thread, archived ones and answers included.",
    labels: ["fleet-search"],
    tests: [
      `${v2}/ForkFleetSearch.test.ts`,
      `${v2}/ThreadSearch.test.ts`,
      `${server}/mcp/toolkits/core.test.ts`,
    ],
    also: [`${server}/persistence/Migrations/069_ThreadMessageSearch.test.ts`],
  },
  {
    id: "comma-drafts",
    does: "A message an agent drafts in Comma shows as a card to edit and send.",
    labels: ["comma-drafts"],
    jobs: ["CommaDrafts"],
    tests: [
      `${server}/forkCommaDrafts/CommaDraftCards.test.ts`,
      `${server}/forkCommaDrafts/CommaDrafts.test.ts`,
      `${runtime}/work-log/forkCommaDraftRow.test.ts`,
      `${web}/ChatView.forkQuestions.browser.test.tsx`,
    ],
  },
  {
    id: "device-sender",
    does: "An agent knows which device a message came from.",
    labels: ["device-sender"],
    tests: [
      `${server}/auth/messageSender.test.ts`,
      "packages/provider-core/src/server/runtimeInstructions.test.ts",
      `${v2}/Adapters/ClaudeAdapter.test.ts`,
      "apps/server/stories/ForkMessageSender.story.ts",
    ],
  },
  {
    id: "no-project-label",
    does: "A thread without a project shows no project name or icon.",
    labels: ["no-project-label"],
    tests: [`${web}/ChatView.forkQuestions.browser.test.tsx`],
  },
  {
    id: "one-shot",
    does: "A one-shot thread settles by itself when its work is done.",
    labels: ["one-shot"],
    jobs: ["ForkOneShotSettleReactor"],
    tests: [
      "packages/shared/src/forkOneShot.test.ts",
      `${v2}/ForkOneShotSettleReactor.test.ts`,
      "apps/server/stories/ForkOneShot.story.ts",
      `${server}/mcp/toolkits/project/handlers.test.ts`,
      `${server}/mcp/OrchestratorMcpService.test.ts`,
      `${web}/ChatView.forkQuestions.browser.test.tsx`,
    ],
  },
  // Fixes to upstream's own code. They were marked live-turn-guard, which only the last one is.
  {
    id: "runs-recover",
    does: "A steer, a run or a delegated task that fails midway is retried or reported, never left hanging.",
    labels: ["live-turn-guard"],
    paths:
      /Adapters\/(Codex|Claude)Adapter|orchestration-v2\/(EffectWorker|DelegateLaunches|Orchestrator|ProjectionStore|ProviderSessionManager|RunExecutionService|ThreadManagementService)\.ts/,
    tests: [
      `${v2}/Adapters/CodexAdapter.test.ts`,
      `${v2}/ProviderSessionManager.test.ts`,
      `${v2}/forkDelegateQuotaRevalidate.test.ts`,
      `${v2}/forkLimitRecoveryParentGuard.test.ts`,
      "apps/server/stories/DelegatedTasks.story.ts",
      "apps/server/stories/QueueAndHolds.story.ts",
    ],
    also: [`${v2}/forkFinalizationRetry.test.ts`],
  },
  {
    id: "delegates-recover",
    does: "An agent hears when a delegated task's result never reached it, and a restart doesn't drop a child it steered.",
    labels: ["delegates-recover"],
    tests: ["apps/server/stories/DelegatedTasks.story.ts", `${v2}/RestartContinuation.test.ts`],
  },
  {
    id: "acp-recover",
    does: "Antigravity says when background work was lost, and a message sent to it mid-turn is never dropped.",
    labels: ["live-turn-guard"],
    paths: /^packages\/provider-acp\/|acp\/AntigravityProtocol/,
    tests: [`${v2}/Adapters/AntigravityAdapter.test.ts`],
  },
  {
    id: "workspace-safety",
    does: "Git work and rollbacks never touch a checkout another thread is using, and clean up after themselves.",
    labels: ["live-turn-guard"],
    paths:
      /server\/src\/(git|workspace)\/|Checkpoint(Capture|Rollback)Service|storageCleanup|HandoffGit|server\/src\/ws\.ts/,
    tests: [
      `${server}/workspace/forkTaskFolderWorkspaceLease.test.ts`,
      `${server}/forkArea3ServerReliability.test.ts`,
      `${server}/peer/handoff/HandoffGit.test.ts`,
    ],
  },
  {
    id: "once-task-retry",
    does: "A task scheduled to run once tries again when its start fails.",
    labels: ["live-turn-guard"],
    paths: /ScheduledTaskService/,
    tests: [
      `${server}/scheduledTasks/forkImmediateWebhookQueue.test.ts`,
      `${server}/scheduledTasks/ScheduledTaskService.test.ts`,
    ],
  },
  {
    id: "stays-connected",
    does: "Signing out other devices, a proxy or a bad system certificate never cuts this device off.",
    labels: ["live-turn-guard"],
    paths: /AuthSessions|requestUrl|outboundHttp/,
    tests: [
      `${server}/auth/forkAuthReliability.test.ts`,
      `${server}/forkArea3ServerReliability.test.ts`,
    ],
  },
  {
    id: "outbox-once",
    does: "A message sent from the phone while the connection drops arrives once.",
    labels: ["live-turn-guard"],
    paths: /threadOutbox/,
    tests: ["apps/mobile/src/state/threadOutboxDelivery.permissions.test.ts"],
  },
  {
    id: "terminal-history",
    does: "A terminal keeps its last output when the server stops, and stays cleared once cleared.",
    labels: ["live-turn-guard"],
    paths: /terminal\/Manager/,
    tests: [`${server}/pullRequest/forkPullRequestReliability.test.ts`],
  },
  {
    id: "desktop-prompts",
    does: "A password prompt or a sign-in never waits on a window that is gone.",
    labels: ["live-turn-guard"],
    paths: /^apps\/desktop\//,
    tests: ["apps/desktop/src/app/forkArea3DesktopReliability.test.ts"],
  },
  {
    id: "workflows-recover",
    does: "A workflow keeps waiting for the right thread, also when that thread moves or is deleted.",
    labels: ["live-turn-guard"],
    paths: /server\/src\/workflows\//,
    tests: [`${server}/workflows/forkWorkflowReliability.test.ts`],
  },
  {
    id: "old-output-expires",
    does: "Old command output is cleared after a compaction, and nothing newer goes with it.",
    labels: ["live-turn-guard"],
    paths: /StepRetention|ProjectionMaintenance/,
    tests: [`${v2}/forkStepRetention.test.ts`],
  },
  {
    id: "providers-refresh",
    does: "The provider list still refreshes after a refresh was cut off.",
    labels: ["live-turn-guard"],
    paths: /provider\/ProviderRegistry/,
    tests: [`${server}/provider/forkProviderRegistryRefresh.test.ts`],
  },
  {
    id: "web-keeps-work",
    does: "Queued messages, uploads and previews on the web stay with their own thread, also through a retry.",
    labels: ["live-turn-guard"],
    paths:
      /^apps\/web\/src\/(browserHistoryStore|previewStateStore|lib\/attachmentUploadQueue|components\/(preview\/|chat\/(QueuedRunsControl|chatViewSend|useComposerSend)))/,
    tests: [
      `${web}/chat/forkQueuedRunsThreadState.browser.test.tsx`,
      "apps/web/src/forkPreviewStateCleanup.test.ts",
      "apps/web/src/lib/forkAttachmentUploadRetry.test.ts",
    ],
  },
  {
    id: "subagents-reload",
    does: "A thread opened again shows what its running subagent did meanwhile.",
    labels: ["live-turn-guard"],
    paths: /state\/environmentThreads/,
    tests: [
      `${runtime}/state/forkLiveSubagentReload.test.ts`,
      `${runtime}/state/threads-sync.test.ts`,
    ],
  },
  {
    id: "live-turn-guard",
    does: "A test server can never start a real agent or resume a real thread.",
    labels: ["live-turn-guard"],
    tests: [`${server}/forkLiveTurnGuard.test.ts`],
  },
  {
    id: "compact-status",
    does: "Row statuses can show as icons without words.",
    labels: ["compact-status"],
    tests: [`${web}/ChatView.forkQuestions.browser.test.tsx`],
  },
  {
    id: "scratch-machine",
    does: "A new scratch thread remembers which Mac it was last started on.",
    labels: ["scratch-machine"],
    tests: ["apps/web/src/hooks/useScratchProject.test.ts"],
  },
  {
    id: "cross-project-delegate",
    does: "An agent can hand work to another project.",
    labels: ["cross-project-delegate"],
    tests: [`${server}/mcp/OrchestratorMcpService.test.ts`],
  },
  {
    id: "strict-thread-target",
    does: "Thread tools reject an unknown target key before changing the calling thread.",
    labels: ["strict-thread-target"],
    tests: [`${server}/mcp/toolkits/core.test.ts`],
  },
  {
    id: "thread-project-move",
    does: "A thread can move to another project.",
    labels: ["thread-project-move"],
    tests: [
      `${v2}/runtimeLayer.test.ts`,
      `${server}/mcp/OrchestratorMcpService.forkGateScript.test.ts`,
    ],
  },
  {
    id: "mobile-channel",
    does: "The fork's iPhone app installs beside the original and gets its own updates.",
    labels: ["mobile-channel"],
    tests: ["apps/mobile/app.config.fork.test.ts"],
  },
  {
    id: "scheduled-task-gate-script",
    does: "An authorized agent can read and change the script that decides whether a scheduled task runs.",
    labels: ["scheduled-task-gate-script"],
    tests: [`${server}/mcp/OrchestratorMcpService.forkGateScript.test.ts`],
  },
  {
    id: "scheduled-task-model",
    does: "A scheduled task keeps the model it was given.",
    labels: ["scheduled-task-model"],
    tests: [`${server}/mcp/OrchestratorMcpService.forkGateScript.test.ts`],
  },
  {
    id: "pin-chip",
    does: "A pinned thread shows a pin.",
    labels: ["pin-chip"],
    tests: [`${web}/ChatView.forkQuestions.browser.test.tsx`],
  },
  {
    id: "audio-seek",
    does: "An audio preview can be dragged to any point.",
    labels: ["audio-seek"],
    tests: [`${web}/files/ForkAudioSeek.browser.test.tsx`],
  },
  {
    id: "single-audio",
    does: "Only one audio preview plays at a time.",
    labels: [],
    upstream: {
      path: "apps/web/src/components/files/AudioPreview.tsx",
      lines: /^\s*pauseOtherAudio\(event\.currentTarget\);$/,
    },
    tests: [`${web}/files/forkSingleAudio.browser.test.tsx`],
    also: ["apps/mobile/src/lib/forkSingleAudio.test.ts"],
  },
  {
    id: "auto-update",
    does: "A downloaded update installs when the app quits.",
    labels: ["auto-update"],
    tests: ["apps/desktop/src/updates/DesktopUpdates.test.ts"],
    also: [
      "apps/desktop/src/electron/forkMacPrepareInstall.test.ts",
      "apps/desktop/src/updates/forkPendingInstall.test.ts",
    ],
  },
  {
    id: "identity",
    does: "The app is SproutCode, with its own data, icon and update feed.",
    labels: ["identity", "branding"],
    tests: [
      "apps/desktop/src/app/DesktopAppIdentity.test.ts",
      "scripts/build-desktop-artifact.test.ts",
      "apps/desktop/src/app/DesktopEnvironment.test.ts",
      "apps/desktop/src/app/DesktopUserData.test.ts",
    ],
  },
  {
    id: "questions-button",
    does: "The open questions of a thread are one tap from its header.",
    labels: ["questions-button"],
    tests: [`${web}/ChatView.forkQuestions.browser.test.tsx`],
  },
  {
    id: "cli-send-mode",
    does: "The command line can choose how a message reaches a busy thread.",
    labels: ["cli-send-mode"],
    tests: [`${server}/cli/forkThreadSendMode.test.ts`],
  },
  {
    id: "urgent-picker-push",
    does: "Only the Chief of staff's automated questions alert the phone. Secret requests still alert.",
    labels: ["urgent-picker-push"],
    tests: [
      `${server}/relay/ForkPickerPush.test.ts`,
      `${server}/relay/AgentAwarenessRelay.test.ts`,
    ],
  },
  {
    id: "antigravity-env-strip",
    does: "Antigravity never sees this Mac's credentials.",
    labels: ["antigravity-env-strip"],
    tests: [`${server}/provider/antigravityAuthSupport.test.ts`],
  },
  {
    id: "natural-snooze",
    does: "Snooze takes a time typed in words, such as tomorrow 9am.",
    labels: ["natural-snooze"],
    tests: [
      `${web}/ForkSnoozeField.browser.test.tsx`,
      `${web}/ChatView.forkQuestions.browser.test.tsx`,
    ],
    also: [`${runtime}/state/forkNaturalSnooze.test.ts`],
  },
  {
    id: "text-generation-fallbacks",
    does: "Thread titles and other generated text move to a backup model when the first one is out.",
    labels: ["text-generation-fallbacks"],
    tests: [`${server}/textGeneration/forkTextGenerationFallbacks.test.ts`],
  },
  {
    id: "server",
    does: "Everything the fork keeps running starts together with the server.",
    labels: ["server"],
    tests: [realServer],
  },
  {
    id: "watch-revive",
    does: "Edits to settings, themes and workflows are still noticed after macOS restarts its file-event service.",
    labels: [],
    jobs: ["ForkWatchRevive"],
    tests: [realServer],
    also: [`${server}/forkWatchRevive.test.ts`],
  },
  {
    id: "new-thread-notify",
    does: "The assigner bot hears about every new thread.",
    labels: ["new-thread-notify"],
    jobs: ["ForkNewThreadReactor"],
    tests: [`${v2}/ForkNewThreadReactor.test.ts`, realServer],
  },
  {
    id: "stale-picker",
    does: "A question whose agent is gone turns into one that can still be answered.",
    labels: ["stale-picker"],
    jobs: ["ForkStalePickerReactor"],
    tests: [`${v2}/ForkStalePickerReactor.test.ts`, realServer],
  },
  {
    id: "crash-resume",
    does: "An agent whose process dies carries on by itself, up to three times.",
    labels: ["crash-resume"],
    jobs: ["ForkCrashResumeReactor"],
    tests: [
      "apps/server/stories/ForkCrashResume.story.ts",
      "packages/provider-core/src/server/forkStartupExit.test.ts",
      realServer,
    ],
  },
  {
    id: "env-name",
    does: "This Mac keeps the name it was given.",
    labels: ["env-name"],
    tests: [`${server}/environment/forkEnvironmentName.test.ts`, realServer],
  },
  {
    id: "pairing-hash",
    does: "A pairing link opens in the fork's app.",
    labels: ["pairing-hash"],
    tests: [`${web}/auth/PairingRouteSurface.browser.test.tsx`],
  },
  {
    id: "fork-default-origin",
    does: "Pull request tools work on the fork's repository, never on upstream's.",
    labels: ["fork-default-origin", "default"],
    tests: [
      "packages/source-control-github/src/server/forkDefaultOrigin.test.ts",
      "packages/source-control-github/src/server/GitHubSourceControlProvider.test.ts",
    ],
  },
];

/** Edits that only the build or the tests use, so Milad would never notice them. */
export const BUILD_LABELS: ReadonlySet<string> = new Set([
  "fork-rules",
  "apple-speech-skip",
  "mock-allowlist",
  "upstream-catalogs",
  "test-harness-provider-safety",
]);

const LABEL = /fork: ?([a-z][a-z0-9-]*)/;

/** `FORK.md`'s reasons by path, in file order. */
export function forkReasons(root: string): ReadonlyMap<string, string> {
  const text = NodeFS.readFileSync(NodePath.join(root, "FORK.md"), "utf8");
  return new Map(
    [...text.matchAll(/^\| *`([^`]+)` *\| *(.*?) *\|$/gm)].map((row) => [row[1]!, row[2]!]),
  );
}

export const rowLabels = (reasons: ReadonlyMap<string, string>, path: string) => {
  const reason =
    reasons.get(path) ??
    [...reasons].find(([prefix]) => prefix.endsWith("/") && path.startsWith(prefix))?.[1] ??
    "";
  return [...reason.matchAll(/(?:^|; |, )([a-z][a-z0-9-]*):/g)].map((match) => match[1]!);
};

/**
 * Which features need each edit: the mark on its own lines, else the only label its `FORK.md` row
 * names, else the mark last seen above it in the file.
 */
export function featureOfEdits(
  edits: ReadonlyArray<Edit>,
  reasons: ReadonlyMap<string, string>,
): ReadonlyMap<Edit, ReadonlyArray<Feature> | "build" | undefined> {
  const owners = new Map<Edit, ReadonlyArray<Feature> | "build" | undefined>();
  let path = "";
  let above: string | undefined;
  for (const edit of edits) {
    if (edit.path !== path) {
      path = edit.path;
      above = undefined;
    }
    const marked = edit.added
      .map((line) => LABEL.exec(line)?.[1])
      .find((label) => label !== undefined);
    const listed = rowLabels(reasons, path);
    const label = marked ?? (listed.length === 1 ? listed[0] : (above ?? listed[0]));
    if (marked !== undefined) above = marked;
    if (label === undefined) owners.set(edit, undefined);
    else if (BUILD_LABELS.has(label)) owners.set(edit, "build");
    else {
      const own = FEATURES.find(
        (feature) =>
          feature.labels.includes(label) &&
          (feature.paths === undefined || feature.paths.test(path)),
      );
      owners.set(edit, own === undefined ? undefined : [own]);
    }
  }
  return owners;
}
