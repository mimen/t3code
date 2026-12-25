import { CommandId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import { forkBotRetrySource, forkBotTakeoverSource } from "./ForkBotLimits.ts";
import * as Orchestrator from "./Orchestrator.ts";

/**
 * Fork: brings an Inbox item back when the run that had the user's message is over, however it
 * ended. At startup it checks every item still with a bot, since the end may have been missed.
 */
export class ForkInboxTalkReactor extends Context.Service<
  ForkInboxTalkReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkInboxTalkReactor") {}

/** Whether this change of a run can move an item: it ended, or it took over work that had. */
const movesTalk = (run: OrchestrationV2Run) => {
  switch (run.status) {
    case "completed":
    case "interrupted":
    case "failed":
    case "cancelled":
    case "rolled_back":
      return true;
    case "queued":
      return run.queueHeld === true;
    case "running":
      return (
        run.restartContinuationOfRunId !== undefined ||
        run.manualContinuationOfRunId !== undefined ||
        run.usageLimitContinuationOfRunId !== undefined ||
        forkBotTakeoverSource(run.userMessageId) !== null ||
        forkBotRetrySource(run.userMessageId) !== null
      );
    default:
      return false;
  }
};

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const sql = yield* SqlClient.SqlClient;

  const check = Effect.fn("ForkInboxTalkReactor.check")(
    function* (input: { readonly threadId: ThreadId | null; readonly cause: string }) {
      const rows = yield* sql<{
        readonly threadId: string;
        readonly key: string;
        readonly messageId: string;
      }>`
        SELECT i.thread_id AS "threadId",
          coalesce(json_extract(i.payload_json, '$.requestId'), i.turn_item_id) AS key,
          json_extract(i.payload_json, '$.forkTalk.awaiting') AS "messageId"
        FROM orchestration_v2_projection_threads t
        -- In this order. Left to choose, SQLite reads every item of every thread.
        CROSS JOIN orchestration_v2_projection_turn_items i
          ON i.thread_id = t.thread_id AND i.type IN ('user_input_request', 'comma_draft')
        WHERE ${input.threadId === null ? sql`1 = 1` : sql`t.thread_id = ${input.threadId}`}
          AND t.deleted_at IS NULL AND json_extract(t.payload_json, '$.botId') IS NOT NULL
          AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departed'
          AND json_extract(i.payload_json, '$.forkTalk.awaiting') IS NOT NULL
          -- A replaced draft keeps a copy. The card that replaced it has the exchange.
          AND coalesce(json_extract(i.payload_json, '$.draftStatus'), '') <> 'superseded'`.pipe(
        NodeSqliteClient.readOnly,
      );
      for (const { threadId, key, messageId } of rows)
        yield* orchestrator
          .dispatch({
            type: "fork.inbox.act",
            commandId: CommandId.make(`server:fork-inbox-return:${messageId}:${input.cause}`),
            threadId: ThreadId.make(threadId),
            change: { type: "return", requestId: RuntimeRequestId.make(key) },
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("inbox: could not bring an item back", { threadId, key, cause }),
            ),
          );
    },
    (effect, input) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("inbox: could not check items with a bot", {
              threadId: input.threadId,
              cause: Cause.pretty(cause),
            }),
        ),
      ),
  );

  const worker = yield* makeDrainableWorker(check);

  const start = Effect.fn("ForkInboxTalkReactor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && movesTalk(event.payload)
          ? worker.enqueue({ threadId: event.threadId, cause: event.id })
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("inbox: item return stream failed", { cause }),
        ),
      ),
    );
    const startedAt = DateTime.toEpochMillis(yield* DateTime.now);
    yield* forkParked(worker.enqueue({ threadId: null, cause: `start:${startedAt}` }));
  });

  return ForkInboxTalkReactor.of({ start, drain: worker.drain });
});

export const layer = Layer.effect(ForkInboxTalkReactor, make);
