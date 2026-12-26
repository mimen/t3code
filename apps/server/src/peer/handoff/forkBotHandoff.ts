// fork: bots -- packs bot state on handoff, maps older-peer refusals, and disables migrated source schedules.
import type { ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type ForkBotHandoff,
  type ForkBotHandoffRequest,
  type ForkBotHandoffSchedule,
  ForkBotHandoffScheduleSpec,
} from "@t3tools/contracts/forkBotHandoff";
import { ForkBotId } from "@t3tools/contracts/forkBots";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { ScheduledTaskSendMode, ScheduledTaskThreadMode } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTasks from "../../scheduledTasks/ScheduledTaskService.ts";

const decodeScheduleSpec = Schema.decodeUnknownOption(
  Schema.fromJsonString(ForkBotHandoffScheduleSpec),
);
const decodeModelSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));
const decodeThreadMode = Schema.decodeUnknownOption(ScheduledTaskThreadMode);
const decodeSendMode = Schema.decodeUnknownOption(ScheduledTaskSendMode);
const decodeRuntimeMode = Schema.decodeUnknownOption(RuntimeMode);
const decodeInteractionMode = Schema.decodeUnknownOption(ProviderInteractionMode);
const decodeBotId = Schema.decodeUnknownOption(ForkBotId);

const readEnabledNonWebhookSchedules = (
  sqlOpt: Option.Option<SqlClient.SqlClient>,
  schedulerOpt: Option.Option<ScheduledTasks.ScheduledTaskService["Service"]>,
  threadId: ThreadId,
): Effect.Effect<ReadonlyArray<ForkBotHandoffSchedule>> => {
  if (Option.isSome(schedulerOpt)) {
    return schedulerOpt.value.list().pipe(
      Effect.map(({ tasks }) =>
        tasks.flatMap((task): ReadonlyArray<ForkBotHandoffSchedule> => {
          if (!task.enabled || task.threadId !== threadId || task.schedule.type === "webhook") {
            return [];
          }
          return [
            {
              taskId: task.id,
              title: task.title,
              prompt: task.prompt,
              schedule: task.schedule,
              threadMode: task.threadMode ?? "continue",
              sendMode: task.sendMode,
              modelSelection: task.modelSelection,
              runtimeMode: task.runtimeMode,
              interactionMode: task.interactionMode,
              ...(task.gateScript === undefined ? {} : { gateScript: task.gateScript }),
            },
          ];
        }),
      ),
      Effect.orElseSucceed(() => [] as ReadonlyArray<ForkBotHandoffSchedule>),
    );
  }
  if (Option.isNone(sqlOpt)) return Effect.succeed([]);
  return sqlOpt.value<{
    readonly task_id: string;
    readonly title: string;
    readonly prompt: string;
    readonly schedule_json: string;
    readonly thread_mode: string;
    readonly send_mode: string;
    readonly model_selection_json: string;
    readonly runtime_mode: string;
    readonly interaction_mode: string;
    readonly gate_script: string | null;
  }>`
    SELECT task_id, title, prompt, schedule_json, thread_mode, send_mode,
      model_selection_json, runtime_mode, interaction_mode, gate_script
    FROM scheduled_tasks
    WHERE thread_id = ${threadId} AND enabled = 1
    ORDER BY task_id
  `.pipe(
    Effect.map((rows) =>
      rows.flatMap((row): ReadonlyArray<ForkBotHandoffSchedule> => {
        const schedule = Option.getOrUndefined(decodeScheduleSpec(row.schedule_json));
        const modelSelection = Option.getOrUndefined(
          decodeModelSelection(row.model_selection_json),
        );
        const threadMode = Option.getOrUndefined(decodeThreadMode(row.thread_mode));
        const sendMode = Option.getOrUndefined(decodeSendMode(row.send_mode));
        const runtimeMode = Option.getOrUndefined(decodeRuntimeMode(row.runtime_mode));
        const interactionMode = Option.getOrUndefined(decodeInteractionMode(row.interaction_mode));
        if (
          !schedule ||
          !modelSelection ||
          !threadMode ||
          !runtimeMode ||
          !interactionMode ||
          !row.title.trim() ||
          !row.prompt.trim()
        ) {
          return [];
        }
        return [
          {
            taskId: row.task_id as ScheduledTaskId,
            title: row.title as ForkBotHandoffSchedule["title"],
            prompt: row.prompt as ForkBotHandoffSchedule["prompt"],
            schedule,
            threadMode,
            ...(sendMode ? { sendMode } : {}),
            modelSelection,
            runtimeMode,
            interactionMode,
            ...(row.gate_script?.trim()
              ? {
                  gateScript: row.gate_script.trim() as NonNullable<
                    ForkBotHandoffSchedule["gateScript"]
                  >,
                }
              : {}),
          },
        ];
      }),
    ),
    Effect.orElseSucceed(() => [] as ReadonlyArray<ForkBotHandoffSchedule>),
  );
};

