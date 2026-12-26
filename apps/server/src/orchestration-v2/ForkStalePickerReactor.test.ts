import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2ServerCommand,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ForkStalePickerReactor from "./ForkStalePickerReactor.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const T0 = DateTime.makeUnsafe(0);
const THREAD_ID = ThreadId.make("thread:ops-watch");
const INSTANCE_ID = ProviderInstanceId.make("claude");
const REQUEST_ID = RuntimeRequestId.make("request:picker");
const NODE_ID = NodeId.make("node:picker");

const run = (ordinal: number, status: OrchestrationV2Run["status"]): OrchestrationV2Run => ({
  id: RunId.make(`run:${ordinal}`),
  threadId: THREAD_ID,
  ordinal,
  providerInstanceId: INSTANCE_ID,
  modelSelection: { instanceId: INSTANCE_ID, model: "test" },
  providerThreadId: null,
  userMessageId: MessageId.make(`message:${ordinal}`),
  rootNodeId: null,
  activeAttemptId: null,
  status,
  requestedAt: T0,
  startedAt: status === "queued" ? null : T0,
  completedAt: null,
  checkpointId: null,
  contextHandoffId: null,
});

const runCreated = (payload: OrchestrationV2Run): OrchestrationV2DomainEvent => ({
  id: EventId.make(`event:${payload.id}`),
  type: "run.created",
  threadId: THREAD_ID,
  runId: payload.id,
  occurredAt: T0,
  payload,
});

const pickerAsked: OrchestrationV2DomainEvent = {
  id: EventId.make("event:picker"),
  type: "runtime-request.updated",
  threadId: THREAD_ID,
  nodeId: NODE_ID,
  occurredAt: T0,
  payload: {
    id: REQUEST_ID,
    nodeId: NODE_ID,
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "user_input",
    status: "pending",
    responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session:1") },
    createdAt: T0,
    resolvedAt: null,
  },
};

/** A thread whose waiting run 1 asked two questions at T0, plus `queued` runs behind it. */
const seed = Effect.fn("seed")(function* (input: {
  readonly botId: string | null;
  readonly queued: number;
}) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const events: Array<OrchestrationV2DomainEvent> = [
    {
      id: EventId.make("event:thread"),
      type: "thread.created",
      threadId: THREAD_ID,
      occurredAt: T0,
      payload: {
        id: THREAD_ID,
        projectId: ProjectId.make("project:bots"),
        title: "Ops Watch",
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
        createdAt: T0,
        updatedAt: T0,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
        botId: input.botId,
      },
    },
    runCreated(run(1, "waiting")),
    pickerAsked,
    {
      id: EventId.make("event:picker-item"),
      type: "turn-item.updated",
      threadId: THREAD_ID,
      nodeId: NODE_ID,
      occurredAt: T0,
      payload: {
        id: TurnItemId.make("item:picker"),
        type: "user_input_request",
        threadId: THREAD_ID,
        runId: RunId.make("run:1"),
        nodeId: NODE_ID,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "waiting",
        title: null,
        startedAt: T0,
        completedAt: null,
        updatedAt: T0,
        requestId: REQUEST_ID,
        questions: [
          { id: "Rotate the key?", header: "Key", question: "Rotate the key?", options: [] },
          { id: "Clear the cache?", header: "Disk", question: "Clear the cache?", options: [] },
        ],
      },
    },
  ];
  for (let ordinal = 2; ordinal < 2 + input.queued; ordinal++) {
    events.push(runCreated(run(ordinal, "queued")));
  }
  yield* Effect.forEach(events, (event) => store.apply(event), { discard: true });
});

const expired: OrchestrationV2ServerCommand = {
  type: "runtime-request.respond",
  commandId: CommandId.make(`server:fork-stale-picker:${THREAD_ID}:${REQUEST_ID}`),
  threadId: THREAD_ID,
  requestId: REQUEST_ID,
  decision: "cancel",
  answers: {
    "Rotate the key?": ForkStalePickerReactor.STALE_PICKER_ANSWER,
    "Clear the cache?": ForkStalePickerReactor.STALE_PICKER_ANSWER,
  },
};

/**
 * Runs `body` against a real projection store in memory and a reactor whose dispatches are
 * recorded. `reads` marks each projection read, after which the watch has slept or finished.
 */
