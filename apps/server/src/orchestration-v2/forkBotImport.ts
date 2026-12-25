// fork: bots -- restores bot identity, open Inbox items, inbox queue, and schedules on handoff import.
import {
  CommandId,
  EventId,
  NodeId,
  type ProjectId,
  ScheduledTaskId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ForkBotHandoff } from "@t3tools/contracts/forkBotHandoff";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  type ScheduledTaskUpsertSchedule,
} from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ScheduledTasks from "../scheduledTasks/ScheduledTaskService.ts";

/** Bot fields copied onto the newly imported thread record. */
export const forkImportedBotThreadFields = (
  forkBot: ForkBotHandoff | undefined,
): Partial<Pick<OrchestrationV2AppThread, "botId" | "botReport" | "botChatAt" | "botInbox">> =>
  forkBot === undefined
    ? {}
    : {
        botId: forkBot.botId,
        ...(forkBot.botReport === undefined ? {} : { botReport: forkBot.botReport }),
        ...(forkBot.botChatAt === undefined ? {} : { botChatAt: forkBot.botChatAt }),
        ...(forkBot.botInbox !== undefined && forkBot.botInbox.length > 0
          ? { botInbox: forkBot.botInbox }
          : {}),
      };

/** Run-less pending Inbox requests written atomically alongside `thread.created`. */
export const forkImportedBotEvents = (input: {
  readonly prefix: string;
  readonly threadId: ThreadId;
  readonly startOrdinal: number;
  readonly forkBot: ForkBotHandoff | undefined;
}): ReadonlyArray<OrchestrationV2DomainEvent> => {
  const requests = input.forkBot?.pendingRequests;
  if (!requests || requests.length === 0) return [];
  const events: Array<OrchestrationV2DomainEvent> = [];
  for (const [index, req] of requests.entries()) {
    const at = DateTime.makeUnsafe(req.createdAt);
    const nodeId = NodeId.make(`node:${req.requestId}`);
    const shared = {
      threadId: input.threadId,
      runId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      startedAt: at,
      completedAt: null,
      status: "waiting" as const,
    };
    events.push(
      {
        id: EventId.make(`${input.prefix}:bot-node:${input.threadId}:${req.requestId}`),
        type: "node.updated",
        threadId: input.threadId,
        nodeId,
        occurredAt: at,
        payload: {
          ...shared,
          id: nodeId,
          parentNodeId: null,
          rootNodeId: nodeId,
          kind: "user_input_request",
          countsForRun: false,
          runtimeRequestId: req.requestId,
          checkpointScopeId: null,
        },
      },
      {
        id: EventId.make(`${input.prefix}:bot-item:${input.threadId}:${req.requestId}`),
        type: "turn-item.updated",
        threadId: input.threadId,
        nodeId,
        occurredAt: at,
        payload: {
          ...shared,
          id: TurnItemId.make(`item:${req.requestId}`),
          nodeId,
          parentItemId: null,
          ordinal: input.startOrdinal + index,
          title: null,
          updatedAt: at,
          type: "user_input_request",
          requestId: req.requestId,
          questions: req.questions,
          responseMode: "message",
          ...(req.forkTalk === undefined ? {} : { forkTalk: req.forkTalk }),
        },
      },
      {
        id: EventId.make(`${input.prefix}:bot-req:${input.threadId}:${req.requestId}`),
        type: "runtime-request.updated",
        threadId: input.threadId,
        nodeId,
        occurredAt: at,
        payload: {
          id: req.requestId,
          nodeId,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: at,
          resolvedAt: null,
        },
      },
    );
  }
  return events;
};

const toUpsertSchedule = (
  schedule: NonNullable<ForkBotHandoff["schedules"]>[number]["schedule"],
): ScheduledTaskUpsertSchedule =>
  schedule.type === "interval"
    ? {
        type: "interval",
        everyMs: Math.max(MIN_SCHEDULED_TASK_INTERVAL_MS, schedule.everyMs),
      }
    : schedule;

/** Idempotently recreates migrated non-webhook bot schedules bound to the imported thread. */
export const forkImportBotSchedules = Effect.fn("ForkBotImport.importSchedules")(function* (
  imported: { readonly created: boolean; readonly threadId: ThreadId },
  projectId: ProjectId,
  input: {
    readonly source: { readonly handoffId: string };
    readonly forkBot?: ForkBotHandoff | undefined;
  },
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
) {
  const schedules = input.forkBot?.schedules;
  if (!schedules || schedules.length === 0) return;
  const schedulerOpt = yield* Effect.serviceOption(ScheduledTasks.ScheduledTaskService);
  if (Option.isNone(schedulerOpt)) return;
  const scheduler = schedulerOpt.value;
  const existingIds = new Set(
    (yield* scheduler.list().pipe(Effect.orElseSucceed(() => ({ tasks: [] })))).tasks.map(
      (task) => task.id,
    ),
  );
  yield* Effect.forEach(
    schedules,
    (schedule) => {
      const migratedId = ScheduledTaskId.make(
        `handoff:${input.source.handoffId}:${schedule.taskId}`,
      );
      if (existingIds.has(migratedId)) return Effect.void;
      return scheduler
        .upsert({
          id: migratedId,
          commandId: CommandId.make(
            `command:handoff:${input.source.handoffId}:schedule:${schedule.taskId}`,
          ),
          title: schedule.title,
          prompt: schedule.prompt,
          enabled: true,
          schedule: toUpsertSchedule(schedule.schedule),
          projectId,
          threadId: imported.threadId,
          threadMode: schedule.threadMode,
          ...(schedule.sendMode === undefined ? {} : { sendMode: schedule.sendMode }),
          workspaceStrategy: { type: "root" },
          modelSelection: schedule.modelSelection,
          runtimeMode,
          interactionMode,
          ...(schedule.gateScript === undefined ? {} : { gateScript: schedule.gateScript }),
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("fork-bot-handoff.schedule-import-failed", {
              threadId: imported.threadId,
              taskId: schedule.taskId,
              cause,
            }),
          ),
        );
    },
    { discard: true },
  );
});
