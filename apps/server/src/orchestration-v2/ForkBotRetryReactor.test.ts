import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ForkBotLimits from "./ForkBotLimits.ts";
import * as ForkBotRetryReactor from "./ForkBotRetryReactor.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const NOW = DateTime.makeUnsafe("2026-12-22T05:30:00.000Z");
const THREAD_ID = ThreadId.make("thread:bot-retry");
const INSTANCE_ID = ProviderInstanceId.make("claudeAgent");

const botThread = (
  overrides: Partial<OrchestrationV2AppThread> = {},
): OrchestrationV2AppThread => ({
  id: THREAD_ID,
  projectId: ProjectId.make("project:bots"),
  title: "AUF Platform",
  providerInstanceId: INSTANCE_ID,
  modelSelection: { instanceId: INSTANCE_ID, model: "claude-opus-5-5" },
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
  botId: "auf-platform",
  ...overrides,
});

const makeRun = (
  ordinal: number,
  overrides: Partial<OrchestrationV2Run> = {},
): OrchestrationV2Run => ({
  id: RunId.make(`run:bot:${ordinal}`),
  threadId: THREAD_ID,
  ordinal,
  providerInstanceId: INSTANCE_ID,
  modelSelection: { instanceId: INSTANCE_ID, model: "claude-opus-5-5" },
  providerThreadId: null,
  userMessageId: MessageId.make(`msg:${ordinal}`),
  rootNodeId: NodeId.make(`node:${ordinal}`),
  activeAttemptId: null,
  status: "failed",
  queuePosition: null,
  requestedAt: NOW,
  startedAt: NOW,
  completedAt: NOW,
  checkpointId: null,
  contextHandoffId: null,
  ...overrides,
});

const errorItem = (
  runId: RunId,
  failure: Extract<OrchestrationV2TurnItem, { type: "error" }>["failure"],
): OrchestrationV2TurnItem => ({
  id: TurnItemId.make(`err:${runId}`),
  threadId: THREAD_ID,
  runId,
  nodeId: NodeId.make("node:err"),
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 2,
  status: "failed",
  title: "Error",
  startedAt: NOW,
  completedAt: NOW,
  updatedAt: NOW,
  type: "error",
  failure,
});

const commandItem = (runId: RunId): OrchestrationV2TurnItem => ({
  id: TurnItemId.make(`cmd:${runId}`),
  threadId: THREAD_ID,
  runId,
  nodeId: NodeId.make("node:cmd"),
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  startedAt: NOW,
  completedAt: NOW,
  updatedAt: NOW,
  type: "command_execution",
  input: "git status",
  exitCode: 0,
  output: "",
});

const userMsg = (id: MessageId, text: string): OrchestrationV2ConversationMessage => ({
  id,
  threadId: THREAD_ID,
  runId: null,
  nodeId: null,
  role: "user",
  createdBy: "agent",
  creationSource: "mcp",
  text,
  attachments: [],
  streaming: false,
  createdAt: NOW,
  updatedAt: NOW,
});

const runFailedEvent = (run: OrchestrationV2Run): OrchestrationV2DomainEvent =>
  ({
    type: "run.updated",
    id: EventId.make(`ev:failed:${run.id}`),
    threadId: run.threadId,
    runId: run.id,
    occurredAt: NOW,
    payload: run,
  }) as OrchestrationV2DomainEvent;

const runCreatedEvent = (run: OrchestrationV2Run): OrchestrationV2DomainEvent =>
  ({
    type: "run.created",
    id: EventId.make(`ev:created:${run.id}`),
    threadId: run.threadId,
    runId: run.id,
    occurredAt: NOW,
    payload: run,
  }) as OrchestrationV2DomainEvent;

// Usage limits are covered end to end in stories/ForkBotLimits.story.ts.
const layerNoLimits = ForkBotLimits.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerSettings.layerTest()),
);