const withReactor = <A, E>(
  body: (harness: {
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    readonly emit: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly read: Effect.Effect<void>;
    readonly dispatched: Effect.Effect<ReadonlyArray<OrchestrationV2ServerCommand>>;
    readonly firstDispatch: Effect.Effect<void>;
    readonly drain: Effect.Effect<void>;
  }) => Effect.Effect<A, E, ProjectionStore.ProjectionStoreV2 | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const reads = yield* Queue.unbounded<void>();
    const commands = yield* Ref.make<ReadonlyArray<OrchestrationV2ServerCommand>>([]);
    const dispatchedOnce = yield* Deferred.make<void>();
    const store = ProjectionStore.layer.pipe(
      Layer.provide(NodeCrypto.layerDigest),
      Layer.provideMerge(SqlitePersistence.layerMemory),
    );
    const countedStore = Layer.effect(
      ProjectionStore.ProjectionStoreV2,
      Effect.map(ProjectionStore.ProjectionStoreV2, (real) => ({
        ...real,
        getThreadRecords: ((threadId, fields, filter) =>
          real
            .getThreadRecords(threadId, fields, filter)
            .pipe(Effect.tap(() => Queue.offer(reads, undefined)))) as typeof real.getThreadRecords,
      })),
    ).pipe(Layer.provideMerge(store));
    const reactor = ForkStalePickerReactor.layer.pipe(
      Layer.provideMerge(countedStore),
      Layer.provide(
        Layer.mock(Orchestrator.OrchestratorV2)({
          streamDomainEvents: Stream.fromQueue(events),
          dispatch: (command) =>
            Ref.update(commands, (recorded) => [...recorded, command]).pipe(
              Effect.andThen(Deferred.succeed(dispatchedOnce, undefined)),
              Effect.as({ sequence: 1, storedEvents: [] }),
            ),
        }),
      ),
    );
    return yield* Effect.gen(function* () {
      const service = yield* ForkStalePickerReactor.ForkStalePickerReactor;
      return yield* body({
        start: service.start(),
        emit: (event) => Queue.offer(events, event).pipe(Effect.asVoid),
        read: Queue.take(reads),
        dispatched: Ref.get(commands),
        firstDispatch: Deferred.await(dispatchedOnce),
        drain: service.drain,
      });
    }).pipe(Effect.provide(reactor));
  }).pipe(Effect.scoped);

describe("ForkStalePickerReactor", () => {
  it.effect("expires a stale picker on start when a run is queued behind it", () =>
    withReactor((harness) =>
      Effect.gen(function* () {
        yield* seed({ botId: "ops-watch", queued: 1 });
        yield* TestClock.adjust(Duration.hours(13));
        yield* harness.start;
        yield* harness.firstDispatch;
        assert.deepStrictEqual(yield* harness.dispatched, [expired]);
      }),
    ),
  );

  it.effect("holds a younger picker until it reaches the hour, then expires it", () =>
    withReactor((harness) =>
      Effect.gen(function* () {
        yield* seed({ botId: "ops-watch", queued: 0 });
        yield* harness.start;
        yield* TestClock.adjust(Duration.minutes(20));
        const queued = run(2, "queued");
        yield* (yield* ProjectionStore.ProjectionStoreV2).apply(runCreated(queued));
        yield* harness.emit(runCreated(queued));
        yield* harness.read;
        yield* TestClock.adjust(
          Duration.subtract(ForkStalePickerReactor.STALE_PICKER_AFTER, Duration.minutes(21)),
        );
        assert.deepStrictEqual(yield* harness.dispatched, []);
        yield* TestClock.adjust(Duration.minutes(1));
        yield* harness.firstDispatch;
        assert.deepStrictEqual(yield* harness.dispatched, [expired]);
      }),
    ),
  );

  it.effect.each([
    { name: "with nothing queued behind it", botId: "ops-watch", queued: 0 },
    { name: "on a thread that is not a bot's", botId: null, queued: 1 },
  ])("leaves a stale picker open $name", ({ botId, queued }) =>
    withReactor((harness) =>
      Effect.gen(function* () {
        yield* seed({ botId, queued });
        yield* TestClock.adjust(Duration.hours(13));
        yield* harness.start;
        yield* harness.emit(pickerAsked);
        yield* harness.read;
        yield* harness.drain;
        assert.deepStrictEqual(yield* harness.dispatched, []);
      }),
    ),
  );
});
