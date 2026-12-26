import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD } from "@t3tools/contracts/forkBots";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2ServerCommand,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeRun, runEvent, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as EventSink from "./EventSink.ts";
import * as ForkBotInboxReactor from "./ForkBotInboxReactor.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const NOW = DateTime.makeUnsafe("2026-12-01T12:00:00.000Z");
const THREAD_ID = ThreadId.make("thread:bot");
const INSTANCE_ID = ProviderInstanceId.make("claude");

const inbox = [
  {
    messageId: "message:a",
    text: "From the CFO: see the Chase thread",
    senderThreadId: "cfo",
    sentAt: "2026-12-01T10:00:00.000Z",
  },
  {
    messageId: "message:b",
    text: "From the Scheduler: Friday moved",
    sentAt: "2026-12-01T11:00:00.000Z",
  },
];

const botThread: OrchestrationV2AppThread = {
  id: THREAD_ID,
  projectId: ProjectId.make("project:bots"),
  title: "Budget Keeper",
  providerInstanceId: INSTANCE_ID,
  modelSelection: { instanceId: INSTANCE_ID, model: "test" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: THREAD_ID },
  forkedFrom: null,
  createdBy: "user",
  creationSource: "web",
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
  botId: "budget",
  botInbox: inbox,
};

const turnRunning = (turnId: string) =>
  ({
    type: "provider-turn.updated",
    id: EventId.make(`event:${turnId}:running`),
    threadId: THREAD_ID,
    occurredAt: NOW,
    payload: {
      id: ProviderTurnId.make(turnId),
      providerThreadId: ProviderThreadId.make("provider-thread:1"),
      nodeId: NodeId.make("node:1"),
      runAttemptId: RunAttemptId.make("attempt:1"),
      nativeTurnRef: null,
      ordinal: 1,
      status: "running",
      startedAt: NOW,
      completedAt: null,
    },
  }) as OrchestrationV2DomainEvent;

const botSetEvent = (thread: OrchestrationV2AppThread, index = 1) =>
  ({
    type: "thread.bot-set",
    id: EventId.make(`event:bot-set:${index}`),
    threadId: thread.id,
    occurredAt: NOW,
    payload: thread,
  }) as OrchestrationV2DomainEvent;

const inboxBatch = (count: number, prefix = "msg") =>
  Array.from({ length: count }, (_, index) => ({
    messageId: `${prefix}:${index}`,
    text: `From the CFO: item ${index}`,
    senderThreadId: "cfo",
    sentAt: "2026-12-01T10:00:00.000Z",
  }));

