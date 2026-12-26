import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ForkUpdateRatings from "./forkUpdateRatings.ts";

it.layer(Layer.provideMerge(ForkUpdateRatings.layer, SqlitePersistence.layerMemory))(
  "ForkUpdateRatings",
  (it) => {
    it.effect("reads the latest ratings of every bot, newest first, and only so many", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rated = (botId: string, day: number, more: object = {}) => ({
          id: `${botId}-${day}`,
          text: `News ${day}`,
          at: "2026-12-01T00:00:00.000Z",
          botId,
          rating: "less",
          ratedAt: `2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`,
          ...more,
        });
        const insert = (id: string, ratedUpdates: ReadonlyArray<object>) =>
          sql`
            INSERT INTO orchestration_v2_projection_threads (
              thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
              created_at, updated_at, archived_at, deleted_at, payload_json
            ) VALUES (
              ${id}, 'project-1', ${id}, 'codex', 'full-access', 'default',
              '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL, NULL,
              ${JSON.stringify({ botId: id, botReport: { ratedUpdates } })}
            )
          `;
        const days = Array.from({ length: 24 }, (_, index) => index + 1);
        yield* insert(
          "comma",
          days.map((day) => rated("comma", day)),
        );
        yield* insert("health", [rated("health", 25, { rating: "more", reason: "Bookings" })]);

        const recent = yield* (yield* ForkUpdateRatings.ForkUpdateRatings).recent;
        assert.lengthOf(recent, 20);
        assert.deepStrictEqual(recent.slice(0, 2), [
          {
            text: "News 25",
            bot: "health",
            rating: "more",
            reason: "Bookings",
            ratedAt: "2026-12-25T00:00:00.000Z",
          },
          {
            text: "News 24",
            bot: "comma",
            rating: "less",
            ratedAt: "2026-12-24T00:00:00.000Z",
          },
        ]);
      }),
    );
  },
);
