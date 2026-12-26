import { CommandId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

// Re-check every 15 minutes so host sleep cannot delay a waking snooze for hours.
const MAX_SLEEP_MS = 15 * 60 * 1_000;

interface SnoozedRow {
  readonly threadId: string;
  readonly requestId: string;
}

/**
 * Fork: clears expired `forkSnoozedUntil` timestamps on pending `fork:inbox:*` cards when they wake
 * (both on server startup and as future snoozes reach their wake timestamp).
 */
export class ForkInboxWakeReactor extends Context.Service<
  ForkInboxWakeReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkInboxWakeReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const watches = yield* FiberMap.make<RuntimeRequestId, void, never>();

  const wakeWhenDue = Effect.fn("ForkInboxWakeReactor.wakeWhenDue")(
    function* (threadId: ThreadId, requestId: RuntimeRequestId) {
      while (true) {
        const { item, request } = yield* projections.getRuntimeResponseContext(threadId, requestId);
        if (
          request?.status !== "pending" ||
          item?.type !== "user_input_request" ||
          item.questions.length !== 1
        ) {
          return;
        }
        const q = item.questions[0];
        const until = q?.forkSnoozedUntil;
        if (!until || !q.forkRevision) return;
        const wakeAtMs = Date.parse(until);
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const remainingMs = Number.isNaN(wakeAtMs) ? 0 : wakeAtMs - nowMs;
        if (remainingMs > 0) {
          yield* Effect.sleep(Duration.millis(Math.min(remainingMs, MAX_SLEEP_MS)));
          continue;
        }
        yield* orchestrator
          .dispatch({
            type: "thread.user-input.snooze",
            commandId: CommandId.make(
              `server:fork-inbox-wake:${requestId}:${q.forkRevision}:${until}`,
            ),
            threadId,
            requestId,
            revision: q.forkRevision,
            snoozedUntil: null,
          })
          .pipe(Effect.ignore);
        return;
      }
    },
    (effect, threadId, requestId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("fork inbox snooze wake failed", { threadId, requestId, cause }),
        ),
      ),
  );

  const watch = (threadId: ThreadId, requestId: RuntimeRequestId) =>
    FiberMap.run(watches, requestId, wakeWhenDue(threadId, requestId));

  const watchSnoozedCards = Effect.gen(function* () {
    const rows = yield* sql<SnoozedRow>`
      SELECT
        r.thread_id AS "threadId",
        r.runtime_request_id AS "requestId"
      FROM orchestration_v2_projection_runtime_requests r
      JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
      JOIN orchestration_v2_projection_turn_items i
        ON i.thread_id = r.thread_id AND i.node_id = r.node_id
        AND i.type = 'user_input_request'
        AND json_extract(i.payload_json, '$.requestId') = r.runtime_request_id
      WHERE r.status = 'pending'
        AND t.archived_at IS NULL
        AND t.deleted_at IS NULL
        AND r.kind = 'user_input'
        AND r.runtime_request_id GLOB 'fork:inbox:*'
        AND json_type(i.payload_json, '$.questions[0].forkSnoozedUntil') = 'text'
    `.pipe(NodeSqliteClient.readOnly);
    yield* Effect.forEach(
      rows,
      (row) => watch(ThreadId.make(row.threadId), RuntimeRequestId.make(row.requestId)),
      { discard: true },
    );
  });

  const start = Effect.fn("ForkInboxWakeReactor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (event.type !== "turn-item.updated" || event.payload.type !== "user_input_request") {
          return Effect.void;
        }
        const requestId = event.payload.requestId;
        if (!requestId.startsWith("fork:inbox:")) return Effect.void;
        const until = event.payload.questions[0]?.forkSnoozedUntil;
        if (event.payload.status === "waiting" && until) {
          return watch(event.threadId, requestId);
        }
        return FiberMap.remove(watches, requestId);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("fork inbox wake event stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      watchSnoozedCards.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("fork inbox wake startup scan failed", { cause }),
        ),
      ),
    );
  });

  return ForkInboxWakeReactor.of({ start, drain: FiberMap.awaitEmpty(watches) });
});

export const layer = Layer.effect(ForkInboxWakeReactor, make);
