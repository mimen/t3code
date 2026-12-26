import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeRun, runEvent, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as Schedules from "../scheduledTasks/ScheduledTaskService.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as McpToolAccessTestkit from "./McpToolAccess.testkit.ts";

const environmentId = EnvironmentId.make("gate-script-test");
const environment = descriptorOf("gate-script-test", "Gate script test");

const declaredFailure = (result: McpSchema.CallToolResult) => {
  const text = result.content[0];
  return result.isError === true && text?.type === "text" ? JSON.parse(text.text) : undefined;
};

const seedThreadsLayer = (shells: ReadonlyArray<OrchestrationV2ThreadShell>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      if (shells.length === 0) return;
      const eventSink = yield* EventSink.EventSinkV2;
      const events: ReadonlyArray<OrchestrationV2DomainEvent> = shells.flatMap((shell, index) => {
        const threadEvent = threadCreatedEvent(
          `seed:gate-script:thread:${index}`,
          McpToolAccessTestkit.idleThreadProjection(shell).thread,
        );
        if (shell.activeRunId === null) return [threadEvent];
        const run = makeRun(shell.id, shell.activeRunId, shell.createdAt, {
          providerInstanceId: shell.providerInstanceId,
          modelSelection: shell.modelSelection,
          userMessageId: MessageId.make(`msg:gate-script:${index}`),
          status: "running",
          startedAt: null,
        });
        return [threadEvent, runEvent(`seed:gate-script:run:${index}`, "run.created", run)];
      });
      yield* eventSink.write({ events });
    }),
  );

const layerServer = (seedThreads: ReadonlyArray<OrchestrationV2ThreadShell> = []) => {
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "t3-mcp-gate-script-test-",
    name: "mcp-gate-script-test",
    environmentDescriptor: environment,
  });
  const layerSupport = seedThreadsLayer(seedThreads).pipe(Layer.provideMerge(layerBase));
  return Layer.mergeAll(
    McpHttpServer.layerOrchestratorToolkit,
    McpHttpServer.layerProjectRegistration.pipe(
      Layer.provide(ProviderRegistryMock.layer([])),
      Layer.provide(DocumentText.layer.pipe(Layer.provide(NodeServices.layer))),
    ),
  ).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provideMerge(layerSupport),
  );
};

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1.0.0" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const clientScopeFor = (options: {
  readonly access: "full-access" | "auto" | "auto-accept-edits" | "approval-required";
  readonly runtimeModeCeiling?: RuntimeMode;
  readonly narrowedInteractionMode?: ProviderInteractionMode;
}): McpInvocationContext.McpInvocationScope => ({
  environmentId,
  requestNamespace: "client",
  thread: undefined,
  client: {
    sessionId: "client",
    label: "Test",
    access: options.access,
    ...(options.narrowedInteractionMode === undefined
      ? {}
      : {
          narrowedTo: {
            runtimeMode: options.access,
            interactionMode: options.narrowedInteractionMode,
          },
        }),
  },
  ...(options.runtimeModeCeiling === undefined
    ? {}
    : { runtimeModeCeiling: options.runtimeModeCeiling }),
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});

