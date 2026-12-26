import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProviderThreadId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { ForkBotId } from "@t3tools/contracts/forkBots";
import { ProviderInstanceId } from "@t3tools/contracts";
import type { OrchestrationV2Run, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { contextBoundaryOrdinal } from "../src/orchestration-v2/contextBoundary.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import type { CommandBuilder } from "../testkit/story/ThreadCommands.ts";

const story = Story.make({
  name: "fork-bot-session-continuity",
  continueThreadsAfterServerUpdate: false,
});

/** The same message, asked for as a turn of its own. */
const explicitlyQueued = (send: CommandBuilder): CommandBuilder => {
  if (send.peerId !== undefined) throw new Error("Expected a single-thread send");
  return {
    ...send,
    build: (ctx, threadId) =>
      Effect.map(send.build(ctx, threadId), (command) =>
        command.type === "message.dispatch"
          ? { ...command, explicitQueue: true as const }
          : command,
      ),
  };
};

const setBot = (threadId: ThreadId, botId: string): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId,
  label: `thread.bot.set(${botId})`,
  build: (ctx, tid) =>
    Effect.succeed({
      type: "thread.bot.set" as const,
      commandId: ctx.nextCommandId("bot-set"),
      threadId: tid,
      botId: ForkBotId.make(botId),
    }),
});

const reportBot = (threadId: ThreadId, status: string, session?: string): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId,
  label: `thread.bot.report(${status})`,
  build: (ctx, tid) =>
    Effect.succeed({
      type: "thread.bot.report" as const,
      commandId: ctx.nextCommandId("bot-report"),
      threadId: tid,
      asks: 0,
      status,
      due: false,
      items: [],
      ...(session === undefined ? {} : { session }),
    }),
});

