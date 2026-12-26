// fork: bots -- wire payload for moving a bot thread with its identity, inbox, requests, and schedules.
import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  RuntimeRequestId,
  ScheduledTaskId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ForkBotId, ForkBotInboxMessage, ForkBotReport } from "./forkBots.ts";
import { ForkInboxTalk } from "./forkInboxTalk.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2UserInputQuestion } from "./orchestrationV2.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";
import { ScheduledTaskSendMode, ScheduledTaskThreadMode } from "./scheduledTask.ts";

/** One open message-mode Inbox question carried across a bot handoff. */
export const ForkBotHandoffRequest = Schema.Struct({
  requestId: RuntimeRequestId,
  createdAt: IsoDateTime,
  questions: Schema.Array(OrchestrationV2UserInputQuestion).check(Schema.isMinLength(1)),
  forkTalk: Schema.optional(ForkInboxTalk),
});
export type ForkBotHandoffRequest = typeof ForkBotHandoffRequest.Type;

/** Non-webhook schedules move with their bot thread; webhook tokens stay host-specific. */
export const ForkBotHandoffScheduleSpec = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("interval"),
    everyMs: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    type: Schema.Literal("fixed_time"),
    timeOfDay: TrimmedNonEmptyString.check(Schema.isPattern(/^([01]?\d|2[0-3]):([0-5]\d)$/)),
    weekdays: Schema.optional(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("once"),
    runAt: TrimmedNonEmptyString,
  }),
]);
export type ForkBotHandoffScheduleSpec = typeof ForkBotHandoffScheduleSpec.Type;

export const ForkBotHandoffSchedule = Schema.Struct({
  taskId: ScheduledTaskId,
  title: TrimmedNonEmptyString,
  prompt: TrimmedNonEmptyString,
  schedule: ForkBotHandoffScheduleSpec,
  threadMode: ScheduledTaskThreadMode,
  sendMode: Schema.optional(ScheduledTaskSendMode),
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  gateScript: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type ForkBotHandoffSchedule = typeof ForkBotHandoffSchedule.Type;

export const ForkBotHandoff = Schema.Struct({
  botId: ForkBotId,
  botReport: Schema.optional(Schema.NullOr(ForkBotReport)),
  botChatAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  botInbox: Schema.optional(Schema.Array(ForkBotInboxMessage)),
  pendingRequests: Schema.optional(Schema.Array(ForkBotHandoffRequest)),
  schedules: Schema.optional(Schema.Array(ForkBotHandoffSchedule)),
});
export type ForkBotHandoff = typeof ForkBotHandoff.Type;
