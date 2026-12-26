// fork: live-turn-guard
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  NodeId,
  ProjectId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { type OrchestrationV2TurnItem, ProviderInstanceId } from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import {
  makeNode,
  makeRun,
  makeThread,
  nodeUpdatedEvent,
  runEvent,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";

const layerTest = ProjectionStore.layer.pipe(
  Layer.provide(Layer.merge(SqlitePersistence.layerMemory, NodeCrypto.layer)),
);

describe("E2: limit recovery skips already-armed subagents of settled/archived parents", () => {
  it.effect(
    "excludes an already-armed subagent once its parent thread is settled or archived (E2)",
    () =>
      Effect.gen(function* () {
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const t0 = DateTime.makeUnsafe("2026-12-24T10:00:00.000Z");
        const resetAt = DateTime.makeUnsafe("2026-12-24T11:00:00.000Z");
        const afterReset = DateTime.makeUnsafe("2026-12-24T11:05:00.000Z");
        const projectId = ProjectId.make("project:e2");
        const parentId = ThreadId.make("thread:e2-parent");
        const childId = ThreadId.make("thread:e2-child");
        const runId = RunId.make("run:e2-child:1");
        const attemptId = RunAttemptId.make("attempt:e2-child:1");
        const nodeId = NodeId.make("node:e2-child:1");
        const instanceId = ProviderInstanceId.make("claudeAgent");
        const modelSelection = { instanceId, model: "claude-opus-5-6" };

        const parent = makeThread(parentId, t0, {
          projectId,
          providerInstanceId: instanceId,
          modelSelection,
          settledOverride: "settled",
          settledAt: t0,
        });
        const child = makeThread(childId, t0, {
          projectId,
          providerInstanceId: instanceId,
          modelSelection,
          lineage: {
            parentThreadId: parentId,
            relationshipToParent: "subagent",
            rootThreadId: parentId,
          },
          limitRecovery: {
            runId,
            resetAt: DateTime.formatIso(resetAt),
            autoResume: true,
            requestId: CommandId.make("req:e2"),
          },
        });
        const run = makeRun(childId, runId, t0, {
          ordinal: 1,
          status: "failed",
          providerInstanceId: instanceId,
          modelSelection,
          userMessageId: MessageId.make("msg:e2-child:1"),
          rootNodeId: nodeId,
          activeAttemptId: attemptId,
          completedAt: t0,
        });
        const node = makeNode(childId, nodeId, t0, {
          runId,
          status: "failed",
        });
        const errorItem: OrchestrationV2TurnItem = {
          id: TurnItemId.make("item:e2-child:err"),
          threadId: childId,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          startedAt: t0,
          completedAt: t0,
          updatedAt: t0,
          type: "error",
          runId,
          nodeId,
          ordinal: 1,
          status: "failed",
          title: "Rate limit",
          failure: {
            class: "usage_limit",
            code: "api_error_429",
            message: "Usage limit reached",
            retryable: false,
            resetAt: DateTime.formatIso(resetAt),
          },
        };

        for (const event of [
          threadCreatedEvent("evt:e2:1", parent, t0),
          threadCreatedEvent("evt:e2:2", child, t0),
          runEvent("evt:e2:3", "run.created", run, t0),
          nodeUpdatedEvent("evt:e2:4", node, t0),
          turnItemUpdatedEvent("evt:e2:5", errorItem, t0),
        ]) {
          yield* store.apply(event);
        }

        const candidates = yield* store.getLimitRecoveryCandidates({
          now: afterReset,
          autoResume: true,
          snooze: false,
        });
        assert.deepEqual(
          candidates.map((row) => row.id),
          [],
        );
      }).pipe(Effect.provide(layerTest)),
  );
});
