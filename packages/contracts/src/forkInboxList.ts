import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ForkBotItemId } from "./forkBots.ts";
import { ForkTodayRow } from "./forkToday.ts";
import { ForkBriefing } from "./forkBriefings.ts";
import { ForkBotItemDue, ForkBotUpdate, ForkInboxFactFields } from "./forkInboxFacts.ts";
import { ForkInboxTalkRun } from "./forkInboxTalk.ts";
import { OrchestrationV2TurnItem } from "./orchestrationV2.ts";

const RowFields = {
  /** The request, or the turn item of a draft or secret. Each version of a reported item has its own. */
  key: TrimmedNonEmptyString,
  threadId: ThreadId,
  botId: TrimmedNonEmptyString,
  /** `question`, `draft` or `secret`. Open, so an older client can skip a type it cannot show. */
  type: TrimmedNonEmptyString,
  /** Changes with what the entry says, so a client that closed one version still shows the next. */
  version: Schema.optional(Schema.String),
  title: TrimmedNonEmptyString,
  category: TrimmedNonEmptyString,
  /** The app a draft goes out through. */
  via: Schema.optional(TrimmedNonEmptyString),
};

/** One line of the Inbox: what a list needs to order, fold and draw it, and nothing to answer it. */
export const ForkInboxRow = Schema.Struct({
  ...RowFields,
  /** The bot's own id for it, the same across versions and once a reported item is asked. */
  itemId: Schema.optional(ForkBotItemId),
  /** Still only in the bot's report, where it is snoozed by `itemId`. */
  reported: Schema.optional(Schema.Literal(true)),
  due: Schema.optional(ForkBotItemDue),
  waiting: ForkInboxFactFields.waiting,
  quick: Schema.optional(Schema.Literal(true)),
  createdAt: IsoDateTime,
  snoozedUntil: Schema.optional(IsoDateTime),
  /** The thread the user took it into, while that thread is open. */
  startedThreadId: Schema.optional(ThreadId),
  /** Its back and forth: the id that stays when a draft is replaced, and where it stands. */
  talk: Schema.optional(
    Schema.Struct({
      id: TrimmedNonEmptyString,
      waitingSince: Schema.optional(IsoDateTime),
      news: Schema.optional(TrimmedNonEmptyString),
    }),
  ),
});
export type ForkInboxRow = typeof ForkInboxRow.Type;

export const ForkInboxUpdateRow = Schema.Struct({
  ...ForkBotUpdate.fields,
  threadId: ThreadId,
  botId: TrimmedNonEmptyString,
});
export type ForkInboxUpdateRow = typeof ForkInboxUpdateRow.Type;

export const ForkInboxBriefingRow = Schema.Struct({
  ...ForkBriefing.fields,
  threadId: ThreadId,
  botId: TrimmedNonEmptyString,
});
export type ForkInboxBriefingRow = typeof ForkInboxBriefingRow.Type;

export const ForkInboxListResult = Schema.Struct({
  today: Schema.optional(ForkTodayRow),
  rows: Schema.Array(ForkInboxRow),
  updates: Schema.Array(ForkInboxUpdateRow),
  /** Unread only. Absent from a server without them. */
  briefings: Schema.optional(Schema.Array(ForkInboxBriefingRow)),
  /** Open entries past the size limit, which the list has to admit to. */
  more: NonNegativeInt,
});
export type ForkInboxListResult = typeof ForkInboxListResult.Type;

/** How a closed entry ended. Open, for the same reason as `type`. */
export const ForkInboxHistoryRow = Schema.Struct({
  ...RowFields,
  outcome: TrimmedNonEmptyString,
  answer: Schema.optional(Schema.String),
  closedAt: IsoDateTime,
});
export type ForkInboxHistoryRow = typeof ForkInboxHistoryRow.Type;

export const ForkInboxHistoryResult = Schema.Struct({
  rows: Schema.Array(ForkInboxHistoryRow),
  /** The latest issue of each series the user is done with, the way back to its past issues. */
  briefings: Schema.optional(Schema.Array(ForkInboxBriefingRow)),
});
export type ForkInboxHistoryResult = typeof ForkInboxHistoryResult.Type;

export const ForkInboxBriefingsInput = Schema.Struct({ threadId: ThreadId });

/** One bot's past briefings, newest first. */
export const ForkInboxBriefingsResult = Schema.Struct({
  briefings: Schema.Array(ForkInboxBriefingRow),
});
export type ForkInboxBriefingsResult = typeof ForkInboxBriefingsResult.Type;

/** `key` is a row's key, or an id a briefing names, which reads the latest version of it. */
export const ForkInboxItemInput = Schema.Struct({ threadId: ThreadId, key: TrimmedNonEmptyString });

/** Everything one entry shows once opened, or null when no such version exists any more. */
export const ForkInboxItemResult = Schema.Struct({
  item: Schema.NullOr(OrchestrationV2TurnItem),
  /** `live`, `message` or `not_resumable`; absent on a draft or secret. */
  responseCapability: Schema.optional(Schema.Literals(["live", "message", "not_resumable"])),
  /** What the bot said before a question that carries no context of its own. */
  context: Schema.optional(Schema.Array(Schema.String)),
  /** The run a waiting item is with. */
  talkRun: Schema.optional(ForkInboxTalkRun),
  /** This server keeps the exchange. Without it, typing answers the question, as it always did. */
  talks: Schema.optional(Schema.Literal(true)),
  /** A question's title as the list words it, for one that is no longer in the list. */
  title: Schema.optional(TrimmedNonEmptyString),
  /** The newest briefing that names a question, unread or past. */
  briefing: Schema.optional(ForkInboxBriefingRow),
});
export type ForkInboxItemResult = typeof ForkInboxItemResult.Type;

export class ForkInboxReadError extends Schema.TaggedError<ForkInboxReadError>()(
  "ForkInboxReadError",
  { message: Schema.String },
) {}
