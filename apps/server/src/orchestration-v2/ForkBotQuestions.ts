import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type ForkBotDraft,
  type ForkBotQuestion,
  type ForkBotQuestionsResult,
  type ForkBotQuestionsInput,
  ForkBotQuestionsError,
} from "@t3tools/contracts/forkBotQuestions";
import {
  ForkCommaDraftDelivery,
  ForkCommaDraftMoved,
  ForkCommaDraftPlatform,
} from "@t3tools/contracts/forkCommaDrafts";
import { OrchestrationV2UserInputQuestion } from "@t3tools/contracts/orchestrationV2";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export const pendingReportItems = (sql: SqlClient.SqlClient, threadId: ThreadId) =>
  sql<{ readonly id: string }>`
    SELECT json_extract(i.payload_json, '$.questions[0].forkReportItemId') AS id
    FROM orchestration_v2_projection_runtime_requests r
    JOIN orchestration_v2_projection_turn_items i
      ON i.thread_id = r.thread_id AND i.node_id = r.node_id
      AND i.type = 'user_input_request'
      AND json_extract(i.payload_json, '$.requestId') = r.runtime_request_id
    WHERE r.thread_id = ${threadId} AND r.status = 'pending' AND r.kind = 'user_input'
      AND r.runtime_request_id GLOB 'fork:inbox:*'
      AND json_type(i.payload_json, '$.questions[0].forkReportItemId') = 'text'
  `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))));

const decodeQuestions = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(OrchestrationV2UserInputQuestion)),
);
const decodeStrings = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const decodePlatform = Schema.decodeUnknownOption(ForkCommaDraftPlatform);
const decodeDelivery = Schema.decodeUnknownOption(Schema.fromJsonString(ForkCommaDraftDelivery));
const decodeMoved = Schema.decodeUnknownOption(Schema.fromJsonString(ForkCommaDraftMoved));
const strings = (json: string | null) =>
  Option.getOrElse(decodeStrings(json ?? "[]"), (): string[] => []);

interface QuestionRow {
  readonly threadId: ForkBotQuestion["threadId"];
  readonly botId: string;
  readonly requestId: ForkBotQuestion["requestId"];
  readonly createdAt: string;
  readonly capability: string | null;
  readonly questions: string | null;
  readonly context: string | null;
}

interface DraftRow {
  readonly ordinal: number;
  readonly threadId: ForkBotDraft["threadId"];
  readonly botId: string;
  readonly turnItemId: ForkBotDraft["turnItemId"];
  readonly createdAt: string | null;
  readonly context: string | null;
  readonly draftId: string | null;
  readonly draftUpdatedAt: number | null;
  readonly conversationId: string | null;
  readonly platform: string | null;
  readonly recipientName: string | null;
  readonly recipientAddress: string | null;
  readonly subject: string | null;
  readonly text: string | null;
  readonly attachments: string | null;
  readonly url: string | null;
  readonly forkSnoozedUntil: string | null;
  readonly draftDelivery: string | null;
  readonly moved: string | null;
}

/**
 * Fork: open questions across threads and Comma drafts, for the one view that answers
 * them all. The questions stay out of thread shells; only this view reads them.
 */
