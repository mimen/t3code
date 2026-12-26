import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";
import { ForkCommaDraftFields, ForkCommaDraftVersion } from "./forkCommaDrafts.ts";
import { OrchestrationV2UserInputQuestion } from "./orchestrationV2.ts";

/** Every assistant message and `send_to_user` text since the user's last turn or answer, oldest first. */
const BotContext = Schema.Array(Schema.String);

/** One open picker on a bot thread, with what the bot last said before asking it. */
export const ForkBotQuestion = Schema.Struct({
  threadId: ThreadId,
  botId: TrimmedNonEmptyString,
  requestId: RuntimeRequestId,
  createdAt: IsoDateTime,
  questions: Schema.Array(OrchestrationV2UserInputQuestion),
  responseCapability: Schema.Literals(["live", "message", "not_resumable"]),
  context: BotContext,
});
export type ForkBotQuestion = typeof ForkBotQuestion.Type;

/** fork: comma-drafts. One open Comma draft a bot wrote, with what the bot said before it. */
export const ForkBotDraft = Schema.Struct({
  threadId: ThreadId,
  botId: TrimmedNonEmptyString,
  turnItemId: TurnItemId,
  createdAt: IsoDateTime,
  context: BotContext,
  version: Schema.optional(ForkCommaDraftVersion),
  conversationId: ForkCommaDraftFields.conversationId,
  platform: ForkCommaDraftFields.platform,
  recipientName: ForkCommaDraftFields.recipientName,
  recipientAddress: ForkCommaDraftFields.recipientAddress,
  subject: ForkCommaDraftFields.subject,
  text: ForkCommaDraftFields.text,
  attachments: ForkCommaDraftFields.attachments,
  url: ForkCommaDraftFields.url,
  forkSnoozedUntil: ForkCommaDraftFields.forkSnoozedUntil,
  draftDelivery: ForkCommaDraftFields.draftDelivery,
  moved: ForkCommaDraftFields.moved,
});
export type ForkBotDraft = typeof ForkBotDraft.Type;

export class ForkBotQuestionsError extends Schema.TaggedError<ForkBotQuestionsError>()(
  "ForkBotQuestionsError",
  { message: Schema.String },
) {}

// Absent keys on a continuation mean that source has already drained.
const ForkInboxCursor = Schema.Struct({
  questions: Schema.optional(
    Schema.Struct({ createdAt: IsoDateTime, requestId: RuntimeRequestId }),
  ),
  drafts: Schema.optional(Schema.Struct({ ordinal: Schema.Int, turnItemId: TurnItemId })),
  secrets: Schema.optional(ThreadId),
});
export const ForkBotQuestionsInput = Schema.Struct({
  paged: Schema.optional(Schema.Boolean),
  after: Schema.optional(ForkInboxCursor),
});
export type ForkBotQuestionsInput = typeof ForkBotQuestionsInput.Type;

export const ForkBotQuestionsResult = Schema.Struct({
  next: Schema.optional(ForkInboxCursor),
  questions: Schema.Array(ForkBotQuestion),
  // Only the destination travels through the index. Credentials stay on the live call.
  secretThreads: Schema.optional(Schema.Array(ThreadId)),
  secretItems: Schema.optional(
    Schema.Array(Schema.Struct({ threadId: ThreadId, turnItemId: TurnItemId })),
  ),
  // A server from before drafts sends none.
  drafts: Schema.Array(ForkBotDraft).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type ForkBotQuestionsResult = typeof ForkBotQuestionsResult.Type;
