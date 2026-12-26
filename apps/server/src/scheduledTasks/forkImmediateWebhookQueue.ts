import type { ScheduledTask } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { encodePendingTask } from "./webhookDedupe.ts";
import type { WebhookRequest } from "./webhookTemplate.ts";

const encodePendingRequestJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/**
 * Persists an accepted immediate webhook delivery in `scheduled_task_webhook_pending` with
 * `state = 'dispatching'` and `coalesce_key = ''` inside the admission transaction so server
 * restarts recover and dispatch it instead of dropping it behind claimed replay/relay dedupe keys.
 */
export const forkEnqueueImmediateWebhook = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  task: ScheduledTask,
  request: WebhookRequest,
  deliveryId: string,
  nowMs: number,
) {
  const taskJson = yield* encodePendingTask(task);
  const requestJson = yield* encodePendingRequestJson({
    method: request.method,
    path: request.path,
    query: request.query,
    headers: request.headers,
    bodyText: request.bodyText,
  });
  yield* sql`
    INSERT INTO scheduled_task_webhook_pending (
      delivery_id, task_id, coalesce_key, due_at, state, task_json, request_json, delivery_ids_json
    ) VALUES (
      ${deliveryId}, ${task.id}, '', ${nowMs}, 'dispatching',
      ${taskJson}, ${requestJson}, json_array(${deliveryId})
    )
  `;
});

/**
 * Runs a persisted immediate webhook delivery under the task permit only if `dispatchPending`
 * has not already dispatched it, and removes the pending row once bookkeeping completes.
 */
export const forkRunImmediateWebhookDelivery = Effect.fnUntraced(function* <E, R>(
  sql: SqlClient.SqlClient,
  deliveryId: string,
  run: Effect.Effect<boolean, E, R>,
) {
  const [entry] = yield* sql<{ readonly delivery_id: string }>`
    SELECT delivery_id FROM scheduled_task_webhook_pending
    WHERE delivery_id = ${deliveryId} AND state = 'dispatching'
  `;
  if (entry === undefined) return;
  const done = yield* run;
  if (done) {
    yield* sql`
      DELETE FROM scheduled_task_webhook_pending
      WHERE delivery_id = ${deliveryId} AND state IN ('completed', 'failed')
    `;
  }
});
