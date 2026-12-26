import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useProject, useThreadWorkspace } from "../../state/entities";

export function useThreadCwd(threadRef: ScopedThreadRef) {
  const workspace = useThreadWorkspace(threadRef);
  const project = useProject(
    workspace?.projectId ? scopeProjectRef(threadRef.environmentId, workspace.projectId) : null,
  );
  return workspace?.worktreePath ?? project?.workspaceRoot;
}