/** Starts a run or fires domain events on `thread` and returns what the reactor steered/queued and dispatched. */
const runReactor = (
  thread: OrchestrationV2AppThread,
  input: {
    readonly events?: ReadonlyArray<OrchestrationV2DomainEvent>;
    readonly runs?: ReadonlyArray<Partial<OrchestrationV2Run> & Pick<OrchestrationV2Run, "status">>;
    readonly runsByRead?: ReadonlyArray<
      ReadonlyArray<Partial<OrchestrationV2Run> & Pick<OrchestrationV2Run, "status">>
    >;
    readonly messages?: ReadonlyArray<{ readonly id: MessageId; readonly creationSource?: string }>;
    readonly turnItems?: ReadonlyArray<OrchestrationV2TurnItem>;
    readonly steerFails?: boolean;
    readonly failMessageIds?: ReadonlySet<string>;
    readonly expectedReads?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const commands = yield* Ref.make<ReadonlyArray<OrchestrationV2ServerCommand>>([]);
    const sends = yield* Ref.make<ReadonlyArray<ThreadManagementService.ThreadManagementSendInput>>(
      [],
    );
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const reads = yield* Queue.unbounded<void>();
    let readIndex = 0;
    const layer = ForkBotInboxReactor.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
            dispatch: (command) =>
              Ref.update(commands, (recorded) => [...recorded, command]).pipe(
                Effect.as({ sequence: 1, storedEvents: [] }),
              ),
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () => {
              const currentRuns =
                input.runsByRead?.[Math.min(readIndex, input.runsByRead.length - 1)] ??
                input.runs ??
                [];
              readIndex += 1;
              return Queue.offer(reads, undefined).pipe(
                Effect.as({
                  thread,
                  runs: currentRuns,
                  messages: input.messages ?? [],
                  turnItems: input.turnItems ?? [],
                } as never),
              );
            },
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: (send) =>
              input.steerFails || input.failMessageIds?.has(send.messageId)
                ? Effect.fail(
                    new ThreadManagementService.ThreadManagementNoSteerableRunError({
                      threadId: send.threadId,
                      mode: "steer",
                    }),
                  )
                : Ref.update(sends, (recorded) => [...recorded, send]).pipe(
                    Effect.as({ delivery: send.mode === "queue" ? "queued" : "steered" } as never),
                  ),
          }),
        ),
      ),
    );
    return yield* Effect.gen(function* () {
      const reactor = yield* ForkBotInboxReactor.ForkBotInboxReactor;
      yield* reactor.start();
      const toSend = input.events ?? [turnRunning("turn:1")];
      for (const event of toSend) {
        yield* Queue.offer(events, event);
      }
      const expectedReads = input.expectedReads ?? 1;
      for (let i = 0; i < expectedReads; i += 1) {
        yield* Queue.take(reads);
      }
      yield* reactor.drain;
      return { commands: yield* Ref.get(commands), sends: yield* Ref.get(sends) };
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped);

const deliverTo = (
  thread: OrchestrationV2AppThread,
  input: { readonly steerFails?: boolean; readonly failMessageIds?: ReadonlySet<string> } = {},
) => runReactor(thread, input);

describe("ForkBotInboxReactor", () => {
  it.effect(
    "steers each inbox message into the run that started, oldest first, then drops it",
    () =>
      Effect.gen(function* () {
        const { commands, sends } = yield* deliverTo(botThread);
        assert.deepStrictEqual(
          sends.map((send) => [send.messageId, send.mode, send.senderThreadId, send.text]),
          [
            [
              `fork-bot-inbox:${THREAD_ID}:message:a`,
              "steer",
              "cfo",
              "From the CFO: see the Chase thread",
            ],
            [
              `fork-bot-inbox:${THREAD_ID}:message:b`,
              "steer",
              undefined,
              "From the Scheduler: Friday moved",
            ],
          ],
        );
        assert.deepStrictEqual(
          commands.map((command) => command.type === "thread.bot.inbox" && command.delivered),
          [["message:a"], ["message:b"]],
        );
      }),
  );

  it.effect("keeps the inbox for the next run when this one cannot take a steer", () =>
    Effect.gen(function* () {
      const { commands } = yield* deliverTo(botThread, { steerFails: true });
      assert.deepStrictEqual(commands, []);
    }),
  );

  it.effect("steers later inbox messages when an earlier one cannot", () =>
    Effect.gen(function* () {
      const { commands, sends } = yield* deliverTo(botThread, {
        failMessageIds: new Set([`fork-bot-inbox:${THREAD_ID}:message:a`]),
      });
      assert.deepStrictEqual(
        sends.map((send) => send.messageId),
        [`fork-bot-inbox:${THREAD_ID}:message:b`],
      );
      assert.deepStrictEqual(
        commands.map((command) => command.type === "thread.bot.inbox" && command.delivered),
        [["message:b"]],
      );
    }),
  );

  // fork: comma-drafts. A sent Comma draft leaves its note in an ordinary thread's inbox.
  it.effect("delivers to a thread with no bot too", () =>
    Effect.gen(function* () {
      const { sends } = yield* deliverTo({ ...botThread, botId: null });
      assert.deepStrictEqual(sends.length > 0, true);
    }),
  );

  it.effect("ignores subagent threads even if they carry stale inbox entries", () =>
    Effect.gen(function* () {
      const { commands, sends } = yield* deliverTo({
        ...botThread,
        botId: null,
        lineage: {
          parentThreadId: ThreadId.make("thread:parent"),
          relationshipToParent: "subagent",
          rootThreadId: ThreadId.make("thread:parent"),
        },
      });
      assert.deepStrictEqual(sends, []);
      assert.deepStrictEqual(commands, []);
    }),
  );

  it.effect(
    "auto-wakes an idle bot thread once per batch when its inbox reaches the threshold",
    () =>
      Effect.gen(function* () {
        const full = { ...botThread, botInbox: inboxBatch(FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD) };
        const { sends } = yield* runReactor(full, {
          events: [botSetEvent(full, 1), botSetEvent(full, 2)],
          expectedReads: 2,
        });
        assert.deepStrictEqual(
          sends.map((send) => [send.mode, send.messageId, send.creationSource]),
          [["queue", `fork-bot-inbox-wake:${THREAD_ID}:msg:0`, "server"]],
        );
      }),
  );

  it.effect("does not auto-wake when the bot thread already has an active or queued run", () =>
    Effect.gen(function* () {
      const full = { ...botThread, botInbox: inboxBatch(FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD) };
      for (const status of ["preparing", "starting", "running", "waiting", "queued"] as const) {
        const { sends } = yield* runReactor(full, {
          events: [botSetEvent(full, 1)],
          runs: [{ status }],
          expectedReads: 1,
        });
        assert.deepStrictEqual(sends, [], `must not queue another run while ${status}`);
      }
    }),
  );

  it.effect("defers flushing botInbox during a transient fork-bot-retry turn", () =>
    Effect.gen(function* () {
      const { commands, sends } = yield* runReactor(botThread, {
        runs: [
          {
            status: "running",
            ordinal: 269,
            userMessageId: MessageId.make("fork-bot-retry:run:267:1"),
          },
        ],
      });
      assert.deepStrictEqual(sends, []);
      assert.deepStrictEqual(commands, []);
    }),
  );

  it.effect(
    "re-queues cancelled fork-bot-inbox steers back into botInbox with fresh retry ids when a run fails",
    () =>
      Effect.gen(function* () {
        const failedRun: OrchestrationV2Run = {
          id: RunId.make("run:267"),
          threadId: THREAD_ID,
          ordinal: 267,
          providerInstanceId: INSTANCE_ID,
          modelSelection: { instanceId: INSTANCE_ID, model: "test" },
          providerThreadId: null,
          userMessageId: MessageId.make("msg:267"),
          rootNodeId: NodeId.make("node:267"),
          activeAttemptId: null,
          status: "failed",
          queuePosition: null,
          requestedAt: NOW,
          startedAt: NOW,
          completedAt: NOW,
          checkpointId: null,
          contextHandoffId: null,
        };
        const cancelledSteer = (
          ordinal: number,
          messageId: string,
          text: string,
          senderThreadId?: ThreadId,
        ): OrchestrationV2TurnItem => ({
          id: TurnItemId.make(`item:${ordinal}`),
          threadId: THREAD_ID,
          runId: failedRun.id,
          nodeId: NodeId.make("node:267"),
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal,
          status: "cancelled",
          title: null,
          startedAt: NOW,
          completedAt: NOW,
          updatedAt: NOW,
          type: "user_message",
          createdBy: "agent",
          creationSource: "mcp",
          messageId: MessageId.make(messageId),
          ...(senderThreadId === undefined ? {} : { senderThreadId }),
          inputIntent: "steer",
          text,
          attachments: [],
        });
        const { commands } = yield* runReactor(botThread, {
          events: [
            {
              type: "run.updated",
              id: EventId.make("event:run:267:failed"),
              threadId: THREAD_ID,
              runId: failedRun.id,
              occurredAt: NOW,
              payload: failedRun,
            } as OrchestrationV2DomainEvent,
          ],
          turnItems: [
            cancelledSteer(
              2,
              `fork-bot-inbox:${THREAD_ID}:message:a:retry:265`,
              "From the CFO: see the Chase thread",
              ThreadId.make("cfo"),
            ),
            cancelledSteer(1, `fork-bot-inbox:${THREAD_ID}:message:b`, "From the Scheduler: moved"),
            // Regular non-inbox steer is left to upstream Orchestrator handling.
            cancelledSteer(3, "message:manual-steer", "Regular steer"),
          ],
        });
        assert.deepStrictEqual(
          commands.map((cmd) => (cmd.type === "thread.bot.inbox" ? cmd.add : null)),
          [
            {
              messageId: "message:b:retry:267",
              text: "[T3 Code: this inbox message was queued when the previous run ended. Handle it only if not already processed.]\n\nFrom the Scheduler: moved",
            },
            {
              messageId: "message:a:retry:267",
              text: "[T3 Code: this inbox message was queued when the previous run ended. Handle it only if not already processed.]\n\nFrom the CFO: see the Chase thread",
              senderThreadId: "cfo",
            },
          ],
        );
      }),
  );

  it.effect(
    "does not flush a :retry:<ordinal> inbox copy into the immediate follow-up provider wake run",
    () =>
      Effect.gen(function* () {
        const failedRun: OrchestrationV2Run = {
          id: RunId.make("run:267"),
          threadId: THREAD_ID,
          ordinal: 267,
          providerInstanceId: INSTANCE_ID,
          modelSelection: { instanceId: INSTANCE_ID, model: "test" },
          providerThreadId: null,
          userMessageId: MessageId.make("msg:267"),
          rootNodeId: NodeId.make("node:267"),
          activeAttemptId: null,
          status: "failed",
          queuePosition: null,
          requestedAt: NOW,
          startedAt: NOW,
          completedAt: NOW,
          checkpointId: null,
          contextHandoffId: null,
        };
        const providerWakeRun: OrchestrationV2Run = {
          ...failedRun,
          id: RunId.make("run:268"),
          ordinal: 268,
          userMessageId: MessageId.make("provider-continuation:thread:268"),
          status: "running",
          completedAt: null,
        };
        const threadWithRetry: OrchestrationV2AppThread = {
          ...botThread,
          botInbox: [
            {
              messageId: "message:b:retry:267",
              text: "From the Scheduler: moved",
              sentAt: "2026-12-01T11:00:00.000Z",
            },
          ],
        };
        const { sends } = yield* runReactor(threadWithRetry, {
          runs: [failedRun, providerWakeRun],
          messages: [{ id: providerWakeRun.userMessageId, creationSource: "provider" }],
          events: [
            {
              type: "provider-turn.updated",
              id: EventId.make("event:turn:268:running"),
              threadId: THREAD_ID,
              runId: providerWakeRun.id,
              occurredAt: NOW,
              payload: {
                id: ProviderTurnId.make("pturn:268"),
                providerThreadId: ProviderThreadId.make("pthread:1"),
                nodeId: NodeId.make("node:268"),
                runAttemptId: RunAttemptId.make("attempt:268"),
                nativeTurnRef: null,
                ordinal: 1,
                status: "running",
                startedAt: NOW,
                completedAt: null,
              },
            } as OrchestrationV2DomainEvent,
          ],
        });
        assert.deepStrictEqual(sends, []);
      }),
  );

  it.effect(
    "wakes a bot when its active run completes after the inbox reached the auto-wake threshold",
    () =>
      Effect.gen(function* () {
        const busyThread: OrchestrationV2AppThread = {
          ...botThread,
          botInbox: inboxBatch(15, "busy"),
        };
        const activeRun: OrchestrationV2Run = {
          id: RunId.make("run:busy:1"),
          threadId: THREAD_ID,
          ordinal: 1,
          providerInstanceId: INSTANCE_ID,
          modelSelection: { instanceId: INSTANCE_ID, model: "test" },
          providerThreadId: null,
          userMessageId: MessageId.make("msg:busy:0"),
          rootNodeId: NodeId.make("node:busy:1"),
          activeAttemptId: null,
          status: "running",
          queuePosition: null,
          requestedAt: NOW,
          startedAt: NOW,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        };
        const completedRun: OrchestrationV2Run = {
          ...activeRun,
          status: "completed",
          completedAt: NOW,
        };
        const { sends } = yield* runReactor(busyThread, {
          runsByRead: [[activeRun], [completedRun]],
          expectedReads: 2,
          events: [
            botSetEvent(busyThread, 15),
            {
              type: "run.updated",
              id: EventId.make("event:run:busy:1:completed"),
              threadId: THREAD_ID,
              runId: activeRun.id,
              occurredAt: NOW,
              payload: completedRun,
            } as OrchestrationV2DomainEvent,
          ],
        });
        assert.equal(sends.length, 1);
        assert.include(String(sends[0]?.messageId), "fork-bot-inbox-wake:");
      }),
  );
});

const CODEX_ID = ProviderInstanceId.make("codex");
/** The real orchestrator and thread service, with a provider that would take a turn. */
const layerRealThreads = McpToolkitSupport.makeMcpTestBaseLayer({
  adapterRegistry: ProviderAdapterRegistry.layerSingle(
    McpToolkitSupport.makeScriptedProviderAdapter({
      instanceId: CODEX_ID,
      driver: ProviderDriverKind.make("codex"),
      model: "test",
      cwd: "/tmp",
      capabilities: ClaudeProviderCapabilities,
      turns: [],
    }),
  ),
});

// A turn can end before its waiting notes go out, and a note
// sent as a steer must then wait for the bot's next turn instead of starting one.
it.effect("a note in the inbox does not wake a bot whose turn already ended", () =>
  Effect.gen(function* () {
    const events = yield* EventSink.EventSinkV2;
    const provider = {
      providerInstanceId: CODEX_ID,
      modelSelection: { instanceId: CODEX_ID, model: "test" },
    };
    const run = makeRun(THREAD_ID, RunId.make("run:ended"), NOW, {
      ...provider,
      status: "completed",
      startedAt: NOW,
      completedAt: NOW,
    });
    yield* events.write({
      events: [
        threadCreatedEvent("seed:bot", { ...botThread, ...provider }),
        runEvent("seed:run", "run.created", run),
      ],
    });
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const looked = yield* Queue.unbounded<void>();
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const services = yield* Layer.build(ForkBotInboxReactor.layer).pipe(
      Effect.provideService(Orchestrator.OrchestratorV2, {
        ...orchestrator,
        streamDomainEvents: Stream.make(turnRunning("turn:ended")),
      }),
      Effect.provideService(ProjectionStore.ProjectionStoreV2, {
        ...projections,
        getThreadRecords: (...input) =>
          Effect.tap(projections.getThreadRecords(...input), () => Queue.offer(looked, undefined)),
      }),
    );
    const reactor = Context.get(services, ForkBotInboxReactor.ForkBotInboxReactor);
    yield* reactor.start();
    yield* Queue.take(looked);
    yield* reactor.drain;

    const { thread, runs } = yield* projections.getThreadRecords(THREAD_ID, ["runs"]);
    assert.deepEqual(
      runs.map(({ status }) => status),
      ["completed"],
      "the note started a turn",
    );
    assert.deepEqual(
      thread.botInbox?.map(({ messageId }) => messageId),
      ["message:a", "message:b"],
      "a note left the inbox unread",
    );

    // Nothing else held the note back: a message that asks for a turn gets one here.
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const asked = yield* threads.sendToThread({
      projectId: botThread.projectId,
      threadId: THREAD_ID,
      commandId: CommandId.make("ask"),
      messageId: MessageId.make("message:ask"),
      text: "Check the queue",
      attachments: [],
      mode: "queue",
      createdBy: "agent",
      creationSource: "mcp",
    });
    assert.equal(asked.delivery, "started");
  }).pipe(Effect.scoped, Effect.provide(layerRealThreads)),
);
