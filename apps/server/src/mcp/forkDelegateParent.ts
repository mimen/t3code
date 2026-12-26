import type { ProjectId } from "@t3tools/contracts";
import type { OrchestrationV2AppThread } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/**
 * fork: cross-project-delegate. The parent a delegated task's folder is worked out from. A task for
 * another project cannot use the caller's branch or worktree, so it starts from that project's root.
 */
export const forkDelegateParent = Effect.fn("mcp.forkDelegateParent")(function* <
  Parent extends { readonly thread: OrchestrationV2AppThread },
  E,
>(
  caller: Parent,
  projectId: ProjectId | undefined,
  requireProject: (projectId: ProjectId) => Effect.Effect<unknown, E>,
) {
  if (projectId === undefined || projectId === caller.thread.projectId) return caller;
  yield* requireProject(projectId);
  return { ...caller, thread: { ...caller.thread, projectId, branch: null, worktreePath: null } };
});
