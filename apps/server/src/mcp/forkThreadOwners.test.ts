import { assert, it } from "@effect/vitest";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { applyForkBotThreadCommand } from "../orchestration-v2/forkBotThreadCommands.ts";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ForkThreadOwners from "./forkThreadOwners.ts";

it.layer(Layer.provideMerge(ForkThreadOwners.layer, SqlitePersistence.layerMemory))(
  "ForkThreadOwners",
  (it) => {
    it.effect("finds a bot's threads, archived too, and which open threads are claimed", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const insert = (id: string, payload: object, archived = false) =>
          sql`
            INSERT INTO orchestration_v2_projection_threads (
              thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
              created_at, updated_at, archived_at, deleted_at, payload_json
            ) VALUES (
              ${id}, 'project-1', ${id}, 'codex', 'full-access', 'default',
              '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z',
              ${archived ? "2026-12-02T00:00:00.000Z" : null}, NULL, ${JSON.stringify(payload)}
            )
          `;
        yield* insert("bot:cfo", { botId: "cfo" });
        yield* insert("bot:launched-by-cfo", { botId: "budget", ownerBotThreadId: "bot:cfo" });
        yield* insert("subagent-stale-owner", {
          ownerBotThreadId: "bot:cfo",
          lineage: { parentThreadId: "bot:launched-by-cfo", relationshipToParent: "subagent" },
        });
        yield* insert("project-open", { ownerBotThreadId: "bot:cfo" });
        yield* insert("project-done", { ownerBotThreadId: "bot:cfo" }, true);
        yield* insert("someone-elses", { ownerBotThreadId: "bot:inbox" });
        yield* insert("shared", {
          ownerBotThreadId: "bot:inbox",
          coOwnerBotThreadIds: ["bot:budget", "bot:cfo"],
        });
        yield* insert("unowned", {});

        const owners = yield* ForkThreadOwners.ForkThreadOwners;
        const owned = yield* owners.owned(ThreadId.make("bot:cfo"));
        assert.deepStrictEqual(
          owned.map((row) => [row.threadId, Boolean(row.archived)]).toSorted(),
          [
            ["project-done", true],
            ["project-open", false],
            ["shared", false],
          ],
        );
        const claimed = yield* owners.claimed;
        assert.deepStrictEqual(claimed.map((row) => row.threadId).toSorted(), [
          "bot:cfo",
          "bot:launched-by-cfo",
          "project-open",
          "shared",
          "someone-elses",
          "subagent-stale-owner",
        ]);
      }),
    );

    it("ignores setting or adding owners on a bot thread, while still clearing legacy ones", () => {
      const now = DateTime.makeUnsafe("2026-12-24T12:00:00.000Z");
      const botThread = {
        id: ThreadId.make("bot:target"),
        botId: "budget",
        ownerBotThreadId: ThreadId.make("bot:legacy"),
        coOwnerBotThreadIds: [ThreadId.make("bot:legacy-co")],
      } as unknown as OrchestrationV2AppThread;

      const afterSet = applyForkBotThreadCommand(
        botThread,
        {
          type: "thread.owner.set",
          commandId: CommandId.make("cmd:set"),
          threadId: botThread.id,
          ownerBotThreadId: ThreadId.make("bot:new"),
        },
        undefined,
        now,
      );
      assert.strictEqual(afterSet, botThread);

      const afterAdd = applyForkBotThreadCommand(
        botThread,
        {
          type: "thread.owner.edit",
          commandId: CommandId.make("cmd:add"),
          threadId: botThread.id,
          change: "add",
          ownerBotThreadId: ThreadId.make("bot:new"),
        },
        undefined,
        now,
      );
      assert.strictEqual(afterAdd, botThread);

      const afterClear = applyForkBotThreadCommand(
        botThread,
        {
          type: "thread.owner.set",
          commandId: CommandId.make("cmd:clear"),
          threadId: botThread.id,
          ownerBotThreadId: null,
        },
        undefined,
        now,
      );
      assert.isNull(afterClear.ownerBotThreadId);
      assert.deepStrictEqual(afterClear.coOwnerBotThreadIds, []);
    });
  },
);

type ThreadReads = Parameters<typeof ForkThreadOwners.forkThreadLists>[0];
const listed = [
  { id: "owned-old", projectId: "a", archived: false, updatedAt: 1 },
  { id: "owned-done", projectId: "a", archived: true, updatedAt: 3 },
  { id: "owned-elsewhere", projectId: "b", archived: false, updatedAt: 2 },
  { id: "free", projectId: "a", archived: false, updatedAt: 4 },
].map((thread) => ({ ...thread, updatedAt: DateTime.makeUnsafe(thread.updatedAt) }));
const reads = {
  listProjectThreads: ({ projectId }) =>
    Effect.succeed(
      listed.filter(
        (thread) => !thread.archived && (projectId === undefined || thread.projectId === projectId),
      ),
    ),
  listActiveThreadPage: () => Effect.die("an owner list pages its own threads"),
  getShellSnapshot: ({ location, threadIds }) => {
    const found = listed.filter(
      (thread) => threadIds.includes(thread.id) && thread.archived === (location === "archive"),
    );
    return Effect.succeed(
      location === "archive"
        ? { threads: [], archivedThreads: found }
        : { threads: found, archivedThreads: [] },
    );
  },
} satisfies {
  readonly [Read in keyof ThreadReads]: (input: {
    readonly projectId?: string;
    readonly location?: string;
    readonly threadIds: ReadonlyArray<string>;
  }) => unknown;
} as unknown as Pick<ThreadManagementService["Service"], keyof ThreadReads>;

it.effect("lists a bot's threads newest first, archived too, or only the unowned ones", () =>
  Effect.gen(function* () {
    const of = ForkThreadOwners.forkThreadLists(reads);
    assert.strictEqual(yield* of(undefined), reads);

    const owned = yield* of(ThreadId.make("bot:cfo"));
    const all = yield* owned.listProjectThreads({ includeSubagents: true });
    assert.deepStrictEqual(
      all.map(({ id }) => String(id)),
      ["owned-done", "owned-elsewhere", "owned-old"],
    );
    const page = yield* owned.listActiveThreadPage({
      projectId: ProjectId.make("a"),
      cursor: 1,
      limit: 1,
    });
    assert.deepStrictEqual(
      [page.threads.map(({ id }) => String(id)), page.total],
      [["owned-old"], 2],
    );
    // The handler picks one of the two lists by `archived`; an owner's list holds both kinds.
    const shells = yield* owned.getShellSnapshot({ location: "active", threadIds: [] });
    assert.deepStrictEqual(shells.threads, shells.archivedThreads);
    assert.strictEqual(shells.threads.length, 3);

    const unowned = yield* of(null);
    const free = yield* unowned.listActiveThreadPage({ projectId: null, cursor: 0, limit: 10 });
    assert.deepStrictEqual([free.threads.map(({ id }) => String(id)), free.total], [["free"], 1]);
  }).pipe(
    Effect.provideService(ForkThreadOwners.ForkThreadOwners, {
      owned: () =>
        Effect.succeed([
          { threadId: ThreadId.make("owned-old"), archived: 0 },
          { threadId: ThreadId.make("owned-done"), archived: 1 },
          { threadId: ThreadId.make("owned-elsewhere"), archived: 0 },
        ]),
      claimed: Effect.succeed(
        ["owned-old", "owned-elsewhere"].map((id) => ({ threadId: ThreadId.make(id) })),
      ),
    }),
  ),
);
