// fork: comma-drafts. A draft an agent placed in Comma (the user's messaging app), shown in the
// thread as a card the user edits and sends from.
import * as Schema from "effect/Schema";

import {
  CommandId,
  NodeId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";

export const ForkCommaDraftPlatform = Schema.Literals(["imessage", "slack", "gmail"]);
export type ForkCommaDraftPlatform = typeof ForkCommaDraftPlatform.Type;

/** `superseded`: the agent drafted again for this conversation, which replaced this draft in Comma. */
export const ForkCommaDraftStatus = Schema.Literals(["open", "sent", "discarded", "superseded"]);
export type ForkCommaDraftStatus = typeof ForkCommaDraftStatus.Type;

export const ForkCommaDraftFields = {
  type: Schema.Literal("comma_draft"),
  conversationId: TrimmedNonEmptyString,
  draftId: TrimmedNonEmptyString,
  /** Comma's `updatedAt` for the draft text the card shows, so a send can tell an edit made in Comma. */
  draftUpdatedAt: Schema.Number,
  platform: ForkCommaDraftPlatform,
  recipientName: Schema.String,
  /** Display-ready: a formatted phone number, an email address, or a Slack handle. */
  recipientAddress: Schema.String,
  subject: Schema.optional(Schema.String),
  text: Schema.String,
  attachments: Schema.Array(Schema.String),
  /** Opens the conversation in Comma. */
  url: Schema.String,
  draftStatus: ForkCommaDraftStatus,
} as const;

export const ForkCommaDraftRecordCommand = Schema.Struct({
  ...ForkCommaDraftFields,
  type: Schema.Literal("comma_draft.record"),
  commandId: CommandId,
  threadId: ThreadId,
  runId: RunId,
  nodeId: NodeId,
  turnItemId: TurnItemId,
});

export const ForkCommaDraftAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("save"), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("send"),
    text: Schema.String,
    subject: Schema.optional(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("discard") }),
  Schema.Struct({ type: Schema.Literal("restore") }),
]);
export type ForkCommaDraftAction = typeof ForkCommaDraftAction.Type;

export const ForkCommaDraftActInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  action: ForkCommaDraftAction,
});
export type ForkCommaDraftActInput = typeof ForkCommaDraftActInput.Type;

/** `changed`: edited in Comma since the card loaded; the card now shows that text and sent nothing. */
export const ForkCommaDraftActResult = Schema.Struct({
  outcome: Schema.Literals(["saved", "sent", "discarded", "restored", "changed", "gone"]),
});
export type ForkCommaDraftActResult = typeof ForkCommaDraftActResult.Type;

const FORK_COMMA_DRAFT_FAILURE_MESSAGES = {
  not_found: "This draft no longer exists.",
  not_open: "This draft was already sent or discarded.",
  not_configured: "Comma is not set up on this machine.",
  user_draft: "This conversation has a draft you wrote in Comma.",
  comma_failed: "Comma did not accept the change.",
} as const;

export class ForkCommaDraftError extends Schema.TaggedError<ForkCommaDraftError>()(
  "ForkCommaDraftError",
  {
    reason: Schema.Literals(
      Object.keys(FORK_COMMA_DRAFT_FAILURE_MESSAGES) as Array<
        keyof typeof FORK_COMMA_DRAFT_FAILURE_MESSAGES
      >,
    ),
    detail: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    const base = FORK_COMMA_DRAFT_FAILURE_MESSAGES[this.reason];
    return this.detail === undefined ? base : `${base} ${this.detail}`;
  }
}
