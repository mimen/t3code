import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import * as Sqlite from "../persistence/Sqlite.ts";

it.effect(
  "uses indexed searches (no full table scans) for ForkBotLimits and ForkBotQuestions queries",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const explain = (query: Statement.Fragment) =>
        Effect.map(sql<{ readonly detail: string }>`EXPLAIN QUERY PLAN ${query}`, (rows) =>
          rows.map((row) => row.detail).join("\n"),
        );

      const acceptedPlan = yield* explain(sql`
        SELECT model,
          min(CASE WHEN started_at > '2026-12-20T00:00:00.000Z' THEN started_at END) AS "acceptedAfter",
          max(CASE WHEN started_at <= '2026-12-20T00:00:00.000Z' THEN started_at END) AS "acceptedBefore"
        FROM (
          SELECT json_extract(payload_json, '$.modelSelection.model') AS model,
            json_extract(payload_json, '$.startedAt') AS started_at
          FROM orchestration_v2_projection_runs
          WHERE provider_instance_id IN ('claudeAgent')
            AND status = 'completed'
            AND completed_at > '2026-12-16T00:00:00.000Z'
            AND json_extract(payload_json, '$.startedAt') > '2026-12-16T00:00:00.000Z'
          UNION ALL
          SELECT json_extract(payload_json, '$.modelSelection.model') AS model,
            json_extract(payload_json, '$.startedAt') AS started_at
          FROM orchestration_v2_projection_runs
          WHERE status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
            AND status IN ('running', 'waiting')
            AND provider_instance_id IN ('claudeAgent')
            AND json_extract(payload_json, '$.startedAt') > '2026-12-16T00:00:00.000Z'
            AND json_extract(payload_json, '$.startedAt') <= '2026-12-24T00:00:00.000Z'
        )
        GROUP BY model
      `);
      assert.isFalse(acceptedPlan.includes("SCAN orchestration_v2_projection_runs"), acceptedPlan);
      assert.isTrue(
        acceptedPlan.includes("fork_runs_known_provider_status_completed_idx"),
        acceptedPlan,
      );

      const refusedPlan = yield* explain(sql`
        SELECT max(run.completed_at) AS at
        FROM orchestration_v2_projection_threads thread
        CROSS JOIN orchestration_v2_projection_runs run
          ON run.thread_id = thread.thread_id AND run.provider_instance_id IN ('claudeAgent')
        WHERE thread.archived_at IS NULL
          AND thread.deleted_at IS NULL
          AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
          AND run.status = 'failed'
          AND run.completed_at > '2026-12-24T00:00:00.000Z'
          AND json_extract(run.payload_json, '$.startedAt') IS NULL
      `);
      assert.isFalse(refusedPlan.includes("SCAN run"), refusedPlan);
      assert.isTrue(refusedPlan.includes("SEARCH run USING INDEX"), refusedPlan);

      const recentStartsPlan = yield* explain(sql`
        SELECT count(*) AS starts
        FROM orchestration_v2_projection_runs run
        JOIN orchestration_v2_projection_threads thread ON thread.thread_id = run.thread_id
        WHERE run.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
          AND run.status IN ('preparing', 'starting', 'running')
          AND run.provider_instance_id IN ('claudeAgent')
          AND run.thread_id <> 'thread:1'
          AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
      `);
      assert.isFalse(recentStartsPlan.includes("SCAN run"), recentStartsPlan);
      assert.isTrue(recentStartsPlan.includes("SEARCH run USING INDEX"), recentStartsPlan);

      const readSecretsPlan = yield* explain(sql`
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
        )
        SELECT thread_id AS "threadId", turn_item_id AS "turnItemId" FROM pending
        WHERE thread_id IN (SELECT DISTINCT thread_id FROM pending ORDER BY thread_id LIMIT 50)
        ORDER BY thread_id, ordinal, turn_item_id
      `);
      assert.isFalse(readSecretsPlan.includes("SCAN i"), readSecretsPlan);
      assert.isTrue(
        readSecretsPlan.includes("orchestration_v2_projection_runs_recovery_idx"),
        readSecretsPlan,
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