export const forkBotHandoffServices = Effect.gen(function* () {
  const sqlOpt = yield* Effect.serviceOption(SqlClient.SqlClient);
  const schedulerOpt = yield* Effect.serviceOption(ScheduledTasks.ScheduledTaskService);

  const pack = Effect.fn("ForkBotHandoff.pack")(function* (
    thread: OrchestrationV2AppThread,
    threads: Pick<ThreadManagement.ThreadManagementService["Service"], "getThreadRecords">,
  ) {
    if (thread.botId == null) return undefined;
    const botId = Option.getOrUndefined(decodeBotId(thread.botId));
    if (botId === undefined) return undefined;
    const records = yield* threads
      .getThreadRecords(thread.id, ["runtimeRequests", "turnItems"], {
        turnItemTypes: ["user_input_request"],
      })
      .pipe(Effect.orElseSucceed(() => ({ runtimeRequests: [], turnItems: [] })));
    const itemsByRequestId = new Map(
      records.turnItems.flatMap((item) =>
        item.type === "user_input_request" && item.status === "waiting" && item.questions.length > 0
          ? [[item.requestId, item] as const]
          : [],
      ),
    );
    const pendingRequests: Array<ForkBotHandoffRequest> = [];
    for (const request of records.runtimeRequests) {
      if (
        request.status !== "pending" ||
        request.kind !== "user_input" ||
        request.responseCapability.type !== "message"
      ) {
        continue;
      }
      const item = itemsByRequestId.get(request.id);
      if (item === undefined) continue;
      pendingRequests.push({
        requestId: request.id,
        createdAt: DateTime.formatIso(request.createdAt),
        questions: item.questions,
        ...(item.forkTalk === undefined ? {} : { forkTalk: item.forkTalk }),
      });
    }
    const schedules = yield* readEnabledNonWebhookSchedules(sqlOpt, schedulerOpt, thread.id);
    const packed: ForkBotHandoff = {
      botId,
      ...(thread.botReport === undefined ? {} : { botReport: thread.botReport }),
      ...(thread.botChatAt === undefined ? {} : { botChatAt: thread.botChatAt }),
      ...(thread.botInbox !== undefined && thread.botInbox.length > 0
        ? { botInbox: thread.botInbox }
        : {}),
      ...(pendingRequests.length > 0 ? { pendingRequests } : {}),
      ...(schedules.length > 0 ? { schedules } : {}),
    };
    return packed;
  });

  const onDeparted = Effect.fn("ForkBotHandoff.onDeparted")(function* (
    threadId: ThreadId,
    forkBot: ForkBotHandoff | undefined,
  ) {
    const schedules = forkBot?.schedules;
    if (!schedules || schedules.length === 0) return;
    if (Option.isSome(schedulerOpt)) {
      yield* Effect.forEach(
        schedules,
        (schedule) =>
          schedulerOpt.value
            .setEnabled({ id: schedule.taskId, enabled: false })
            .pipe(Effect.ignore),
        { discard: true },
      );
      return;
    }
    if (Option.isSome(sqlOpt)) {
      yield* Effect.forEach(
        schedules,
        (schedule) =>
          sqlOpt.value`
            UPDATE scheduled_tasks
            SET enabled = 0, next_run_at = NULL
            WHERE task_id = ${schedule.taskId} AND thread_id = ${threadId}
          `.pipe(Effect.ignore),
        { discard: true },
      );
    }
  });

  return { pack, onDeparted };
});

export const FORK_BOT_OLDER_PEER_REFUSAL =
  "The destination environment needs a newer SproutCode build before it can receive a bot thread.";

export const forkBotImportError = (
  error: OrchestratorMcpFailure,
  refusesArgument: (failure: OrchestratorMcpFailure, name: string) => boolean,
): OrchestratorMcpFailure =>
  refusesArgument(error, "forkBot")
    ? new OrchestratorMcpFailure({ code: "invalid_request", message: FORK_BOT_OLDER_PEER_REFUSAL })
    : error;

export const forkBotContinuationSuffix = (
  forkBot: ForkBotHandoff | undefined,
  rawScheduleNotice: string,
): string => {
  if (!forkBot) return rawScheduleNotice;
  const migratedCount = forkBot.schedules?.length ?? 0;
  const migratedIds = new Set((forkBot.schedules ?? []).map((schedule) => schedule.taskId));
  const remainingWebhookLines = rawScheduleNotice
    .split("\n")
    .filter(
      (line) => line.startsWith("- ") && ![...migratedIds].some((id) => line.includes(`(${id}, `)),
    );
  const parts = [
    `\n\nBot state moved automatically for \`${forkBot.botId}\` (identity, open Inbox items, queued inbox messages${
      migratedCount > 0
        ? `, and ${migratedCount} scheduled ${migratedCount === 1 ? "task" : "tasks"}`
        : ""
    }). Messages sent to the old thread id on the source machine forward here automatically; update fleet registries or sensor scripts when convenient.`,
  ];
  if (remainingWebhookLines.length > 0) {
    parts.push(
      [
        "\n\nWebhook scheduled tasks stay host-specific and were left on the source machine:",
        ...remainingWebhookLines,
      ].join("\n"),
    );
  }
  return parts.join("");
};
