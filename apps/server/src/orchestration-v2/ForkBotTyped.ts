import { isForkBotChatMessage } from "@t3tools/contracts/forkBots";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

const TYPED_WINDOW_DAYS = 14;

/**
 * The last two weeks of typed messages, most first. The index narrows by update time, but an
 * edit doesn't count as a new chat. Use the original send time for both the cutoff and recency.
 */
export const loadForkBotTyped = Effect.fn("ForkBotTyped.load")(function* (
  sql: SqlClient.SqlClient,
) {
  const since = DateTime.formatIso(
    DateTime.subtract(yield* DateTime.now, { days: TYPED_WINDOW_DAYS }),
  );
  const rows = yield* sql<{
    readonly threadId: string;
    readonly id: string;
    readonly createdAt: string;
    readonly text: string;
  }>`
    SELECT
      message.thread_id AS "threadId",
      message.message_id AS "id",
      message.created_at AS "createdAt",
      substr(json_extract(message.payload_json, '$.text'), 1, 400) AS "text"
    FROM orchestration_v2_projection_threads thread
    CROSS JOIN orchestration_v2_projection_messages message
      INDEXED BY orchestration_v2_projection_messages_latest_user_idx
      ON message.thread_id = thread.thread_id
    WHERE thread.deleted_at IS NULL
      AND thread.archived_at IS NULL
      AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
      AND json_extract(thread.payload_json, '$.handoff.state') IS NOT 'departed'
      AND message.role = 'user'
      AND message.updated_at >= ${since}
      AND message.created_at >= ${since}
      AND json_extract(message.payload_json, '$.createdBy') = 'user'
      AND json_extract(message.payload_json, '$.scheduledTaskId') IS NULL
      AND json_extract(message.payload_json, '$.senderThreadId') IS NULL
      AND json_extract(message.payload_json, '$.linkedSender') IS NULL
      AND json_extract(message.payload_json, '$.idleCompaction') IS NULL
      AND json_extract(message.payload_json, '$.notification') IS NULL
      AND json_extract(message.payload_json, '$.delegatedCompletion') IS NULL
  `.pipe(NodeSqliteClient.readOnly);
  const counts = new Map<string, { threadId: ThreadId; count: number; lastTypedAt: string }>();
  for (const { threadId, id, text, createdAt } of rows) {
    if (!isForkBotChatMessage({ id: MessageId.make(id), text, createdBy: "user" })) continue;
    const current = counts.get(threadId);
    if (current === undefined) {
      counts.set(threadId, { threadId: ThreadId.make(threadId), count: 1, lastTypedAt: createdAt });
    } else {
      current.count += 1;
      if (createdAt > current.lastTypedAt) current.lastTypedAt = createdAt;
    }
  }
  return [...counts.values()].toSorted((left, right) => right.count - left.count);
});
