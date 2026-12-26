import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapter.ts";
import * as ForkCollabReactor from "./ForkCollabReactor.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process runs in these tests"),
} as ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "fork-collab" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const create = Effect.fn("forkCollabTest.create")(function* (
  id: string,
  input: { readonly botId?: string; readonly from?: ThreadId } = {},
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadId = ThreadId.make(id);
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${id}`),
    threadId,
    projectId: ProjectId.make("project:fork-collab"),
    title: id,
    modelSelection: { instanceId, model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: input.from === undefined ? "user" : "agent",
    creationSource: input.from === undefined ? "web" : "mcp",
    ...(input.botId === undefined
      ? {
          initialMessage: {
            messageId: MessageId.make(`first:${id}`),
            text: "Plan the ads",
            attachments: [],
            ...(input.from === undefined ? {} : { senderThreadId: input.from }),
          },
        }
      : {}),
  });
  if (input.botId !== undefined)
    yield* orchestrator.dispatch({
      type: "thread.bot.set",
      commandId: CommandId.make(`bot:${id}`),
      threadId,
      botId: input.botId,
    });
  return threadId;
});

const editOwner = Effect.fn("forkCollabTest.editOwner")(function* (
  threadId: ThreadId,
  change: "add" | "remove",
  ownerBotThreadId: ThreadId,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.owner.edit",
    commandId: CommandId.make(`${change}:${threadId}:${ownerBotThreadId}`),
    threadId,
    change,
    ownerBotThreadId,
  });
});

const runEnds = Effect.fn("forkCollabTest.runEnds")(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { runs } = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
  return {
    type: "run.updated",
    threadId,
    occurredAt: yield* DateTime.now,
    payload: { ...runs[0]!, status: "completed" },
  } as OrchestrationV2DomainEvent;
});

const react = Effect.fn("forkCollabTest.react")(function* (
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const fed = yield* Deferred.make<void>();
  yield* Effect.gen(function* () {
    const reactor = yield* ForkCollabReactor.ForkCollabReactor;
    yield* reactor.start();
    yield* Deferred.await(fed);
    yield* reactor.drain;
  }).pipe(
    Effect.provide(
      ForkCollabReactor.layer.pipe(
        Layer.provide(
          Layer.succeed(
            Orchestrator.OrchestratorV2,
            Orchestrator.OrchestratorV2.of({
              ...orchestrator,
              streamDomainEvents: Stream.fromIterable(events).pipe(
                Stream.concat(Stream.fromEffectDrain(Deferred.succeed(fed, undefined))),
              ),
            }),
          ),
        ),
      ),
    ),
  );
}, Effect.scoped);

const inboxOf = Effect.fn("forkCollabTest.inboxOf")(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { thread, runs } = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
  return { notes: thread.botInbox ?? [], runs: runs.length };
});

it.layer(layerTest)("ForkCollabReactor", (it) => {
  it.effect("leaves each owner one waiting note and starts no run", () =>
    Effect.gen(function* () {
      const ads = yield* create("bot:ads", { botId: "ads" });
      const events = yield* create("bot:events", { botId: "events" });
      const shared = yield* create("thread:shared");
      yield* editOwner(shared, "add", ads);
      const ended = yield* runEnds(shared);

      // One owner follows its thread as before.
      yield* react([ended]);
      assert.deepStrictEqual(yield* inboxOf(ads), { notes: [], runs: 0 });

      yield* editOwner(shared, "add", events);
      const later = {
        ...ended,
        payload: { ...ended.payload, id: "run:later" },
      } as OrchestrationV2DomainEvent;
      yield* react([ended, ended, later]);
      for (const owner of [ads, events]) {
        const { notes, runs } = yield* inboxOf(owner);
        assert.equal(notes.length, 1);
        assert.include(notes[0]!.text, shared);
        assert.equal(runs, 0);
      }
    }),
  );

  it.effect("skips the bot whose message the run answered", () =>
    Effect.gen(function* () {
      const ads = yield* create("bot:ads-2", { botId: "ads" });
      const events = yield* create("bot:events-2", { botId: "events" });
      const shared = yield* create("thread:asked-by-ads", { from: ads });
      yield* editOwner(shared, "add", ads);
      yield* editOwner(shared, "add", events);
      yield* react([yield* runEnds(shared)]);
      assert.equal((yield* inboxOf(ads)).notes.length, 0);
      assert.equal((yield* inboxOf(events)).notes.length, 1);
    }),
  );

  it.effect("keeps the other owners when the first one is removed", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const ads = yield* create("bot:ads-3", { botId: "ads" });
      const events = yield* create("bot:events-3", { botId: "events" });
      const shared = yield* create("thread:handed-on");
      yield* editOwner(shared, "add", ads);
      yield* editOwner(shared, "add", events);
      yield* editOwner(shared, "remove", ads);
      const { thread } = yield* orchestrator.getThreadRecords(shared, []);
      assert.equal(thread.ownerBotThreadId, events);
      assert.deepStrictEqual(thread.coOwnerBotThreadIds, []);
    }),
  );

  it.effect("replaces an unread activity note when the collab thread settles (H9)", () =>
    Effect.gen(function* () {
      const ads = yield* create("bot:ads-4", { botId: "ads" });
      const events = yield* create("bot:events-4", { botId: "events" });
      const shared = yield* create("thread:settling-collab");
      yield* editOwner(shared, "add", ads);
      yield* editOwner(shared, "add", events);
      yield* react([yield* runEnds(shared)]);
      assert.equal((yield* inboxOf(ads)).notes.length, 1);
      assert.include((yield* inboxOf(ads)).notes[0]!.text, "new activity");

      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { thread: sharedThread } = yield* orchestrator.getThreadRecords(shared, []);
      yield* react([
        {
          type: "thread.settled",
          threadId: shared,
          occurredAt: yield* DateTime.now,
          payload: sharedThread,
        } as OrchestrationV2DomainEvent,
      ]);
      const { notes } = yield* inboxOf(ads);
      assert.equal(notes.length, 1);
      assert.include(notes[0]!.text, "was settled");
    }),
  );
});
