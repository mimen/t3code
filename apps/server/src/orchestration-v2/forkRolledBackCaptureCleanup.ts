// fork: live-turn-guard — delete checkpoint refs written by an in-flight capture after conversation-only rollback.
import type { ThreadId } from "@t3tools/contracts";
import type {
  OrchestrationV2Checkpoint,
  OrchestrationV2CheckpointScope,
  OrchestrationV2Run,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { CheckpointServiceV2Shape } from "./CheckpointService.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

export const forkCleanupRolledBackCapture = (
  projections: ProjectionStoreV2Shape,
  checkpoints: CheckpointServiceV2Shape,
) =>
  Effect.fnUntraced(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    scope: OrchestrationV2CheckpointScope,
    checkpoint: OrchestrationV2Checkpoint,
    thread:
      | Parameters<CheckpointServiceV2Shape["discardRepositorySnapshots"]>[0]["thread"]
      | undefined,
  ) {
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
    const hasNewerLiveRun = runs.some(
      (other) =>
        other.id !== run.id && other.status !== "rolled_back" && other.ordinal >= run.ordinal,
    );
    if (hasNewerLiveRun) return;
    if (checkpoint.status !== "missing") {
      yield* checkpoints.deleteStaleRefs({ scope, checkpoints: [checkpoint] }).pipe(Effect.ignore);
    }
    if (thread !== undefined) {
      yield* checkpoints
        .discardRepositorySnapshots({ rootScope: scope, thread, ordinals: [run.ordinal] })
        .pipe(Effect.ignore);
    }
  });
