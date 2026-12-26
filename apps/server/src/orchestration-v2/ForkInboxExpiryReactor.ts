import { CommandId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { ForkBotReport, forkBotItemDueMs } from "@t3tools/contracts/forkBots";
import { forkInboxItemRequestId } from "@t3tools/contracts/forkInbox";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";

/** A machine that slept keeps its timers paused, so look again at least this often. */
const LOOK_AGAIN_MS = 15 * 60_000;

const decodeReport = Schema.decodeUnknownOption(Schema.fromJsonString(ForkBotReport));

interface Dated {
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
  readonly due: string;
}

/** Requests with a hard date: one whose bot said what happens once it passes. */
const readDatedInboxRequests = Effect.fn("ForkInboxExpiryReactor.read")(function* (
  sql: SqlClient.SqlClient,
) {
  const [asked, reports] = yield* Effect.all([
    sql<{ readonly threadId: string; readonly requestId: string; readonly due: string }>`
      SELECT r.thread_id AS "threadId", r.runtime_request_id AS "requestId",
        json_extract(i.payload_json, '$.questions[0].forkReportDue') AS due
      FROM orchestration_v2_projection_runtime_requests r
      JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
      JOIN orchestration_v2_projection_turn_items i
        ON i.thread_id = r.thread_id AND i.node_id = r.node_id AND i.type = 'user_input_request'
      WHERE r.status = 'pending' AND r.kind = 'user_input'
        AND r.runtime_request_id GLOB 'fork:inbox:*'
        AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND json_type(i.payload_json, '$.questions[0].forkFacts.afterDue') = 'text'
        AND json_type(i.payload_json, '$.questions[0].forkReportDue') = 'text'`,
    sql<{ readonly threadId: string; readonly report: string }>`
      SELECT thread_id AS "threadId", json_extract(payload_json, '$.botReport') AS report
      FROM orchestration_v2_projection_threads
      WHERE archived_at IS NULL AND deleted_at IS NULL
        AND json_extract(payload_json, '$.botId') IS NOT NULL
        AND json_extract(payload_json, '$.settledOverride') IS NOT 'settled'
        AND json_extract(payload_json, '$.botReport.items') LIKE '%"afterDue"%'`,
  ]).pipe(NodeSqliteClient.readOnly);
  return [
    ...asked.map((row): Dated => ({
      threadId: ThreadId.make(row.threadId),
      requestId: RuntimeRequestId.make(row.requestId),
      due: row.due,
    })),
    ...reports.flatMap(({ threadId, report }) =>
      (Option.getOrUndefined(decodeReport(report))?.items ?? []).flatMap((item): Dated[] =>
        item.due && item.afterDue
          ? [
              {
                threadId: ThreadId.make(threadId),
                requestId: forkInboxItemRequestId(threadId, item),
                due: item.due,
              },
            ]
          : [],
      ),
    ),
  ];
});

/** Whether an event can bring a new hard date, or move one. */
function mayChangeDates(event: OrchestrationV2DomainEvent) {
  if (event.type === "thread.bot-set")
    return event.payload.botReport?.items?.some((item) => item.afterDue && item.due) ?? false;
  return (
    event.type === "turn-item.updated" &&
    event.payload.type === "user_input_request" &&
    event.payload.status === "waiting" &&
    event.payload.questions[0]?.forkFacts?.afterDue !== undefined
  );
}

/** Fork: closes an Inbox request once its hard date passes, on startup and as each date comes. */
export class ForkInboxExpiryReactor extends Context.Service<
  ForkInboxExpiryReactor,
  { readonly start: () => Effect.Effect<void, never, Scope.Scope> }
>()("t3/orchestration-v2/ForkInboxExpiryReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const sql = yield* SqlClient.SqlClient;
  const changed = yield* Queue.sliding<void>(1);

  /** Closes what has passed, and says how long until the next date. */
  const expireDue = Effect.fn("ForkInboxExpiryReactor.expireDue")(function* () {
    const dated = yield* readDatedInboxRequests(sql);
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    let next = LOOK_AGAIN_MS;
    for (const { threadId, requestId, due } of dated) {
      const wait = forkBotItemDueMs(due) - nowMs;
      if (wait > 0) {
        next = Math.min(next, wait + 1);
        continue;
      }
      yield* orchestrator
        .dispatch({
          type: "fork.inbox.act",
          commandId: CommandId.make(`server:fork-inbox-expire:${requestId}:${due}:${nowMs}`),
          threadId,
          change: { type: "expire", requestId },
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("inbox: could not close an expired request", { requestId, cause }),
          ),
        );
    }
    return next;
  });

  const start: ForkInboxExpiryReactor["Service"]["start"] = Effect.fn(
    "ForkInboxExpiryReactor.start",
  )(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        mayChangeDates(event) ? Queue.offer(changed, undefined) : Effect.void,
      ).pipe(
        Effect.catchCause((cause) => Effect.logWarning("inbox: expiry stream failed", { cause })),
      ),
    );
    yield* forkParked(
      expireDue().pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("inbox: expiry read failed", { cause }).pipe(Effect.as(LOOK_AGAIN_MS)),
        ),
        Effect.flatMap((wait) =>
          Effect.raceFirst(Effect.sleep(Duration.millis(wait)), Queue.take(changed)),
        ),
        Effect.forever,
      ),
    );
  });

  return ForkInboxExpiryReactor.of({ start });
});

export const layer = Layer.effect(ForkInboxExpiryReactor, make);
