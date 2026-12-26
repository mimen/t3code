import { CommandId, type ProjectId, type ThreadId } from "@t3tools/contracts";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { loadCaller, unavailable } from "./threadAccess.ts";

/** fork: bots. A thread a bot thread launches is that bot's to follow. */
export const forkOwnLaunchedThreads = Effect.fn("mcp.forkOwnLaunchedThreads")(function* (
  threadIds: ReadonlyArray<ThreadId>,
) {
  const { threads, caller } = yield* loadCaller();
  if (!caller?.botId) return;
  for (const threadId of threadIds) {
    yield* threads
      .dispatch({
        type: "thread.owner.set",
        // Deterministic, so a replayed launch sets the owner once.
        commandId: CommandId.make(`mcp:fork-owner:${threadId}`),
        threadId,
        ownerBotThreadId: caller.id,
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("bots: could not record the launching bot as owner", {
            threadId,
            cause,
          }),
        ),
      );
  }
});

/** fork: bots. The owner an owner action names, once it is confirmed to be a live bot thread. */
export const forkOwnerToSet = Effect.fn("mcp.forkOwnerToSet")(function* (
  ownerThreadId: ThreadId | undefined,
) {
  if (ownerThreadId === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Changing owners requires ownerThreadId, the id of a bot thread.",
    });
  }
  const { threads } = yield* loadCaller();
  const owner = yield* threads.getThreadShell(ownerThreadId).pipe(Effect.mapError(unavailable));
  if (owner === null || owner.deletedAt !== null || owner.archivedAt !== null || !owner.botId) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `Thread ${ownerThreadId} is not a live bot thread, so it cannot own threads.`,
    });
  }
  return owner.id;
});

type OwnedRow = { readonly threadId: ThreadId; readonly archived: number };

export interface ForkThreadOwnersShape {
  /** Every thread the bot thread owns, archived ones included. */
  readonly owned: (
    ownerThreadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<OwnedRow>, SqlError.SqlError>;
  /** Open threads that have an owner or are bot threads themselves: never "unowned". */
  readonly claimed: Effect.Effect<
    ReadonlyArray<{ readonly threadId: ThreadId }>,
    SqlError.SqlError
  >;
}

/** fork: bots. Which threads a bot owns, and which open threads already have an owner. */
export class ForkThreadOwners extends Context.Reference<ForkThreadOwnersShape>(
  "t3/mcp/ForkThreadOwners",
  { defaultValue: () => ({ owned: () => Effect.succeed([]), claimed: Effect.succeed([]) }) },
) {}

type ThreadLists = Pick<
  ThreadManagementService["Service"],
  "getShellSnapshot" | "listProjectThreads"
>;
type ReadError = SqlError.SqlError | Effect.Error<ReturnType<ThreadLists[keyof ThreadLists]>>;
/** The same reads. Any of them may now fail the way the owner lookup or another one does. */
type OwnerThreadLists = {
  readonly [Read in keyof ThreadLists]: (
    ...args: Parameters<ThreadLists[Read]>
  ) => Effect.Effect<Effect.Success<ReturnType<ThreadLists[Read]>>, ReadError>;
};

/**
 * fork: bots. What `t3_thread_list` reads for its `ownerBotThreadId`: every thread that bot owns,
 * archived ones included, newest first; or with null, only threads nobody owns.
 */
export const forkThreadLists = (threads: ThreadLists) =>
  Effect.fn("mcp.forkThreadLists")(function* (
    ownerBotThreadId: ThreadId | null | undefined,
  ): Effect.fn.Return<OwnerThreadLists> {
    if (ownerBotThreadId === undefined) return threads;
    const owners = yield* ForkThreadOwners;
    if (ownerBotThreadId === null) {
      const unowned: OwnerThreadLists["listProjectThreads"] = Effect.fn("mcp.forkUnownedThreads")(
        function* (input) {
          const listed = yield* threads.listProjectThreads(input);
          const claimed = new Set((yield* owners.claimed).map((row) => row.threadId));
          return listed.filter((thread) => !claimed.has(thread.id));
        },
      );
      return {
        getShellSnapshot: threads.getShellSnapshot,
        listProjectThreads: unowned,
      };
    }
    // The handler lists first and then asks for the page's shells, so one read serves both.
    const owned = yield* Effect.cached(
      Effect.gen(function* () {
        const rows = yield* owners.owned(ownerBotThreadId);
        const read = (location: "active" | "archive") => {
          const threadIds = rows.flatMap((row) =>
            Boolean(row.archived) === (location === "archive") ? [row.threadId] : [],
          );
          return threadIds.length === 0
            ? Effect.succeed([])
            : threads.getShellSnapshot({ location, threadIds }).pipe(
                // An archive read returns its shells as `archivedThreads`.
                Effect.map((result) => [...result.threads, ...result.archivedThreads]),
              );
        };
        return [...(yield* read("active")), ...(yield* read("archive"))].toSorted(
          (left, right) =>
            DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
        );
      }),
    );
    const ownedIn = (projectId: ProjectId | null | undefined) =>
      Effect.map(owned, (shells) =>
        shells.filter((shell) => projectId == null || shell.projectId === projectId),
      );
    return {
      getShellSnapshot: (options) =>
        Effect.all([threads.getShellSnapshot({ ...options, threadIds: [] }), owned]).pipe(
          Effect.map(([empty, shells]) => ({ ...empty, threads: shells, archivedThreads: shells })),
        ),
      listProjectThreads: ({ projectId }) => ownedIn(projectId),
    };
  });

export const layer = Layer.effect(
  ForkThreadOwners,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return ForkThreadOwners.of({
      owned: (ownerThreadId) => sql<OwnedRow>`
        SELECT thread_id AS "threadId", archived_at IS NOT NULL AS archived
        FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL
          AND (
            json_extract(payload_json, '$.ownerBotThreadId') = ${ownerThreadId}
            OR EXISTS (
              SELECT 1 FROM json_each(payload_json, '$.coOwnerBotThreadIds')
              WHERE value = ${ownerThreadId}
            )
          )
          AND json_extract(payload_json, '$.botId') IS NULL
          AND json_extract(payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
      `,
      claimed: sql<{ readonly threadId: ThreadId }>`
        SELECT thread_id AS "threadId"
        FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL
          AND archived_at IS NULL
          AND (
            json_extract(payload_json, '$.ownerBotThreadId') IS NOT NULL
            OR json_extract(payload_json, '$.botId') IS NOT NULL
          )
      `,
    });
  }),
);