const threadScopeFor = (
  threadId: ThreadId,
  runtimeModeCeiling?: RuntimeMode,
): McpInvocationContext.McpInvocationScope => ({
  environmentId,
  requestNamespace: `thread:${threadId}`,
  thread: {
    threadId,
    providerSessionId: `session:${threadId}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  ...(runtimeModeCeiling === undefined ? {} : { runtimeModeCeiling }),
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
});

const seedProject = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projectId = ProjectId.make("gate-project");
  const createdAt = "2026-12-23T00:00:00.000Z";
  yield* projects.apply({
    sequence: 1,
    eventId: EventId.make("evt:gate-project:created"),
    aggregateKind: "project",
    aggregateId: projectId,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    occurredAt: createdAt,
    payload: {
      projectId,
      title: "Gate Project",
      workspaceRoot: "/tmp/gate-project",
      defaultModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      scripts: [],
      createdAt,
      updatedAt: createdAt,
    },
  });
  return projectId;
});

it.effect("schedule_task sets, keeps, updates, clears, and lists gateScript", () =>
  Effect.gen(function* () {
    const projectId = yield* seedProject;
    const server = yield* McpServer.McpServer;
    const fullAccess = clientScopeFor({ access: "full-access" });
    const call = (name: string, args: Record<string, unknown>) =>
      server
        .callTool({ name, arguments: args })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, fullAccess),
          Effect.provideService(McpSchema.McpServerClient, mcpClient),
        );

    const scheduleTool = server.tools.find(({ tool }) => tool.name === "schedule_task");
    expect(scheduleTool?.tool.description).toContain("gateScript");
    expect(scheduleTool?.tool.description).toContain("exit 0");
    expect(scheduleTool?.tool.description).toContain("timeout");

    // Create with gateScript
    const created = yield* call("schedule_task", {
      projectId,
      title: "Calendar check",
      prompt: "Check calendar changes",
      schedule: { type: "interval", everyMs: 7_200_000 },
      gateScript: "test -f /tmp/cal-changed",
    });
    expect(created.isError).toBe(false);
    expect(created.structuredContent).toMatchObject({
      gateScript: "test -f /tmp/cal-changed",
    });
    const scheduledTaskId = (created.structuredContent as { scheduledTaskId: string })
      .scheduledTaskId;

    // list_scheduled_tasks returns gateScript in both project list and single-task lookup
    const listed = yield* call("list_scheduled_tasks", { projectId });
    expect(listed.isError).toBe(false);
    expect(listed.structuredContent).toMatchObject({
      tasks: [expect.objectContaining({ scheduledTaskId, gateScript: "test -f /tmp/cal-changed" })],
    });
    const single = yield* call("list_scheduled_tasks", { projectId, scheduledTaskId });
    expect(single.structuredContent).toMatchObject({
      tasks: [expect.objectContaining({ scheduledTaskId, gateScript: "test -f /tmp/cal-changed" })],
    });

    // Update omitting gateScript keeps the stored value
    const kept = yield* call("schedule_task", {
      scheduledTaskId,
      enabled: false,
    });
    expect(kept.isError).toBe(false);
    expect(kept.structuredContent).toMatchObject({
      enabled: false,
      gateScript: "test -f /tmp/cal-changed",
    });

    // Update with a new gateScript replaces it
    const replaced = yield* call("schedule_task", {
      scheduledTaskId,
      gateScript: "python3 check_cal.py",
    });
    expect(replaced.isError).toBe(false);
    expect(replaced.structuredContent).toMatchObject({
      gateScript: "python3 check_cal.py",
    });

    // Update with null clears gateScript
    const cleared = yield* call("schedule_task", {
      scheduledTaskId,
      gateScript: null,
    });
    expect(cleared.isError).toBe(false);
    expect((cleared.structuredContent as Record<string, unknown>).gateScript).toBeUndefined();

    const listedAfterClear = yield* call("list_scheduled_tasks", { projectId });
    const afterTasks = (
      listedAfterClear.structuredContent as { tasks: Array<Record<string, unknown>> }
    ).tasks;
    expect(afterTasks[0]?.gateScript).toBeUndefined();
  }).pipe(Effect.provide(layerServer())),
);

it.effect("a scheduled task keeps the model it was given, also through a later edit", () =>
  Effect.gen(function* () {
    const projectId = yield* seedProject;
    const server = yield* McpServer.McpServer;
    const call = (name: string, args: Record<string, unknown>) =>
      server
        .callTool({ name, arguments: args })
        .pipe(
          Effect.provideService(
            McpInvocationContext.McpInvocationContext,
            clientScopeFor({ access: "full-access" }),
          ),
          Effect.provideService(McpSchema.McpServerClient, mcpClient),
          Effect.result,
        );
    const modelSelection = { instanceId: "claudeAgent", model: "claude-haiku-5-5" };

    const created = yield* call("schedule_task", {
      projectId,
      prompt: "Check calendar changes",
      schedule: { type: "interval", everyMs: 7_200_000 },
      modelSelection,
    });
    // Without it the task runs on the project's own model, codex here.
    expect(created).toMatchObject({
      _tag: "Success",
      success: { isError: false, structuredContent: { modelSelection } },
    });
    const { scheduledTaskId } = Result.getOrThrow(created).structuredContent as {
      scheduledTaskId: string;
    };
    yield* call("schedule_task", { scheduledTaskId, enabled: false });
    expect(yield* call("list_scheduled_tasks", { projectId })).toMatchObject({
      success: { structuredContent: { tasks: [{ enabled: false, modelSelection }] } },
    });
  }).pipe(Effect.provide(layerServer())),
);

it.effect("an agent moves a No project thread into a project, and it keeps its folder", () =>
  Effect.gen(function* () {
    const projectId = yield* seedProject;
    const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const server = yield* McpServer.McpServer;
    const scratch = yield* folders.ensureScratchProject;
    const threadId = ThreadId.make("move-thread");
    const worktreePath = `${Option.getOrThrow(yield* folders.scratchRoot)}/2026-01-01-demo`;
    yield* threads.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("move-thread-create"),
      threadId,
      projectId: scratch.projectId,
      title: "Demo",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath,
    });

    const moved = yield* server
      .callTool({ name: "t3_thread_move_project", arguments: { threadId, projectId } })
      .pipe(
        Effect.provideService(
          McpInvocationContext.McpInvocationContext,
          clientScopeFor({ access: "full-access" }),
        ),
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
        Effect.result,
      );
    expect(moved).toMatchObject({
      _tag: "Success",
      success: { isError: false, structuredContent: { projectId, threadIds: [threadId] } },
    });
    expect(yield* threads.getThreadShell(threadId)).toMatchObject({ projectId, worktreePath });
  }).pipe(Effect.provide(layerServer())),
);

it.effect("setting gateScript requires full-access/default within server ceiling", () => {
  const autoThreadId = ThreadId.make("gate-thread-auto");
  const planThreadId = ThreadId.make("gate-thread-plan");
  const fullThreadId = ThreadId.make("gate-thread-full");
  const projectId = ProjectId.make("gate-project");
  const shells = [
    {
      ...McpToolAccessTestkit.liveThreadShell(autoThreadId, {
        runtimeMode: "auto",
        interactionMode: "default",
        activeRunId: RunId.make("run:gate-auto"),
      }),
      projectId,
    },
    {
      ...McpToolAccessTestkit.liveThreadShell(planThreadId, {
        runtimeMode: "full-access",
        interactionMode: "plan",
        activeRunId: RunId.make("run:gate-plan"),
      }),
      projectId,
    },
    {
      ...McpToolAccessTestkit.liveThreadShell(fullThreadId, {
        runtimeMode: "full-access",
        interactionMode: "default",
        activeRunId: RunId.make("run:gate-full"),
      }),
      projectId,
    },
  ];

  return Effect.gen(function* () {
    yield* seedProject;
    const schedules = yield* Schedules.ScheduledTaskService;
    const server = yield* McpServer.McpServer;

    const callWith = (
      scope: McpInvocationContext.McpInvocationScope,
      args: Record<string, unknown>,
    ) =>
      server
        .callTool({ name: "schedule_task", arguments: args })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
          Effect.provideService(McpSchema.McpServerClient, mcpClient),
        );

    const createArgs = {
      projectId,
      prompt: "Check calendar changes",
      schedule: { type: "interval", everyMs: 7_200_000 },
      gateScript: "test -f /tmp/cal-changed",
    };

    for (const access of ["auto", "auto-accept-edits", "approval-required"] as const) {
      const denied = yield* callWith(clientScopeFor({ access }), createArgs);
      expect(declaredFailure(denied)).toMatchObject({ code: "runtime_mode_escalation_denied" });
    }

    const planClientDenied = yield* callWith(
      clientScopeFor({ access: "full-access", narrowedInteractionMode: "plan" }),
      createArgs,
    );
    expect(declaredFailure(planClientDenied)).toMatchObject({
      code: "interaction_mode_escalation_denied",
    });

    const ceilingClientDenied = yield* callWith(
      clientScopeFor({ access: "full-access", runtimeModeCeiling: "auto" }),
      createArgs,
    );
    expect(declaredFailure(ceilingClientDenied)).toMatchObject({
      code: "runtime_mode_escalation_denied",
    });

    // Thread callers enforce the same full-access/default + ceiling rules.
    const autoThreadDenied = yield* callWith(threadScopeFor(autoThreadId), createArgs);
    expect(declaredFailure(autoThreadDenied)).toMatchObject({
      code: "runtime_mode_escalation_denied",
    });

    const planThreadDenied = yield* callWith(threadScopeFor(planThreadId), createArgs);
    expect(declaredFailure(planThreadDenied)).toMatchObject({
      code: "interaction_mode_escalation_denied",
    });

    const ceilingThreadDenied = yield* callWith(threadScopeFor(fullThreadId, "auto"), createArgs);
    expect(declaredFailure(ceilingThreadDenied)).toMatchObject({
      code: "runtime_mode_escalation_denied",
    });

    const fullThreadAllowed = yield* callWith(threadScopeFor(fullThreadId), createArgs);
    expect(fullThreadAllowed.isError).toBe(false);
    expect(fullThreadAllowed.structuredContent).toMatchObject({
      gateScript: "test -f /tmp/cal-changed",
    });

    // An existing auto task with a user-configured gateScript cannot have its gateScript rewritten
    // by an auto caller, but non-gate edits still work and preserve the stored gateScript.
    const { task: autoTask } = yield* schedules.upsert({
      title: "Auto task",
      prompt: "Check",
      projectId,
      schedule: { type: "interval", everyMs: 60_000 },
      enabled: true,
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      runtimeMode: "auto",
      interactionMode: "default",
      gateScript: "test -f /tmp/user-gate",
    });

    const autoRewriteDenied = yield* callWith(threadScopeFor(autoThreadId), {
      scheduledTaskId: autoTask.id,
      gateScript: "evil-cmd",
    });
    expect(declaredFailure(autoRewriteDenied)).toMatchObject({
      code: "runtime_mode_escalation_denied",
    });

    const autoClearDenied = yield* callWith(threadScopeFor(autoThreadId), {
      scheduledTaskId: autoTask.id,
      gateScript: null,
    });
    expect(declaredFailure(autoClearDenied)).toMatchObject({
      code: "runtime_mode_escalation_denied",
    });

    const autoToggle = yield* callWith(threadScopeFor(autoThreadId), {
      scheduledTaskId: autoTask.id,
      enabled: false,
    });
    expect(autoToggle.isError).toBe(false);
    expect(autoToggle.structuredContent).toMatchObject({
      enabled: false,
      gateScript: "test -f /tmp/user-gate",
    });
  }).pipe(Effect.provide(layerServer(shells)));
});
