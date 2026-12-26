import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { restartStopRequested } from "./RestartContinuation.ts";
import type {
  ProjectionRecordField,
  ProjectionRecordFilter,
  ProjectionRecords,
} from "./ProjectionStore.ts";

describe("restartStopRequested", () => {
  const parentThreadId = ThreadId.make("thread-parent");
  const childThreadId = ThreadId.make("thread-child");
  const parentRunId = RunId.make("run-parent-1");
  const childRunId = RunId.make("run-child-1");
  const taskId = NodeId.make("node-task-1");
  const t5 = DateTime.makeUnsafe("2026-12-23T02:01:28.000Z");
  const t10 = DateTime.makeUnsafe("2026-12-23T02:02:06.000Z");
  const t20 = DateTime.makeUnsafe("2026-12-23T02:42:32.000Z");

  const makeReader = (options: { readonly childUserMessageAt?: DateTime.Utc }) => {
    const getThreadRecords = <K extends ProjectionRecordField>(
      threadId: ThreadId,
      _fields: ReadonlyArray<K>,
      filter: ProjectionRecordFilter,
    ): Effect.Effect<ProjectionRecords<K>, never> => {
      const result: Record<string, unknown> = {
        subagents: [],
        turnItems: [],
      };
      if (threadId === parentThreadId) {
        if (filter.subagentIds?.includes(taskId)) {
          result.subagents = [
            {
              id: taskId,
              threadId: parentThreadId,
              runId: parentRunId,
              origin: "app_owned",
              status: "running",
              result: null,
              childThreadId,
            },
          ];
        }
        if (
          filter.turnItemTypes?.includes("run_interrupt_request") &&
          filter.turnItemRunIds?.includes(parentRunId)
        ) {
          result.turnItems = [
            {
              id: TurnItemId.make("item-parent-interrupt"),
              threadId: parentThreadId,
              runId: parentRunId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              type: "run_interrupt_request",
              status: "completed",
              title: null,
              startedAt: t10,
              completedAt: t10,
              updatedAt: t10,
            },
          ];
        }
      }
      if (
        threadId === childThreadId &&
        options.childUserMessageAt !== undefined &&
        filter.turnItemTypes?.includes("user_message")
      ) {
        result.turnItems = [
          {
            id: TurnItemId.make("item-child-steer"),
            threadId: childThreadId,
            runId: childRunId,
            nodeId: null,
            providerThreadId: ProviderThreadId.make("pt-child"),
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            type: "user_message",
            status: "completed",
            title: null,
            createdBy: "agent",
            creationSource: "mcp",
            messageId: MessageId.make("msg-child-steer"),
            inputIntent: "steer",
            text: "Keep going with updated instructions",
            attachments: [],
            startedAt: options.childUserMessageAt,
            completedAt: options.childUserMessageAt,
            updatedAt: options.childUserMessageAt,
          },
        ];
      }
      return Effect.succeed(result as unknown as ProjectionRecords<K>);
    };
    return getThreadRecords;
  };

  const childThread = {
    id: childThreadId,
    lineage: {
      relationshipToParent: "subagent" as const,
      parentThreadId,
      rootThreadId: parentThreadId,
      depth: 1,
      sideChat: false,
      delegatedByProviderInstanceId: ProviderInstanceId.make("codex"),
      delegatedByDriver: ProviderDriverKind.make("codex"),
    },
    forkedFrom: null,
  };

  it.effect("does not treat an earlier parent interrupt as stopping a child steered after it", () =>
    Effect.gen(function* () {
      const stopped = yield* restartStopRequested(
        makeReader({ childUserMessageAt: t20 }),
        childThread,
        { id: childRunId, delegatedTaskId: taskId, requestedAt: t5 },
      );
      assert.isFalse(stopped);
    }),
  );

  it.effect(
    "does not treat an earlier parent interrupt as stopping a child run requested after it",
    () =>
      Effect.gen(function* () {
        const stopped = yield* restartStopRequested(makeReader({}), childThread, {
          id: childRunId,
          delegatedTaskId: taskId,
          requestedAt: t20,
        });
        assert.isFalse(stopped);
      }),
  );

  it.effect("still treats a parent interrupt as stopping a child with no later work", () =>
    Effect.gen(function* () {
      const stopped = yield* restartStopRequested(makeReader({}), childThread, {
        id: childRunId,
        delegatedTaskId: taskId,
        requestedAt: t5,
      });
      assert.isTrue(stopped);
    }),
  );
});
