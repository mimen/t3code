// fork: comma-drafts. The cards that can still change, across every thread.
import { OrchestrationV2TurnItemJson } from "@t3tools/contracts";
import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import type { CommaDraftItem } from "./commaDraftStatus.ts";

export interface ReplyWatch {
  readonly threadId: ThreadId;
  readonly botId: string;
  readonly conversationId: string;
  readonly since: number;
}

export class CommaDraftCards extends Context.Service<
  CommaDraftCards,
  {
    readonly replyWatches: () => Effect.Effect<ReadonlyArray<ReplyWatch>, SqlError.SqlError>;
    /** Open cards for one Comma conversation, oldest first. */
    readonly open: (
      conversationId: string,
    ) => Effect.Effect<ReadonlyArray<CommaDraftItem>, SqlError.SqlError>;
    /** Open cards, and sent ones Comma may still say more about, if the send is newer than `since`. */
    readonly unsettled: (input: {
      readonly since: number;
      readonly threadId?: ThreadId | undefined;
    }) => Effect.Effect<ReadonlyArray<CommaDraftItem>, SqlError.SqlError>;
  }
>()("t3/forkCommaDrafts/CommaDraftCards") {}

const decodeItem = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestrationV2TurnItemJson));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Its callers are traced.
  const read = Effect.fnUntraced(function* (filter: Statement.Fragment) {
    // The id range keeps this off every other turn item.
    const rows = yield* sql<{ readonly payload: string }>`
      SELECT i.payload_json AS payload
      FROM orchestration_v2_projection_turn_items i
      JOIN orchestration_v2_projection_threads t ON t.thread_id = i.thread_id
      WHERE i.turn_item_id GLOB 'comma-draft:*' AND i.type = 'comma_draft'
        AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runs r
          WHERE r.run_id = i.run_id AND r.status = 'rolled_back'
        )
        AND ${filter}
      ORDER BY i.turn_item_id
    `;
    return rows.flatMap(({ payload }) => {
      const item = Option.getOrUndefined(decodeItem(payload));
      return item?.type === "comma_draft" ? [item] : [];
    });
  });
  return CommaDraftCards.of({
    replyWatches: Effect.fn("CommaDraftCards.replyWatches")(function* () {
      const now = DateTime.formatIso(yield* DateTime.now);
      // A report item can become a request. Only its current representation may wake the bot.
      return yield* sql<ReplyWatch>`
        WITH pending AS (
          SELECT r.thread_id, json_extract(i.payload_json, '$.questions[0]') AS q
          FROM orchestration_v2_projection_runtime_requests r
          JOIN orchestration_v2_projection_turn_items i
            ON i.thread_id = r.thread_id AND i.node_id = r.node_id AND i.type = 'user_input_request'
            AND json_extract(i.payload_json, '$.requestId') = r.runtime_request_id
          WHERE r.status = 'pending' AND r.kind = 'user_input' AND r.runtime_request_id GLOB 'fork:inbox:*'
        ), linked AS (
          SELECT thread_id, json_extract(q, '$.forkFacts') AS facts FROM pending
          WHERE json_extract(q, '$.forkThreadId') IS NULL
            AND coalesce(julianday(json_extract(q, '$.forkSnoozedUntil')), 0) <= julianday(${now})
          UNION ALL
          SELECT t.thread_id, entry.value FROM orchestration_v2_projection_threads t,
            json_each(t.payload_json, '$.botReport.items') entry
          WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
            AND json_extract(t.payload_json, '$.botId') IS NOT NULL
            AND json_extract(entry.value, '$.replyConversationId') IS NOT NULL
            AND coalesce(julianday(json_extract(entry.value, '$.snoozedUntil')), 0) <= julianday(${now})
            AND NOT EXISTS (SELECT 1 FROM pending p WHERE p.thread_id = t.thread_id
              AND json_extract(p.q, '$.forkReportItemId') = json_extract(entry.value, '$.id'))
          UNION ALL
          SELECT i.thread_id, json_extract(i.payload_json, '$.forkQuestion.forkFacts')
          FROM orchestration_v2_projection_turn_items i
          WHERE i.turn_item_id GLOB 'comma-draft:*' AND i.type = 'comma_draft'
            AND json_extract(i.payload_json, '$.draftStatus') = 'open'
            AND json_extract(i.payload_json, '$.forkSettledAs') IS NULL
            AND json_extract(i.payload_json, '$.forkThreadId') IS NULL
            AND coalesce(julianday(json_extract(i.payload_json, '$.forkSnoozedUntil')), 0) <= julianday(${now})
            AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
              WHERE r.run_id = i.run_id AND r.status = 'rolled_back')
        )
        SELECT t.thread_id AS "threadId", json_extract(t.payload_json, '$.botId') AS "botId",
          json_extract(facts, '$.replyConversationId') AS "conversationId",
          min(json_extract(facts, '$.replySince')) AS since
        FROM linked CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id = linked.thread_id
        WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
          AND json_extract(t.payload_json, '$.botId') IS NOT NULL
          AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
          AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'
          AND coalesce(julianday(json_extract(t.payload_json, '$.snoozedUntil')), 0) <= julianday(${now})
          AND json_type(facts, '$.replyConversationId') = 'text'
          AND json_type(facts, '$.replySince') = 'integer'
        GROUP BY t.thread_id, json_extract(facts, '$.replyConversationId')
      `;
    }),
    open: Effect.fn("CommaDraftCards.open")((conversationId) =>
      read(sql`json_extract(i.payload_json, '$.draftStatus') = 'open'
        AND json_extract(i.payload_json, '$.forkSettledAs') IS NULL
        AND json_extract(i.payload_json, '$.conversationId') = ${conversationId}`),
    ),
    unsettled: Effect.fn("CommaDraftCards.unsettled")(({ since, threadId }) =>
      read(sql`(
          (
            json_extract(i.payload_json, '$.draftStatus') = 'open'
            AND json_extract(i.payload_json, '$.forkSettledAs') IS NULL
          )
          OR (
            json_extract(i.payload_json, '$.draftStatus') = 'sent' AND (
              json_extract(i.payload_json, '$.draftDelivery.state') = 'sending'
              OR (
                json_extract(i.payload_json, '$.draftDelivery.at') > ${since} AND (
                  json_extract(i.payload_json, '$.draftDelivery.state') = 'unknown'
                  OR (
                    json_extract(i.payload_json, '$.draftDelivery.state') = 'sent'
                    AND json_extract(i.payload_json, '$.platform') = 'imessage'
                  )
                )
              )
            )
          )
        ) ${threadId === undefined ? sql`` : sql`AND i.thread_id = ${threadId}`}`),
    ),
  });
});

export const layer = Layer.effect(CommaDraftCards, make);