describe("ForkBotRetryReactor", () => {
  it("classifies transient 429 and 503 failures and rejects non-transient or long-reset failures", () => {
    const runId = RunId.make("run:1");
    const nowMs = DateTime.toEpochMillis(NOW);

    assert.deepInclude(
      ForkBotRetryReactor.classifyTransientBotFailure(
        [
          errorItem(runId, {
            class: "provider_error",
            message: "429 Too Many Requests",
            code: "api_error_429",
            retryable: true,
            resetAt: null,
          }),
        ],
        runId,
        nowMs,
      ),
      { code: "api_error_429", label: "429 rate limit" },
    );

    assert.deepInclude(
      ForkBotRetryReactor.classifyTransientBotFailure(
        [
          errorItem(runId, {
            class: "provider_error",
            message: "API Error: 503 auth_unavailable: no auth available",
            code: "api_error_503",
            retryable: null,
          }),
        ],
        runId,
        nowMs,
      ),
      { code: "api_error_503", label: "503 service unavailable" },
    );

    assert.isNull(
      ForkBotRetryReactor.classifyTransientBotFailure(
        [
          errorItem(runId, {
            class: "provider_error",
            message: "Request contains an invalid argument.",
            code: "BINVALID_ARGUMENT",
            retryable: false,
          }),
        ],
        runId,
        nowMs,
      ),
    );

    // A limited subscription refuses every retry, so its work is handed over, not backed off.
    assert.isNull(
      ForkBotRetryReactor.classifyTransientBotFailure(
        [
          errorItem(runId, {
            class: "usage_limit",
            message: "Claude API rate limit reached. Try again later.",
            code: "api_error_429",
            retryable: true,
            resetAt: null,
          }),
        ],
        runId,
        nowMs,
      ),
    );
  });

  it.effect(
    "retries transient 429 and 503 runs with bounded backoff and stops at max attempts",
    () =>
      Effect.gen(function* () {
        const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
        const reads = yield* Queue.unbounded<void>();
        const sentQueue = yield* Queue.unbounded<{
          readonly messageId: string;
          readonly text: string;
        }>();
        const sent: Array<{ readonly messageId: string; readonly text: string }> = [];
        let thread = botThread();
        const runs: Array<OrchestrationV2Run> = [];
        const turnItems: Array<OrchestrationV2TurnItem> = [];
        const messages: Array<OrchestrationV2ConversationMessage> = [
          userMsg(MessageId.make("msg:217"), "From the Messages: review PR #42."),
        ];

        const layer = ForkBotRetryReactor.makeLayer({ delaysMs: [1_000, 2_000] }).pipe(
          Layer.provide(
            Layer.mergeAll(
              layerNoLimits,
              Layer.succeed(Orchestrator.OrchestratorV2, {
                streamDomainEvents: Stream.fromQueue(events),
              } as unknown as Orchestrator.OrchestratorV2Shape),
              Layer.succeed(ProjectionStore.ProjectionStoreV2, {
                getThreadRecords: (_threadId: ThreadId, fields: ReadonlyArray<string>) =>
                  Effect.gen(function* () {
                    if (fields.includes("runs")) {
                      yield* Queue.offer(reads, undefined);
                    }
                    return {
                      thread,
                      runs: [...runs],
                      turnItems: [...turnItems],
                      messages: [...messages],
                      runtimeRequests: [],
                    };
                  }),
              } as unknown as ProjectionStore.ProjectionStoreV2Shape),
              Layer.succeed(ThreadManagementService.ThreadManagementService, {
                sendToThread: (input: { readonly messageId: string; readonly text: string }) =>
                  Effect.gen(function* () {
                    const record = { messageId: input.messageId, text: input.text };
                    sent.push(record);
                    yield* Queue.offer(sentQueue, record);
                    return { delivery: "queued" };
                  }),
              } as unknown as ThreadManagementService.ThreadManagementServiceShape),
            ),
          ),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const reactor = yield* ForkBotRetryReactor.ForkBotRetryReactor;
            yield* reactor.start();

            // Attempt 1: 429 before any tool work -> retries after 1s with original wake text.
            const run1 = makeRun(217, { userMessageId: MessageId.make("msg:217") });
            runs.push(run1);
            turnItems.push(
              errorItem(run1.id, {
                class: "provider_error",
                message: "429 Too Many Requests",
                code: "api_error_429",
                retryable: true,
                resetAt: null,
              }),
            );
            yield* Queue.offer(events, runFailedEvent(run1));
            yield* Queue.take(reads);
            yield* reactor.drain;
            assert.lengthOf(sent, 0);

            yield* TestClock.adjust("1 second");
            const firstRetry = yield* Queue.take(sentQueue);
            yield* Queue.take(reads);
            assert.equal(firstRetry.messageId, `fork-bot-retry:${run1.id}:1`);
            assert.include(firstRetry.text, "retry 1/2");
            assert.include(firstRetry.text, "From the Messages: review PR #42.");

            // Attempt 2: retry 1 fails mid-turn on 503 -> retries after 2s with mid-turn continue note.
            const run2 = makeRun(218, { userMessageId: MessageId.make(firstRetry.messageId) });
            runs.push(run2);
            turnItems.push(
              commandItem(run2.id),
              errorItem(run2.id, {
                class: "provider_error",
                message: "API Error: 503 auth_unavailable",
                code: "api_error_503",
                retryable: null,
              }),
            );
            yield* Queue.offer(events, runFailedEvent(run2));
            yield* Queue.take(reads);
            yield* reactor.drain;
            yield* TestClock.adjust("1 second");
            assert.lengthOf(sent, 1);

            yield* TestClock.adjust("1 second");
            const secondRetry = yield* Queue.take(sentQueue);
            yield* Queue.take(reads);
            assert.equal(secondRetry.messageId, `fork-bot-retry:${run1.id}:2`);
            assert.include(secondRetry.text, "retry 2/2");
            assert.include(secondRetry.text, "Continue where you left off.");

            // Attempt 3: maxAttempts (2) exhausted -> no further retry.
            const run3 = makeRun(219, { userMessageId: MessageId.make(secondRetry.messageId) });
            runs.push(run3);
            turnItems.push(
              errorItem(run3.id, {
                class: "provider_error",
                message: "API Error: 503 auth_unavailable",
                code: "api_error_503",
                retryable: null,
              }),
            );
            yield* Queue.offer(events, runFailedEvent(run3));
            yield* Queue.take(reads);
            yield* reactor.drain;
            yield* TestClock.adjust("10 seconds");
            assert.lengthOf(sent, 2);

            // Non-bot thread is never retried.
            thread = botThread({ botId: null });
            const run4 = makeRun(220, { userMessageId: MessageId.make("msg:220") });
            runs.push(run4);
            turnItems.push(
              errorItem(run4.id, {
                class: "provider_error",
                message: "API Error: 503 auth_unavailable",
                code: "api_error_503",
                retryable: null,
              }),
            );
            yield* Queue.offer(events, runFailedEvent(run4));
            yield* Queue.take(reads);
            yield* reactor.drain;
            yield* TestClock.adjust("10 seconds");
            assert.lengthOf(sent, 2);
          }),
        ).pipe(Effect.provide(layer));
      }),
  );

  it.effect("cancels pending retry when a newer run starts before the backoff timer fires", () =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
      const reads = yield* Queue.unbounded<void>();
      const sent: Array<string> = [];
      const thread = botThread();
      const run1 = makeRun(39, { userMessageId: MessageId.make("msg:39") });
      const runs: Array<OrchestrationV2Run> = [run1];
      const turnItems: Array<OrchestrationV2TurnItem> = [
        errorItem(run1.id, {
          class: "provider_error",
          message: "API Error: 503 auth_unavailable",
          code: "api_error_503",
          retryable: null,
        }),
      ];

      const layer = ForkBotRetryReactor.makeLayer({ delaysMs: [5_000] }).pipe(
        Layer.provide(
          Layer.mergeAll(
            layerNoLimits,
            Layer.succeed(Orchestrator.OrchestratorV2, {
              streamDomainEvents: Stream.fromQueue(events),
            } as unknown as Orchestrator.OrchestratorV2Shape),
            Layer.succeed(ProjectionStore.ProjectionStoreV2, {
              getThreadRecords: () =>
                Queue.offer(reads, undefined).pipe(
                  Effect.as({
                    thread,
                    runs: [...runs],
                    turnItems,
                    messages: [userMsg(MessageId.make("msg:39"), "Check gateway.")],
                    runtimeRequests: [],
                  }),
                ),
            } as unknown as ProjectionStore.ProjectionStoreV2Shape),
            Layer.succeed(ThreadManagementService.ThreadManagementService, {
              sendToThread: (input: { readonly messageId: string }) => {
                sent.push(input.messageId);
                return Effect.succeed({ delivery: "queued" });
              },
            } as unknown as ThreadManagementService.ThreadManagementServiceShape),
          ),
        ),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const reactor = yield* ForkBotRetryReactor.ForkBotRetryReactor;
          yield* reactor.start();

          yield* Queue.offer(events, runFailedEvent(run1));
          yield* Queue.take(reads);
          yield* reactor.drain;

          // Newer run starts 2 seconds later -> cancels the 5-second retry.
          yield* TestClock.adjust("2 seconds");
          const run2 = makeRun(40, { status: "running", userMessageId: MessageId.make("msg:40") });
          runs.push(run2);
          yield* Queue.offer(events, runCreatedEvent(run2));
          yield* TestClock.adjust("10 seconds");
          assert.isEmpty(sent);
        }),
      ).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "preserves retry attempt count and origin message across intervening failed notification runs",
    () =>
      Effect.gen(function* () {
        const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
        const reads = yield* Queue.unbounded<void>();
        const sentQueue = yield* Queue.unbounded<{
          readonly messageId: string;
          readonly text: string;
        }>();
        const sent: Array<{ readonly messageId: string; readonly text: string }> = [];
        const thread = botThread();
        const runs: Array<OrchestrationV2Run> = [];
        const turnItems: Array<OrchestrationV2TurnItem> = [];
        const messages: Array<OrchestrationV2ConversationMessage> = [
          userMsg(MessageId.make("msg:267"), "Brain dump: resolve Erin rate."),
        ];

        const layer = ForkBotRetryReactor.makeLayer({ delaysMs: [1_000, 2_000] }).pipe(
          Layer.provide(
            Layer.mergeAll(
              layerNoLimits,
              Layer.succeed(Orchestrator.OrchestratorV2, {
                streamDomainEvents: Stream.fromQueue(events),
              } as unknown as Orchestrator.OrchestratorV2Shape),
              Layer.succeed(ProjectionStore.ProjectionStoreV2, {
                getThreadRecords: (_threadId: ThreadId, fields: ReadonlyArray<string>) =>
                  Effect.gen(function* () {
                    if (fields.includes("runs")) {
                      yield* Queue.offer(reads, undefined);
                    }
                    return {
                      thread,
                      runs: [...runs],
                      turnItems: [...turnItems],
                      messages: [...messages],
                      runtimeRequests: [],
                    };
                  }),
              } as unknown as ProjectionStore.ProjectionStoreV2Shape),
              Layer.succeed(ThreadManagementService.ThreadManagementService, {
                sendToThread: (input: { readonly messageId: string; readonly text: string }) =>
                  Effect.gen(function* () {
                    const record = { messageId: input.messageId, text: input.text };
                    sent.push(record);
                    yield* Queue.offer(sentQueue, record);
                    return { delivery: "queued" };
                  }),
              } as unknown as ThreadManagementService.ThreadManagementServiceShape),
            ),
          ),
        );

        const rateLimitError = (runId: RunId) =>
          errorItem(runId, {
            class: "provider_error",
            message: "429 Too Many Requests",
            code: "api_error_429",
            retryable: true,
            resetAt: null,
          });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const reactor = yield* ForkBotRetryReactor.ForkBotRetryReactor;
            yield* reactor.start();

            // 267 (brain dump) fails, then 268 (background_task notification) fires and fails.
            const run267 = makeRun(267, { userMessageId: MessageId.make("msg:267") });
            const run268 = makeRun(268, { userMessageId: MessageId.make("msg:bg:268") });
            runs.push(run267, run268);
            turnItems.push(rateLimitError(run267.id), rateLimitError(run268.id));
            yield* Queue.offer(events, runFailedEvent(run268));
            yield* Queue.take(reads);
            yield* reactor.drain;

            yield* TestClock.adjust("1 second");
            const retry1 = yield* Queue.take(sentQueue);
            yield* Queue.take(reads);
            assert.equal(retry1.messageId, `fork-bot-retry:${run267.id}:1`);
            assert.include(retry1.text, "retry 1/2");
            assert.include(retry1.text, "Brain dump: resolve Erin rate.");

            // 269 (retry 1/2) fails, then 270 (notification) fires and fails -> must advance to 2/2.
            const run269 = makeRun(269, { userMessageId: MessageId.make(retry1.messageId) });
            const run270 = makeRun(270, { userMessageId: MessageId.make("msg:bg:270") });
            runs.push(run269, run270);
            turnItems.push(rateLimitError(run269.id), rateLimitError(run270.id));
            yield* Queue.offer(events, runFailedEvent(run270));
            yield* Queue.take(reads);
            yield* reactor.drain;

            yield* TestClock.adjust("1 second");
            assert.lengthOf(sent, 1);
            yield* TestClock.adjust("1 second");
            const retry2 = yield* Queue.take(sentQueue);
            yield* Queue.take(reads);
            assert.equal(retry2.messageId, `fork-bot-retry:${run267.id}:2`);
            assert.include(retry2.text, "retry 2/2");

            // 271 (retry 2/2) fails, then 272 (notification) fires and fails -> must stop.
            const run271 = makeRun(271, { userMessageId: MessageId.make(retry2.messageId) });
            const run272 = makeRun(272, { userMessageId: MessageId.make("msg:bg:272") });
            runs.push(run271, run272);
            turnItems.push(rateLimitError(run271.id), rateLimitError(run272.id));
            yield* Queue.offer(events, runFailedEvent(run272));
            yield* Queue.take(reads);
            yield* reactor.drain;

            yield* TestClock.adjust("10 seconds");
            assert.lengthOf(sent, 2);
          }),
        ).pipe(Effect.provide(layer));
      }),
  );
});
