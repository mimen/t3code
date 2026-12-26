// fork: bots. Bot threads sit in their own sidebar section and must not auto-group launched or forked threads.
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import type { ThreadGroup } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as SpawnGroup from "../mcp/spawnGroup.ts";
import type * as ThreadManagement from "./ThreadManagementService.ts";
import { newGroupFor } from "./threadGroups.ts";

const topLevelLineage = (id: ThreadId) => ({
  parentThreadId: null,
  relationshipToParent: null,
  rootThreadId: id,
});

it("newGroupFor excludes bot threads while keeping normal threads", () => {
  const botId = ThreadId.make("thread:bot");
  const userId = ThreadId.make("thread:user");
  const bot = { title: "T3 Fork Lead", lineage: topLevelLineage(botId), botId: "t3-fork-lead" };
  const user = { title: "Fix sidebar", lineage: topLevelLineage(userId), botId: null };

  expect(newGroupFor(bot)).toBeUndefined();
  expect(newGroupFor(user)?.name).toBe("Fix sidebar");
});

it.effect("groupSpawnedThread skips auto-grouping when a bot thread launches a thread", () =>
  Effect.gen(function* () {
    const botThreadId = ThreadId.make("thread:bot-parent");
    const userThreadId = ThreadId.make("thread:user-parent");
    const dispatched: Array<unknown> = [];
    const joined: Array<ThreadGroup> = [];
    const shells = new Map([
      [
        botThreadId,
        {
          id: botThreadId,
          title: "Chief of staff",
          lineage: topLevelLineage(botThreadId),
          botId: "chief-of-staff",
        },
      ],
      [
        userThreadId,
        {
          id: userThreadId,
          title: "Plan launch",
          lineage: topLevelLineage(userThreadId),
          botId: null,
        },
      ],
    ]);
    const threads = {
      getThreadShell: (id: ThreadId) => Effect.succeed(shells.get(id) ?? null),
      dispatch: (command: unknown) =>
        Effect.sync(() => {
          dispatched.push(command);
          return { replayed: false };
        }),
    } as unknown as ThreadManagement.ThreadManagementService["Service"];
    const scope = { threadGroups: true } as McpInvocationContext.McpInvocationScope;

    yield* SpawnGroup.groupSpawnedThread(scope, threads, botThreadId, (group) =>
      Effect.sync(() => void joined.push(group)),
    );
    // Nor into the group a bot's own thread was in before.
    const grouped = { group: { id: "group:old", name: "Old group" } };
    shells.set(botThreadId, { ...shells.get(botThreadId)!, ...grouped });
    yield* SpawnGroup.groupSpawnedThread(scope, threads, botThreadId, (group) =>
      Effect.sync(() => void joined.push(group)),
    );
    expect(dispatched).toEqual([]);
    expect(joined).toEqual([]);

    yield* SpawnGroup.groupSpawnedThread(scope, threads, userThreadId, (group) =>
      Effect.sync(() => void joined.push(group)),
    );
    expect(dispatched).toHaveLength(1);
    expect(joined).toHaveLength(1);
    expect(joined[0]?.name).toBe("Plan launch");
  }),
);
