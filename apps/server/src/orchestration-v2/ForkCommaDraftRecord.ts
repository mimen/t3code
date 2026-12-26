import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2InternalCommand,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { carriedInboxTalk } from "./ForkInboxTalk.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

export type ProviderTurnForRun = (
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns" | "attempts">,
  run: OrchestrationV2Run,
) => OrchestrationV2ProviderTurn | undefined;

/** Records or updates the card for a draft an agent placed in Comma. */
export const recordCommaDraft = Effect.fn("orchestrationV2.dispatch.commaDraftRecord")(function* (
  command: Extract<OrchestrationV2InternalCommand, { readonly type: "comma_draft.record" }>,
  store: ProjectionStoreV2Shape,
  providerTurnForRun: ProviderTurnForRun,
) {
  const projection = yield* store.getThreadRecords(
    command.threadId,
    ["runs", "nodes", "turnItems", "attempts", "providerTurns"],
    { turnItemTypes: ["comma_draft"], messageRoles: [] },
  );
  const run = projection.runs.find((candidate) => candidate.id === command.runId);
  const existing = projection.turnItems.find((item) => item.id === command.turnItemId);
  if (
    existing !== undefined &&
    (existing.type !== "comma_draft" || existing.runId !== command.runId)
  ) {
    return yield* Effect.fail(
      `Turn item ${command.turnItemId} is not a Comma draft of run ${command.runId}.`,
    );
  }
  if (run === undefined) return yield* Effect.fail(`Run ${command.runId} does not exist.`);
  const nodeId = existing?.nodeId ?? command.nodeId;
  const now = yield* DateTime.now;
  const {
    type: _type,
    commandId: _commandId,
    threadId: _threadId,
    runId: _runId,
    nodeId: _nodeId,
    turnItemId: _turnItemId,
    ...fields
  } = command;
  const nextOrdinal = projection.turnItems.reduce(
    (ordinal, item) => Math.max(ordinal, item.ordinal + 1),
    yield* store.getNextTurnItemOrdinal(command.threadId),
  );
  // The card's own state is `draftStatus`; the item is complete so no run sweep touches it.
  return {
    type: "turn-item.updated",
    threadId: command.threadId,
    runId: command.runId,
    ...(nodeId === null ? {} : { nodeId }),
    providerInstanceId: run.providerInstanceId,
    occurredAt: now,
    payload: {
      id: command.turnItemId,
      threadId: command.threadId,
      runId: command.runId,
      nodeId,
      providerThreadId: existing?.providerThreadId ?? run.providerThreadId,
      providerTurnId:
        existing === undefined
          ? (providerTurnForRun(projection, run)?.id ?? null)
          : existing.providerTurnId,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: existing?.ordinal ?? nextOrdinal,
      status: "completed",
      title: `Draft to ${command.recipientName}`,
      startedAt: existing?.startedAt ?? now,
      completedAt: command.draftStatus === "open" ? (existing?.startedAt ?? now) : now,
      updatedAt: now,
      type: "comma_draft",
      ...fields,
      ...(yield* carriedInboxTalk(fields, existing, projection.turnItems, now, {
        threadId: command.threadId,
        store,
      })),
    },
  } satisfies Omit<Extract<OrchestrationV2DomainEvent, { type: "turn-item.updated" }>, "id">;
});