it("advances contextBoundaryOrdinal on scheduled fresh runs only for bot threads", () => {
  const now = DateTime.makeUnsafe("2026-12-21T00:00:00.000Z");
  const instanceId = ProviderInstanceId.make("claude");
  const threadId = ThreadId.make("thread-bot");
  const mkRun = (ordinal: number, freshContext?: boolean): OrchestrationV2Run => ({
    id: RunId.make(`run-${ordinal}`),
    threadId,
    ordinal,
    providerInstanceId: instanceId,
    modelSelection: { instanceId, model: "claude-haiku-5-5" },
    providerThreadId: null,
    userMessageId: MessageId.make(`msg-${ordinal}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    requestedAt: now,
    startedAt: now,
    completedAt: now,
    checkpointId: null,
    contextHandoffId: null,
    ...(freshContext === undefined ? {} : { freshContext }),
  });
  const scheduledPrompt: OrchestrationV2TurnItem = {
    createdBy: "user",
    creationSource: "web",
    id: TurnItemId.make("item-2"),
    threadId,
    runId: RunId.make("run-2"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 2,
    status: "completed",
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    type: "user_message",
    messageId: MessageId.make("msg-2"),
    scheduledTaskId: ScheduledTaskId.make("sched-bot"),
    inputIntent: "turn_start",
    text: "Run scheduled check",
    attachments: [],
  };
  const runs = [mkRun(1), mkRun(2, true)];
  const turnItems = [scheduledPrompt];

  assert.strictEqual(contextBoundaryOrdinal({ thread: { botId: null }, runs, turnItems }), 0);
  assert.strictEqual(
    contextBoundaryOrdinal({ thread: { botId: ForkBotId.make("infra") }, runs, turnItems }),
    2,
  );
});

it.effect(
  "keeps non-scheduled wakes on the latest scheduled fresh session for bot threads without resurrecting ordinal 1",
  () => {
    const bot = Thread.ref("infra-bot");
    const human = Thread.ref("human-thread");
    const sched = ScheduledTaskId.make("sched-hourly");
    let botRun1ProviderThread: ProviderThreadId | null = null;
    let botRun2ProviderThread: ProviderThreadId | null = null;
    let humanRun1ProviderThread: ProviderThreadId | null = null;
    let humanRun2ProviderThread: ProviderThreadId | null = null;

    return story(
      // Bot thread: run 1 (ordinal 1), then scheduled freshContext run 2, then non-scheduled wake run 3.
      Story.runningTurn(bot, "Initial bot run"),
      Story.when(setBot(bot, "infra")),
      Story.emit(Provider.turnCompleted(bot)),
      Story.projection(bot, (p) => {
        botRun1ProviderThread = p.runs.find((r) => r.ordinal === 1)?.providerThreadId ?? null;
        assert.ok(botRun1ProviderThread);
      }),
      Story.when(
        Thread.send(bot, "Scheduled fresh check", {
          scheduledTaskId: sched,
          freshContext: true,
        }),
      ),
      Story.turnStarts(bot, /Scheduled fresh check/),
      Story.emit(Provider.turnCompleted(bot)),
      Story.projection(bot, (p) => {
        botRun2ProviderThread = p.runs.find((r) => r.ordinal === 2)?.providerThreadId ?? null;
        assert.ok(botRun2ProviderThread);
        assert.notStrictEqual(botRun2ProviderThread, botRun1ProviderThread);
      }),
      Story.when(
        explicitlyQueued(
          Thread.send(bot, "Sensor wake after fresh run", {
            createdBy: "agent",
            creationSource: "mcp",
          }),
        ),
      ),
      Story.turnStarts(bot, /Sensor wake after fresh run/),
      Story.emit(Provider.turnCompleted(bot)),
      Story.projection(bot, (p) => {
        const run3 = p.runs.find((r) => r.ordinal === 3);
        assert.strictEqual(run3?.providerThreadId, botRun2ProviderThread);
      }),

      // Non-bot thread keeps upstream side-conversation behavior: follow-up resumes run 1.
      Story.runningTurn(human, "Human conversation"),
      Story.emit(Provider.turnCompleted(human)),
      Story.projection(human, (p) => {
        humanRun1ProviderThread = p.runs.find((r) => r.ordinal === 1)?.providerThreadId ?? null;
        assert.ok(humanRun1ProviderThread);
      }),
      Story.when(
        Thread.send(human, "Side schedule check", {
          scheduledTaskId: sched,
          freshContext: true,
        }),
      ),
      Story.turnStarts(human, /Side schedule check/),
      Story.emit(Provider.turnCompleted(human)),
      Story.projection(human, (p) => {
        humanRun2ProviderThread = p.runs.find((r) => r.ordinal === 2)?.providerThreadId ?? null;
        assert.ok(humanRun2ProviderThread);
        assert.notStrictEqual(humanRun2ProviderThread, humanRun1ProviderThread);
      }),
      Story.when(Thread.send(human, "Continue human thread")),
      Story.turnStarts(human, /Continue human thread/),
      Story.emit(Provider.turnCompleted(human)),
      Story.projection(human, (p) => {
        const run3 = p.runs.find((r) => r.ordinal === 3);
        assert.strictEqual(run3?.providerThreadId, humanRun1ProviderThread);
      }),
    );
  },
);

it.effect("rejects t3_bot_status reports from stale or idle MCP sessions", () => {
  const bot = Thread.ref("status-guard-bot");
  let activeCredential = "";

  return story(
    Story.runningTurn(bot, "Run bot turn"),
    Story.when(setBot(bot, "infra")),
    Story.projection(bot, (p) => {
      activeCredential = `mcp-test:${p.thread.id}`;
    }),
    // Stale credential rejected while active turn is running.
    Story.when(reportBot(bot, "Stale write", "mcp-test:stale-session")),
    Story.rejected("OrchestratorDispatchError", /no longer running/),
    // Active session credential succeeds.
    Story.when({
      _tag: "CommandBuilder",
      threadId: bot,
      label: "thread.bot.report(active)",
      build: (ctx, tid) =>
        Effect.succeed({
          type: "thread.bot.report" as const,
          commandId: CommandId.make("bot-report-active"),
          threadId: tid,
          asks: 0,
          status: "All green",
          due: false,
          items: [],
          session: activeCredential,
        }),
    }),
    Story.emit(Provider.turnCompleted(bot)),
    // Once idle, the previously active session credential is rejected.
    Story.when({
      _tag: "CommandBuilder",
      threadId: bot,
      label: "thread.bot.report(after-complete)",
      build: (ctx, tid) =>
        Effect.succeed({
          type: "thread.bot.report" as const,
          commandId: CommandId.make("bot-report-after-complete"),
          threadId: tid,
          asks: 0,
          status: "Late stale write",
          due: false,
          items: [],
          session: activeCredential,
        }),
    }),
    Story.rejected("OrchestratorDispatchError", /no longer running/),
    Story.projection(bot, (p) => {
      assert.strictEqual(p.thread.botReport?.status, "All green");
    }),
  );
});
