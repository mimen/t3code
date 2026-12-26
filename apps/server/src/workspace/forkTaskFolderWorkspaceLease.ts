import type { TaskFolder } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as Path from "effect/Path";

import { withWorkspaceLease, workspaceLeaseKeys } from "./workspaceLease.ts";

/**
 * Acquires canonical workspace leases for the task folder's project checkout and every sibling
 * tracked repository checkout in sorted order so concurrent git/terminal/cleanup work cannot
 * race across sibling repos.
 */
export const forkWithTaskFolderWorkspaceLeases = Effect.fnUntraced(function* <A, E, R>(
  path: Path.Path,
  taskFolder: Pick<TaskFolder, "projectPath" | "repositories">,
  effect: Effect.Effect<A, E, R>,
) {
  const roots = [
    path.resolve(taskFolder.projectPath),
    ...taskFolder.repositories.map((repo) => path.resolve(repo.worktreePath)),
  ];
  const keys = yield* workspaceLeaseKeys(roots);
  return yield* [...new Set(keys)]
    .sort()
    .reduceRight<Effect.Effect<A, E, R>>((next, key) => withWorkspaceLease(key, next), effect);
});
