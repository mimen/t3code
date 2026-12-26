import { CommandId, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ForkBotId } from "@t3tools/contracts/forkBots";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { forkBotToSet } from "../orchestration-v2/ForkBots.ts";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { dispatchFailure, loadCaller, unavailable } from "./threadAccess.ts";

/** fork: bots. A thread a bot thread launches is that bot's to follow, unless it is a bot thread itself. */
export const forkOwnLaunchedThreads = Effect.fn("mcp.forkOwnLaunchedThreads")(function* (
  threadIds: ReadonlyArray<ThreadId>,
) {
  const { threads, caller } = yield* loadCaller();
  if (!caller?.botId) return;
  for (const threadId of threadIds) {
    const target = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
    if (target?.botId) continue;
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
const forkOwnerToSet = Effect.fn("mcp.forkOwnerToSet")(function* (
  ownerThreadId: ThreadId | undefined,
  target?: { readonly botId?: string | null | undefined },
) {
  if (target?.botId) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "A bot thread cannot have an owner.",
    });
  }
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

type ForkOrganizeAction =
  | "set_bot"
  | "clear_bot"
  | "set_owner"
  | "clear_owner"
  | "add_owner"
  | "remove_owner";

const FORK_ORGANIZE_ACTIONS = new Set<string>([
  "set_bot",
  "clear_bot",
  "set_owner",
  "clear_owner",
  "add_owner",
  "remove_owner",
]);

/** fork: bots. Actions on `t3_thread_organize` that belong to the fork's bot and owner model. */
export function isForkOrganizeAction(action: string): action is ForkOrganizeAction {
  return FORK_ORGANIZE_ACTIONS.has(action);
}

export const forkOrganize = Effect.fn("mcp.forkOrganize")(function* (
  threads: Pick<ThreadManagementService["Service"], "dispatch">,
  action: ForkOrganizeAction,
  input: {
    readonly botId?: ForkBotId | undefined;
    readonly ownerThreadId?: ThreadId | undefined;
  },
  common: { readonly commandId: CommandId; readonly threadId: ThreadId },
  target: { readonly botId?: string | null | undefined },
) {
  let command: OrchestrationV2Command;
  switch (action) {
    case "set_bot":
      command = { ...common, type: "thread.bot.set", botId: yield* forkBotToSet(input) };
      break;
    case "clear_bot":
      command = { ...common, type: "thread.bot.set", botId: null };
      break;
    case "set_owner":
      command = {
        ...common,
        type: "thread.owner.set",
        ownerBotThreadId: yield* forkOwnerToSet(input.ownerThreadId, target),
      };
      break;
    case "add_owner":
      command = {
        ...common,
        type: "thread.owner.edit",
        change: "add",
        ownerBotThreadId: yield* forkOwnerToSet(input.ownerThreadId, target),
      };
      break;
    case "remove_owner":
      // Not checked to be live: a deleted bot must still come off.
      if (input.ownerThreadId === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "This action needs `ownerThreadId`.",
        });
      }
      command = {
        ...common,
        type: "thread.owner.edit",
        change: "remove",
        ownerBotThreadId: input.ownerThreadId,
      };
      break;
    case "clear_owner":
      command = { ...common, type: "thread.owner.set", ownerBotThreadId: null };
      break;
  }
  const result = yield* threads.dispatch(command).pipe(Effect.mapError(dispatchFailure));
  return { sequence: result.sequence };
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
  "getShellSnapshot" | "listActiveThreadPage" | "listProjectThreads"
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
        listActiveThreadPage: ({ projectId, cursor, limit }) =>
          unowned({ projectId: projectId ?? undefined, includeSubagents: true }).pipe(
            Effect.map((open) => ({
              threads: open.slice(cursor, cursor + limit),
              total: open.length,
            })),
          ),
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
      listActiveThreadPage: ({ projectId, cursor, limit }) =>
        ownedIn(projectId).pipe(
          Effect.map((shells) => ({
            threads: shells.slice(cursor, cursor + limit),
            total: shells.length,
          })),
        ),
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
