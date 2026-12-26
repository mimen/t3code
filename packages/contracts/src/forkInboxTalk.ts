import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  MessageId,
  PositiveInt,
  RunId,
  RuntimeRequestId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ChatAttachment } from "./chatAttachment.ts";
import { ForkTimeWindow } from "./forkCalendar.ts";
import { ForkBotItemId } from "./forkBots.ts";

/**
 * Fork: the back and forth about one Inbox item, kept on the item. Typing never settles an item. The
 * bot settles it, rewrites it or answers, and until then the item is with the bot.
 */

export const ForkInboxTalkMessage = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** `user`, `bot` or `t3`. Open, like every field a later version may add a value to. */
  from: TrimmedNonEmptyString,
  text: Schema.String,
  at: IsoDateTime,
  /** The version of the item this was written about, or for a bot, the one it left. */
  revision: PositiveInt,
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  /** From T3, why the bot did not finish: `stopped`, `failed` or `limited`. */
  note: Schema.optional(TrimmedNonEmptyString),
});
export type ForkInboxTalkMessage = typeof ForkInboxTalkMessage.Type;

/** A message draft as it read before its bot replaced it. */
export const ForkInboxDraftVersion = Schema.Struct({
  draftId: TrimmedNonEmptyString,
  text: Schema.String,
  subject: Schema.optional(Schema.String),
  context: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  at: IsoDateTime,
});
export type ForkInboxDraftVersion = typeof ForkInboxDraftVersion.Type;

export const ForkInboxTalk = Schema.Struct({
  /** The same for the life of the item. A replaced draft is a new card with the same talk. */
  id: TrimmedNonEmptyString,
  messages: Schema.Array(ForkInboxTalkMessage),
  /** The user's message the bot has said nothing about yet. */
  awaiting: Schema.optional(MessageId),
  /** The item is with the bot since then, out of the list. */
  waitingSince: Schema.optional(IsoDateTime),
  /** What it came back with, until the user opens it: `changed`, `replied` or `unfinished`. */
  news: Schema.optional(TrimmedNonEmptyString),
  drafts: Schema.optional(Schema.Array(ForkInboxDraftVersion)),
});
export type ForkInboxTalk = typeof ForkInboxTalk.Type;

/** What any item that can be talked about carries. */
export const ForkInboxTalkFields = {
  forkTalk: Schema.optional(ForkInboxTalk),
  /** How its bot understood the words that settled it, in one sentence. */
  forkSettledAs: Schema.optional(Schema.String),
};

/** Sent with the message it describes, so the item and the message change in one commit. */
export const ForkInboxTalkSend = Schema.Struct({
  requestId: RuntimeRequestId,
  /** The bot's own id for a reported item, which finds it after its wording changed. */
  itemId: Schema.optional(ForkBotItemId),
  /** The version on screen. */
  revision: Schema.optional(PositiveInt),
  /** What the user typed. The message's own text also says what it is about, for older servers. */
  text: Schema.String,
  /** The draft as the user has edited it, where Comma does not have the edit yet. */
  draftText: Schema.optional(Schema.String),
  /** The times as the user has changed them on the calendar, which its bot has not seen. */
  times: Schema.optional(Schema.Array(ForkTimeWindow)),
  /** Takes back a settlement the bot read out of the user's words. */
  undo: Schema.optional(Schema.Literal(true)),
});
export type ForkInboxTalkSend = typeof ForkInboxTalkSend.Type;

/** The run a waiting item is with, read when the item is. */
export const ForkInboxTalkRun = Schema.Struct({
  runId: RunId,
  /** False while the message waits behind other work of the bot. */
  started: Schema.Boolean,
  /** The bot's own words for the step it is on, when it gave any. */
  step: Schema.optional(Schema.String),
});
export type ForkInboxTalkRun = typeof ForkInboxTalkRun.Type;