export const makeForkBotQuestions = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // What the bot said before turn item `i`: its messages and `send_to_user` text since the user's
  // last turn or answer, as a JSON array. A bot splits long context across messages.
  const contextBeforeItem = sql`(
    SELECT json_group_array(text) FROM (
      SELECT CASE c.type
        WHEN 'assistant_message' THEN (
          SELECT json_extract(m.payload_json, '$.text')
          FROM orchestration_v2_projection_messages m
          WHERE m.message_id = json_extract(c.payload_json, '$.messageId')
        )
        ELSE json_extract(c.payload_json, '$.input.message')
      END AS text
      FROM orchestration_v2_projection_turn_items c
      WHERE c.thread_id = i.thread_id
        AND c.ordinal < i.ordinal
        AND c.ordinal > COALESCE((
          SELECT MAX(b.ordinal)
          FROM orchestration_v2_projection_turn_items b
          WHERE b.thread_id = i.thread_id
            AND b.ordinal < i.ordinal
            AND b.type IN ('user_message', 'user_input_request')
        ), -1)
        AND (
          c.type = 'assistant_message'
          OR (
            c.type = 'dynamic_tool'
            AND json_extract(c.payload_json, '$.toolName') LIKE '%send_to_user'
          )
        )
      ORDER BY c.ordinal
    ) WHERE text IS NOT NULL AND trim(text) <> ''
  )`;
  return Effect.fn("ForkBotQuestions.read")(function* (input: ForkBotQuestionsInput) {
    const { after } = input;
    // Older clients do not understand continuations and must still see their entire queue.
    const size = input.paged || after ? 32 : undefined;
    const limit = size === undefined ? -1 : size + 1;
    const nextPage = <A, B>(rows: readonly A[], key: (row: A) => B) =>
      size !== undefined && rows.length > size ? key(rows[size - 1]!) : undefined;
    const readQuestions = Effect.gen(function* () {
      const cursor = after?.questions;
      if (after && !cursor) return { values: [], next: undefined };
      const rows = yield* sql<QuestionRow>`
      SELECT
        r.thread_id AS "threadId",
        COALESCE(json_extract(t.payload_json, '$.botId'), 'thread:' || t.thread_id) AS "botId",
        r.runtime_request_id AS "requestId",
        r.created_at AS "createdAt",
        json_extract(r.payload_json, '$.responseCapability.type') AS capability,
        json_extract(i.payload_json, '$.questions') AS questions,
        CASE WHEN json_extract(i.payload_json, '$.questions[0].forkRevision') IS NOT NULL
          OR json_extract(t.payload_json, '$.botId') IS NULL THEN '[]'
          ELSE ${contextBeforeItem} END AS context
      FROM orchestration_v2_projection_runtime_requests r
      JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
      JOIN orchestration_v2_projection_turn_items i
        ON i.thread_id = r.thread_id AND i.node_id = r.node_id
        AND i.type = 'user_input_request'
        AND json_extract(i.payload_json, '$.requestId') = r.runtime_request_id
      WHERE r.status = 'pending'
        AND r.kind = 'user_input'
        AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departed'
        AND (json_extract(t.payload_json, '$.botId') IS NULL OR json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled')
        AND (json_extract(t.payload_json, '$.botId') IS NOT NULL OR json_extract(r.payload_json, '$.responseCapability.type') = 'message')
        ${cursor ? sql`AND (r.created_at,r.runtime_request_id) > (${cursor.createdAt},${cursor.requestId})` : sql``}
      ORDER BY r.created_at, r.runtime_request_id LIMIT ${limit}
    `;
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const next = nextPage(rows, ({ createdAt, requestId }) => ({ createdAt, requestId }));
      const values = rows.slice(0, size).flatMap((row): ForkBotQuestion[] => {
        const decoded = Option.getOrUndefined(decodeQuestions(row.questions ?? "[]"));
        if (decoded === undefined || decoded.length === 0) return [];
        const questions = decoded.map((question) => {
          if (!question.forkSnoozedUntil || Date.parse(question.forkSnoozedUntil) > nowMs) {
            return question;
          }
          const { forkSnoozedUntil: _expired, ...awake } = question;
          return awake;
        });
        return [
          {
            threadId: row.threadId,
            botId: row.botId,
            requestId: row.requestId,
            createdAt: row.createdAt,
            questions,
            responseCapability:
              row.capability === "live" || row.capability === "message"
                ? row.capability
                : "not_resumable",
            context: strings(row.context),
          },
        ];
      });
      return { values, next };
    });

    const readDrafts = Effect.gen(function* () {
      const cursor = after?.drafts;
      if (after && !cursor) return { values: [], next: undefined };
      // Restrict the lookup to the Comma card id range before reading draft bodies.
      const rows = yield* sql<DraftRow>`
      SELECT
        i.thread_id AS "threadId",
        COALESCE(json_extract(t.payload_json, '$.botId'), 'thread:' || t.thread_id) AS "botId",
        i.ordinal AS ordinal, i.turn_item_id AS "turnItemId",
        json_extract(i.payload_json, '$.startedAt') AS "createdAt",
        CASE WHEN json_type(i.payload_json, '$.forkContext') = 'text'
          THEN json_array(json_extract(i.payload_json, '$.forkContext'))
          ELSE '[]' END AS context,
        json_extract(i.payload_json, '$.draftId') AS "draftId",
        json_extract(i.payload_json, '$.draftUpdatedAt') AS "draftUpdatedAt",
        json_extract(i.payload_json, '$.conversationId') AS "conversationId",
        json_extract(i.payload_json, '$.platform') AS platform,
        json_extract(i.payload_json, '$.recipientName') AS "recipientName",
        json_extract(i.payload_json, '$.recipientAddress') AS "recipientAddress",
        json_extract(i.payload_json, '$.subject') AS subject,
        json_extract(i.payload_json, '$.text') AS text,
        json_extract(i.payload_json, '$.attachments') AS attachments,
        json_extract(i.payload_json, '$.url') AS url,
        json_extract(i.payload_json, '$.forkSnoozedUntil') AS "forkSnoozedUntil",
        json_extract(i.payload_json, '$.draftDelivery') AS "draftDelivery",
        json_extract(i.payload_json, '$.moved') AS moved
      FROM orchestration_v2_projection_turn_items i
      JOIN orchestration_v2_projection_threads t ON t.thread_id=i.thread_id
      WHERE i.turn_item_id GLOB 'comma-draft:*' AND i.type = 'comma_draft'
        AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departed'
        AND (json_extract(t.payload_json, '$.botId') IS NULL OR json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled')
        AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.run_id=i.run_id AND r.status='rolled_back')
        AND json_extract(i.payload_json, '$.draftStatus') = 'open'
        AND json_extract(i.payload_json, '$.forkSettledAs') IS NULL
        ${cursor ? sql`AND (i.ordinal,i.turn_item_id) > (${cursor.ordinal},${cursor.turnItemId})` : sql``}
      ORDER BY i.ordinal,i.turn_item_id LIMIT ${limit}
    `;
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const next = nextPage(rows, ({ ordinal, turnItemId }) => ({ ordinal, turnItemId }));
      const values = rows.slice(0, size).flatMap((row): ForkBotDraft[] => {
        const platform = Option.getOrUndefined(decodePlatform(row.platform));
        if (
          platform === undefined ||
          row.createdAt === null ||
          !row.conversationId ||
          row.text === null ||
          row.url === null
        ) {
          return [];
        }
        const draftDelivery = Option.getOrUndefined(decodeDelivery(row.draftDelivery));
        const moved = Option.getOrUndefined(decodeMoved(row.moved));
        return [
          {
            threadId: row.threadId,
            botId: row.botId,
            turnItemId: row.turnItemId,
            createdAt: row.createdAt,
            context: strings(row.context),
            ...(row.draftId && row.draftUpdatedAt !== null
              ? { version: { draftId: row.draftId, draftUpdatedAt: row.draftUpdatedAt } }
              : {}),
            conversationId: row.conversationId,
            platform,
            recipientName: row.recipientName ?? "",
            recipientAddress: row.recipientAddress ?? "",
            ...(row.subject === null ? {} : { subject: row.subject }),
            text: row.text,
            attachments: strings(row.attachments),
            url: row.url,
            ...(row.forkSnoozedUntil && Date.parse(row.forkSnoozedUntil) > nowMs
              ? { forkSnoozedUntil: row.forkSnoozedUntil }
              : {}),
            ...(draftDelivery === undefined ? {} : { draftDelivery }),
            ...(moved === undefined ? {} : { moved }),
          },
        ];
      });
      return { values, next };
    });

    // Page by thread so concurrent requests stay together at the cursor boundary.
    const readSecrets =
      after && !after.secrets
        ? Effect.succeed([])
        : sql<NonNullable<ForkBotQuestionsResult["secretItems"]>[number]>`
    WITH pending AS (
      SELECT i.thread_id, i.turn_item_id, i.ordinal
      FROM orchestration_v2_projection_runs r
      CROSS JOIN orchestration_v2_projection_turn_items i
        ON i.thread_id = r.thread_id AND i.run_id = r.run_id
        AND i.type = 'secret_request' AND i.status = 'waiting'
      JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
      WHERE r.status IN ('queued','preparing','starting','running','waiting')
        AND r.status IN ('preparing','starting','running','waiting')
        AND json_extract(i.payload_json,'$.secretStatus')='pending'
        AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departed'
        AND (json_extract(t.payload_json, '$.botId') IS NULL OR json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled')
        ${after?.secrets ? sql`AND r.thread_id > ${after.secrets}` : sql``}
    )
    SELECT thread_id AS "threadId", turn_item_id AS "turnItemId" FROM pending
    WHERE thread_id IN (SELECT DISTINCT thread_id FROM pending ORDER BY thread_id LIMIT ${limit})
    ORDER BY thread_id, ordinal, turn_item_id
  `;
    const [questions, drafts, items] = yield* Effect.all([
      readQuestions,
      readDrafts,
      readSecrets,
    ]).pipe(
      NodeSqliteClient.readOnly,
      Effect.tapError((cause) => Effect.logWarning("bots: questions read failed", { cause })),
      Effect.mapError(() => new ForkBotQuestionsError({ message: "Could not read the Inbox." })),
    );
    const threads = [...new Set(items.map((item) => item.threadId))];
    const secrets = nextPage(threads, (id) => id);
    const secretThreads = threads.slice(0, size);
    const overflowThread = threads[secretThreads.length];
    const next = {
      ...(questions.next && { questions: questions.next }),
      ...(drafts.next && { drafts: drafts.next }),
      ...(secrets && { secrets }),
    };
    return {
      questions: questions.values,
      drafts: drafts.values,
      secretThreads,
      secretItems: overflowThread
        ? items.filter((item) => item.threadId !== overflowThread)
        : items,
      ...(Object.keys(next).length ? { next } : {}),
    } satisfies ForkBotQuestionsResult;
  });
});
