import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  makeMessage,
  makeRun,
  makeThread,
  messageUpdatedEvent,
  runEvent,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const layerTest = ProjectionStore.layer.pipe(
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

it.effect("a thread row knows when another thread's agent sent its latest run", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const threadId = ThreadId.make("thread:agent-sent");
    yield* store.apply(threadCreatedEvent("event:thread", makeThread(threadId, now)));
    let ordinal = 0;
    for (const [id, sender, expected] of [
      ["agent", { senderThreadId: ThreadId.make("thread:other-bot") }, true],
      [
        "linked",
        {
          linkedSender: {
            environmentId: EnvironmentId.make("environment:linked"),
            threadId: ThreadId.make("thread:linked-bot"),
            title: "Linked bot",
          },
        },
        true,
      ],
      ["user", {}, false],
    ] as const) {
      const messageId = MessageId.make(`message:${id}`);
      const message = makeMessage(threadId, messageId, now, {
        createdBy: id === "user" ? "user" : "agent",
        creationSource: id === "user" ? "web" : "mcp",
        ...sender,
      });
      yield* store.apply(messageUpdatedEvent(`event:${id}:message`, message));
      ordinal += 1;
      const run = makeRun(threadId, RunId.make(`run:${id}`), now, {
        ordinal,
        userMessageId: messageId,
        status: "failed",
        completedAt: now,
      });
      yield* store.apply(runEvent(`event:${id}:run`, "run.created", run));
      const shells = [
        yield* store.getThreadShell(threadId),
        ProjectionStore.threadShellFromProjection(yield* store.getThreadProjection(threadId)),
      ];
      assert.deepEqual(
        shells.map((shell) => shell?.latestRunAgentSent === true),
        [expected, expected],
        id,
      );
    }
  }).pipe(Effect.provide(layerTest)),
);
