// fork: live-turn-guard — lease and reserve every sibling tracked repository in a TaskFolder during rollback.
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type * as TaskFolders from "../workspace/TaskFolders.ts";
import {
  withCheckpointRestoreReservation,
  withWorkspaceLease,
  workspaceLeaseKeys,
} from "../workspace/workspaceLease.ts";

export const forkMakeRollbackWorkspaceLeaser = (
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  taskFolders: TaskFolders.TaskFolders["Service"],
) =>
  Effect.fnUntraced(function* <A, E, R>(
    worktreePath: string,
    restoreFiles: boolean,
    effect: Effect.Effect<A, E, R>,
  ) {
    const taskFolder = yield* taskFolders.find(worktreePath).pipe(Effect.orElseSucceed(() => null));
    const roots = [
      worktreePath,
      ...(taskFolder?.repositories.map((repo) => path.resolve(repo.worktreePath)) ?? []),
    ];
    const keys = yield* workspaceLeaseKeys(roots);
    const leased = [...new Set(keys)]
      .sort()
      .reduceRight<Effect.Effect<A, E, R>>((next, key) => withWorkspaceLease(key, next), effect);
    if (!restoreFiles) return yield* leased;
    const reserveRoot = taskFolder === null ? worktreePath : path.resolve(taskFolder.root);
    return yield* withCheckpointRestoreReservation(fileSystem, path, reserveRoot, leased);
  });
