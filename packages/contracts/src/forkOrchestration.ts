// What the fork adds to orchestrationV2.ts, behind one import there.
import * as Schema from "effect/Schema";

import {
  CommandId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  ForkBotId,
  ForkBotInboxAdd,
  ForkBotInboxMessage,
  ForkBotItemDue,
  ForkBotItemId,
  ForkBotItemSnoozeFields,
  ForkBotLimit,
  ForkBotReply,
  ForkBotReport,
  ForkBotReportInputItems,
  ForkBotResolutions,
} from "./forkBots.ts";
import { ForkBriefingIssue } from "./forkBriefings.ts";
import { ForkCalendar, ForkOffered, ForkOfferTimes } from "./forkCalendar.ts";
import { ForkCommaDraftFields, ForkCommaDraftRecordCommand } from "./forkCommaDrafts.ts";
import {
  ForkInboxAct,
  ForkInboxCommand,
  ForkInboxSnooze,
  ForkInboxWork,
  ForkPreparedAction,
} from "./forkInbox.ts";
import {
  ForkBotUpdateInputs,
  ForkInboxFacts,
  ForkInboxLand,
  ForkInboxLanding,
} from "./forkInboxFacts.ts";
import { ForkInboxTalkFields, ForkInboxTalkSend } from "./forkInboxTalk.ts";
import { OrchestrationV2MessageSender } from "./forkMessageSender.ts";
import { ForkTodayInput } from "./forkToday.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

export { forkHerePrompt, isForkHereCommand } from "./forkBots.ts";

/** What a thread carries for bots, stored and in the shells clients read. */
export const BotThreadFields = {
  botId: Schema.optional(Schema.NullOr(Schema.String)),
  botReport: Schema.optional(Schema.NullOr(ForkBotReport)),
  botReply: Schema.optional(Schema.NullOr(ForkBotReply)),
  botChatAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  botLimit: Schema.optional(Schema.NullOr(ForkBotLimit)),
  /** The bot thread that owns this one and keeps following it. */
  ownerBotThreadId: Schema.optional(Schema.NullOr(ThreadId)),
  /** The other bot threads that own this one, equal to the first. */
  coOwnerBotThreadIds: Schema.optional(Schema.Array(ThreadId)),
};

/** Messages waiting for the bot's next run. Clients never see them. */
export const BotInbox = Schema.optional(Schema.Array(ForkBotInboxMessage));

/** The device a message came from. */
export const Sender = Schema.optional(OrchestrationV2MessageSender);

/** What a dispatched message carries besides the message. */
export const MessageFields = {
  sender: Sender,
  forkInboxTalk: Schema.optional(ForkInboxTalkSend),
  forkBotResolutions: Schema.optional(ForkBotResolutions),
};

/** What an answer to a question carries besides the answers. */
export const AnswerFields = {
  forkRevision: Schema.optional(PositiveInt),
  forkLand: Schema.optional(ForkInboxLand),
  forkOffer: Schema.optional(ForkOfferTimes),
};

export const QuestionFields = {
  forkSnoozedUntil: Schema.optional(Schema.NullOr(IsoDateTime)),
  forkTaskClaim: Schema.optional(Schema.String),
  forkTask: Schema.optional(Schema.Boolean),
  forkPreparedAction: Schema.optional(ForkPreparedAction),
  forkManualAuth: Schema.optional(Schema.Boolean),
  forkSignInInstanceId: Schema.optional(ProviderInstanceId),
  forkReportItemId: Schema.optional(ForkBotItemId),
  forkReportDue: Schema.optional(ForkBotItemDue),
  forkContext: Schema.optional(Schema.String),
  forkFacts: Schema.optional(ForkInboxFacts),
  forkCalendar: Schema.optional(ForkCalendar),
  forkThreadId: Schema.optional(ThreadId),
  forkAuthor: Schema.optional(Schema.Struct({ driver: ProviderDriverKind, at: IsoDateTime })),
  forkRevision: Schema.optional(PositiveInt),
};

/** What an Inbox item adds to the question it asks. */
export const InboxItemFields = {
  forkWork: Schema.optional(ForkInboxWork),
  forkExpired: Schema.optional(Schema.Literal(true)),
  forkLanding: Schema.optional(ForkInboxLanding),
  forkOffered: Schema.optional(ForkOffered),
  ...ForkInboxTalkFields,
  forkReopenedAs: Schema.optional(RuntimeRequestId),
};

export const CommaDraftFields = { ...ForkCommaDraftFields, ...ForkInboxTalkFields };

/** Commands only the server sends itself. */
export const InternalCommands = [ForkInboxCommand, ForkCommaDraftRecordCommand] as const;

/** Commands clients may send. */
export const ClientCommands = [
  Schema.Struct({
    type: Schema.Literal("thread.bot.set"),
    commandId: CommandId,
    threadId: ThreadId,
    botId: Schema.NullOr(ForkBotId),
  }),
  Schema.Struct({
    type: Schema.Literal("thread.bot.report"),
    commandId: CommandId,
    threadId: ThreadId,
    asks: NonNegativeInt,
    owed: Schema.optional(NonNegativeInt),
    status: Schema.String,
    due: Schema.Boolean,
    items: Schema.optional(ForkBotReportInputItems),
    updates: Schema.optional(ForkBotUpdateInputs),
    briefings: Schema.optional(Schema.Array(ForkBriefingIssue)),
    today: Schema.optional(Schema.NullOr(ForkTodayInput)),
    preserveItems: Schema.optional(Schema.Boolean),
    clearItems: Schema.optional(Schema.Boolean),
    session: Schema.optional(TrimmedNonEmptyString),
  }),
  // Snoozes one logged ask until a time, or wakes it.
  Schema.Struct({
    type: Schema.Literal("thread.bot.item.snooze"),
    commandId: CommandId,
    threadId: ThreadId,
    ...ForkBotItemSnoozeFields,
  }),
  // Records the reply to a run the user started on a bot thread.
  Schema.Struct({
    type: Schema.Literal("thread.bot.reply"),
    commandId: CommandId,
    threadId: ThreadId,
    reply: ForkBotReply,
  }),
  // Hands the thread to a bot thread that owns it, or clears the owner.
  Schema.Struct({
    type: Schema.Literal("thread.owner.set"),
    commandId: CommandId,
    threadId: ThreadId,
    ownerBotThreadId: Schema.NullOr(ThreadId),
  }),
  // Adds or removes one owner and leaves the rest.
  Schema.Struct({
    type: Schema.Literal("thread.owner.edit"),
    commandId: CommandId,
    threadId: ThreadId,
    change: Schema.Literals(["add", "remove"]),
    ownerBotThreadId: ThreadId,
  }),
  // Leaves a message for the bot's next run, and drops the ones a run took.
  Schema.Struct({
    type: Schema.Literal("thread.bot.inbox"),
    commandId: CommandId,
    threadId: ThreadId,
    add: Schema.optional(ForkBotInboxAdd),
    delivered: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  }),
  ForkInboxSnooze,
  ForkInboxAct,
] as const;
