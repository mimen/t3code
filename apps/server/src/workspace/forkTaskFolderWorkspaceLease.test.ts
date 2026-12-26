import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Path from "effect/Path";

import { forkWithTaskFolderWorkspaceLeases } from "./forkTaskFolderWorkspaceLease.ts";
import { withWorkspaceLease } from "./workspaceLease.ts";

it.effect("serializes work on a sibling tracked repository checkout inside a TaskFolder", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const projectPath = "/tmp/fork-task-folder-lease/main-repo";
    const siblingPath = "/tmp/fork-task-folder-lease/sibling-repo";
    const siblingStarted = yield* Deferred.make<void>();
    const releaseSibling = yield* Deferred.make<void>();
    const order: Array<string> = [];

    const siblingFiber = yield* Effect.forkChild(
      withWorkspaceLease(
        siblingPath,
        Deferred.succeed(siblingStarted, undefined).pipe(
          Effect.andThen(Deferred.await(releaseSibling)),
          Effect.andThen(Effect.sync(() => order.push("sibling-done"))),
        ),
      ),
    );
    yield* Deferred.await(siblingStarted);

    const folderFiber = yield* Effect.forkChild(
      forkWithTaskFolderWorkspaceLeases(
        path,
        {
          projectPath,
          repositories: [
            {
              repositoryPath: "/repo/sibling",
              worktreePath: siblingPath,
              name: "sibling-repo",
            },
          ],
        },
        Effect.sync(() => order.push("folder-ran")),
      ),
    );

    // Give folderFiber a turn; it must stay blocked behind the sibling lease.
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    assert.deepStrictEqual(order, []);

    yield* Deferred.succeed(releaseSibling, undefined);
    yield* Fiber.join(siblingFiber);
    yield* Fiber.join(folderFiber);
    assert.deepStrictEqual(order, ["sibling-done", "folder-ran"]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
