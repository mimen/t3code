// fork: live-turn-guard
import type { OrchestrationV2AppThread } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/** Returns true when a subagent thread's parent is settled, archived, or deleted. */
export const forkParentAbandonedSubagent = Effect.fn("Orchestrator.forkParentAbandonedSubagent")(
  function* (
    thread: Pick<OrchestrationV2AppThread, "lineage">,
    store: Pick<ProjectionStoreV2Shape, "getThreadRecords">,
  ) {
    if (
      thread.lineage.relationshipToParent !== "subagent" ||
      thread.lineage.parentThreadId === null
    ) {
      return false;
    }
    const parent = yield* store.getThreadRecords(thread.lineage.parentThreadId, []).pipe(
      Effect.map((records) => records.thread),
      Effect.orElseSucceed(() => undefined),
    );
    if (parent === undefined) return false;
    return (
      parent.settledOverride === "settled" ||
      parent.archivedAt !== null ||
      parent.deletedAt !== null
    );
  },
);

/**
 * Which limited threads aliased `t` T3's recovery may continue. ForkBotRetryReactor owns a bot's
 * work, and a subagent of a settled, archived or deleted parent is abandoned however its recovery
 * was armed.
 */
export const forkLimitRecoveryThread = (sql: SqlClient.SqlClient) => sql`
  AND json_extract(t.payload_json, '$.botId') IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_threads parent
    WHERE json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
      AND parent.thread_id = json_extract(t.payload_json, '$.lineage.parentThreadId')
      AND (
        json_extract(parent.payload_json, '$.settledOverride') = 'settled'
        OR json_extract(parent.payload_json, '$.archivedAt') IS NOT NULL
        OR parent.deleted_at IS NOT NULL
      )
  )`;
