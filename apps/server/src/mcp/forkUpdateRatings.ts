import { ForkRatedUpdate, ForkUpdateRating } from "@t3tools/contracts/forkInboxFacts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const LIMIT = 20;

/** A rating as a bot reads it before it writes an update of its own. */
export const RatedUpdateForBots = Schema.Struct({
  text: Schema.String,
  bot: Schema.String,
  rating: ForkUpdateRating,
  reason: Schema.optional(Schema.String),
  ratedAt: Schema.String,
});

const decodeRated = Schema.decodeUnknownOption(Schema.fromJsonString(ForkRatedUpdate));

/** fork: inbox. The latest ratings of any bot's updates, newest first. */
export class ForkUpdateRatings extends Context.Reference<{
  readonly recent: Effect.Effect<ReadonlyArray<typeof RatedUpdateForBots.Type>>;
}>("t3/mcp/ForkUpdateRatings", { defaultValue: () => ({ recent: Effect.succeed([]) }) }) {}

export const layer = Layer.effect(
  ForkUpdateRatings,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return ForkUpdateRatings.of({
      // A settled or archived bot's ratings still say what the user likes.
      recent: sql<{ readonly rated: string }>`
        SELECT r.value AS rated
        FROM orchestration_v2_projection_threads t,
          json_each(t.payload_json, '$.botReport.ratedUpdates') r
        WHERE t.deleted_at IS NULL
        ORDER BY json_extract(r.value, '$.ratedAt') DESC LIMIT ${LIMIT}
      `.pipe(
        Effect.map((rows) =>
          rows.flatMap(({ rated }) =>
            Option.match(decodeRated(rated), {
              onNone: () => [],
              onSome: ({ text, botId, rating, reason, ratedAt }) => [
                { text, bot: botId, rating, ...(reason ? { reason } : {}), ratedAt },
              ],
            }),
          ),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("inbox: update ratings read failed", { cause }).pipe(Effect.as([])),
        ),
      ),
    });
  }),
);
