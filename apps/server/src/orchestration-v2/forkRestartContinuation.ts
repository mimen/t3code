// fork: live-turn-guard
import type { RunId, ThreadId } from "@t3tools/contracts";
import type { OrchestrationV2Run, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type {
  ProjectionRecordField,
  ProjectionRecordFilter,
  ProjectionRecords,
} from "./ProjectionStore.ts";

/** Returns true only if the parent interrupt happened at or after the child's latest work. */
export const forkParentInterruptStoppedChild = Effect.fn(
  "RestartContinuation.forkParentInterruptStoppedChild",
)(function* <E>(
  getThreadRecords: <const K extends ReadonlyArray<ProjectionRecordField>>(
    threadId: ThreadId,
    keys: K,
    filter: ProjectionRecordFilter,
  ) => Effect.Effect<ProjectionRecords<K[number]>, E>,
  childThreadId: ThreadId,
  parentThreadId: ThreadId,
  parentRunId: RunId,
  source: Pick<OrchestrationV2Run, "id" | "requestedAt">,
) {
  const parentInterrupts: ReadonlyArray<OrchestrationV2TurnItem> = (yield* getThreadRecords(
    parentThreadId,
    ["turnItems"],
    {
      turnItemTypes: ["run_interrupt_request"],
      turnItemStatuses: ["completed"],
      turnItemRunIds: [parentRunId],
    },
  )).turnItems;
  if (parentInterrupts.length === 0) return false;
  const latestParentInterruptAt = parentInterrupts.reduce<DateTime.Utc | undefined>(
    (latest, item) => {
      const at = item.completedAt ?? item.startedAt ?? item.updatedAt;
      if (at === null) return latest;
      return latest === undefined || DateTime.isGreaterThan(at, latest) ? at : latest;
    },
    undefined,
  );
  if (latestParentInterruptAt === undefined) return true;
  if (DateTime.isGreaterThan(source.requestedAt, latestParentInterruptAt)) return false;
  const childMessages = (yield* getThreadRecords(childThreadId, ["turnItems"], {
    turnItemRunIds: [source.id],
    turnItemTypes: ["user_message"],
  })).turnItems;
  return !childMessages.some((item) => {
    const at = item.completedAt ?? item.updatedAt ?? item.startedAt;
    return at !== null && DateTime.isGreaterThan(at, latestParentInterruptAt);
  });
});
