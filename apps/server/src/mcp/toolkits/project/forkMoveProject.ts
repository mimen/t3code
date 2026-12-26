import { ProjectId, ThreadId } from "@t3tools/contracts";
import { OrchestratorMcpEnvironmentTarget, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { moveThreadToProject } from "../../../project/ForkThreadProjectMove.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readThread } from "../../threadAccess.ts";

const parameters = Schema.Struct({
  environmentId: OrchestratorMcpEnvironmentTarget,
  threadId: ThreadId,
  projectId: ProjectId,
});

export const ThreadMoveProjectTool = Tool.make("t3_thread_move_project", {
  description:
    "Move an idle No project thread into another project. Threads sharing its folder and their scheduled tasks move too; the folder and cwd stay.",
  parameters,
  success: Schema.Struct({ projectId: ProjectId, threadIds: Schema.Array(ThreadId) }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    ServerSettings.ServerSettingsService,
    SecureRandom.SecureRandom,
    ManagedProjectFolders.ManagedProjectFolders,
    ScheduledTaskService.ScheduledTaskService,
    FileSystem.FileSystem,
    Path.Path,
  ],
}).annotate(Tool.Destructive, true);

export const moveProjectHandlers = {
  t3_thread_move_project: McpToolAccess.writesEnvironment((input: typeof parameters.Type) =>
    readThread(input.threadId).pipe(
      Effect.flatMap(({ projection }) =>
        moveThreadToProject({ threadId: projection.thread.id, projectId: input.projectId }).pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.reason }),
          ),
        ),
      ),
    ),
  ),
};
