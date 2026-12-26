import { CommandId, ThreadId } from "@t3tools/contracts";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/** How long a question picker may hold queued work on a bot thread before it expires. */
export const STALE_PICKER_AFTER = Duration.hours(1);

/** The answer each expired question returns to the bot. */
export const STALE_PICKER_ANSWER =
  "Not answered. This question picker expired after an hour because other work was queued on this thread. The question is still open.";

/** The one live question picker holding queued work on a bot thread, when nothing else holds it. */
function heldPicker(
  records: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "runtimeRequests">,
): OrchestrationV2RuntimeRequest | undefined {
  if (!records.thread.botId) return undefined;
  if (!records.runs.some((run) => run.status === "queued" && run.queueHeld !== true)) {
    return undefined;
  }
  // A question the agent already moved on from does not hold the run.
  const blockers = records.runtimeRequests.filter(
    (request) =>
      request.status === "pending" &&
      !(request.kind === "user_input" && request.responseCapability.type === "message"),
  );
  const [only] = blockers;
  return blockers.length === 1 &&
    only?.kind === "user_input" &&
    only.responseCapability.type === "live"
    ? only
    : undefined;
}

/**
 * Fork: on a bot thread, a question picker nobody answered for an hour stops holding the runs
 * queued behind it. Each question is cancelled with an answer that tells the bot why, so the
 * turn goes on and the queue starts.
 */
export class ForkStalePickerReactor extends Context.Service<
  ForkStalePickerReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Waits until no thread is being watched; a picker still short of the hour keeps one. */
    readonly drain: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkStalePickerReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  // Keyed by thread: a newer event replaces the watch, which re-reads before it acts.
  const watches = yield* FiberMap.make<ThreadId, void, never>();

  const expireWhenDue = Effect.fn("ForkStalePickerReactor.expireWhenDue")(
    function* (threadId: ThreadId) {
      while (true) {
        const records = yield* projections.getThreadRecords(threadId, ["runs", "runtimeRequests"], {
          runStatuses: ["queued"],
          runtimeRequestStatuses: ["pending"],
        });
        const picker = heldPicker(records);
        if (picker === undefined) return;
        const dueMs =
          DateTime.toEpochMillis(picker.createdAt) + Duration.toMillis(STALE_PICKER_AFTER);
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        if (nowMs < dueMs) {
          yield* Effect.sleep(Duration.millis(dueMs - nowMs));
          continue;
        }
        const { item } = yield* projections.getRuntimeResponseContext(threadId, picker.id);
        const questions = item?.type === "user_input_request" ? item.questions : [];
        yield* orchestrator.dispatch({
          type: "runtime-request.respond",
          // Deterministic, so a repeated or replaced watch answers the picker once.
          commandId: CommandId.make(`server:fork-stale-picker:${threadId}:${picker.id}`),
          threadId,
          requestId: picker.id,
          decision: "cancel",
          // Adapters return answers, not a cancel reason, so the reason rides as each answer.
          answers: Object.fromEntries(
            questions.map((question) => [question.id, STALE_PICKER_ANSWER]),
          ),
        });
        return;
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("bots: could not expire a stale question picker", { threadId, cause }),
        ),
      ),
  );

  const watch = (threadId: ThreadId) => FiberMap.run(watches, threadId, expireWhenDue(threadId));

  const watchHeldThreads = Effect.gen(function* () {
    const rows = yield* sql<{ readonly threadId: string }>`
      SELECT DISTINCT request.thread_id AS "threadId"
      FROM orchestration_v2_projection_runtime_requests AS request
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = request.thread_id
      WHERE request.status = 'pending'
        AND request.kind = 'user_input'
        AND thread.deleted_at IS NULL
        AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runs AS run
          WHERE run.thread_id = request.thread_id AND run.status = 'queued'
        )
    `.pipe(NodeSqliteClient.readOnly);
    yield* Effect.forEach(rows, (row) => watch(ThreadId.make(row.threadId)), { discard: true });
  });

  const start = Effect.fn("ForkStalePickerReactor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        ((event.type === "run.created" || event.type === "run.updated") &&
          event.payload.status === "queued") ||
        (event.type === "runtime-request.updated" &&
          (event.payload.status !== "pending" || event.payload.kind === "user_input")) ||
        event.type === "thread.bot-set"
          ? watch(event.threadId)
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("bots: stale picker event stream failed", { cause }),
        ),
      ),
    );
    // Timers live in memory, so a restart finds the pickers already holding queued work.
    yield* forkParked(
      watchHeldThreads.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("bots: stale picker startup scan failed", { cause }),
        ),
      ),
    );
  });

  return ForkStalePickerReactor.of({ start, drain: FiberMap.awaitEmpty(watches) });
});

export const layer = Layer.effect(ForkStalePickerReactor, make);
