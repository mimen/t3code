// fork: comma-drafts. A draft an agent placed in Comma (the user's messaging app), shown in the
// thread as a card the user edits and sends from.
import * as Schema from "effect/Schema";

import {
  CommandId,
  IsoDateTime,
  NodeId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";

export const ForkCommaDraftPlatform = Schema.Literals(["imessage", "slack", "gmail"]);
export type ForkCommaDraftPlatform = typeof ForkCommaDraftPlatform.Type;

/** `superseded`: the agent drafted again for this conversation, which replaced this draft in Comma. */
export const ForkCommaDraftStatus = Schema.Literals(["open", "sent", "discarded", "superseded"]);
export type ForkCommaDraftStatus = typeof ForkCommaDraftStatus.Type;

/** The newest message in the conversation when the draft was written. */
export const ForkCommaDraftBaseline = Schema.Struct({
  messageId: Schema.NullOr(Schema.String),
  at: Schema.NullOr(Schema.Number),
});
export type ForkCommaDraftBaseline = typeof ForkCommaDraftBaseline.Type;

/** What Comma knows about the latest send. `unknown`: nobody can tell whether it went out. */
export const ForkCommaDraftDelivery = Schema.Struct({
  state: Schema.Literals(["sending", "sent", "delivered", "failed", "unknown"]),
  at: Schema.Number,
  /** Which send this is about, from 1. */
  attempt: Schema.optional(Schema.Number),
  reason: Schema.optional(Schema.String),
});
export type ForkCommaDraftDelivery = typeof ForkCommaDraftDelivery.Type;

/** The newest message written after the draft was. */
export const ForkCommaDraftMoved = Schema.Struct({
  by: Schema.Literals(["me", "them"]),
  at: Schema.Number,
  senderName: Schema.optional(Schema.String),
});
export type ForkCommaDraftMoved = typeof ForkCommaDraftMoved.Type;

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
  forkContext: Schema.optional(Schema.String),
  /** What the message is for, as the Inbox lists it. Never sent. */
  forkTitle: Schema.optional(Schema.String),
  /** The answered Inbox request it carries out, whose place it takes. */
  forkFollows: Schema.optional(RuntimeRequestId),
  subject: Schema.optional(Schema.String),
  text: Schema.String,
  attachments: Schema.Array(Schema.String),
  /** Opens the conversation in Comma. */
  url: Schema.String,
  draftStatus: ForkCommaDraftStatus,
  forkSnoozedUntil: Schema.optional(Schema.NullOr(IsoDateTime)),
  /** The user thread that took this draft over from the Inbox, while that thread stays open. */
  forkThreadId: Schema.optional(ThreadId),
  // Installed phone apps reject a new `draftStatus`, so everything finer is an optional field they ignore.
  /** Absent on a card from before Comma reported it; nothing closes such a card for the user. */
  baseline: Schema.optional(ForkCommaDraftBaseline),
  /** Absent when Comma cannot report delivery. `failed` only on an open card, the rest on a sent one. */
  draftDelivery: Schema.optional(ForkCommaDraftDelivery),
  moved: Schema.optional(ForkCommaDraftMoved),
  /** The user changed the text or reopened the card, so a reply elsewhere no longer closes it. */
  kept: Schema.optional(Schema.Literals(["edited", "reopened"])),
  /** When the user replied from another app, on a card that reply closed. */
  repliedAt: Schema.optional(Schema.Number),
  /** The agent has been told that the send failed. */
  failureTold: Schema.optional(Schema.Boolean),
  /** An app that cannot show `moved` was refused a send over the message at this time. */
  refusedAt: Schema.optional(Schema.Number),
  /** Start or queue one run on the owning thread once this draft is confirmed sent. */
  wakeOnSend: Schema.optional(Schema.Boolean),
} as const;

export type ForkCommaDraftState =
  | "open"
  | "failed"
  | "sending"
  | "sent"
  | "delivered"
  | "unknown"
  | "replied"
  | "replaced"
  | "discarded";

/** What a card is, from its stored status and the fields that refine it. */
export function forkCommaDraftState(card: {
  readonly draftStatus: ForkCommaDraftStatus;
  readonly draftDelivery?: ForkCommaDraftDelivery | undefined;
  readonly repliedAt?: number | undefined;
}): ForkCommaDraftState {
  switch (card.draftStatus) {
    case "open":
      return card.draftDelivery?.state === "failed" ? "failed" : "open";
    case "sent":
      return card.draftDelivery?.state ?? "sent";
    case "superseded":
      return "replaced";
    case "discarded":
      return card.repliedAt === undefined ? "discarded" : "replied";
  }
}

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
    /** `moved.at` as the card showed it, or null for no such line. Absent from apps that cannot show it. */
    seenMovedAt: Schema.optional(Schema.NullOr(Schema.Number)),
  }),
  Schema.Struct({ type: Schema.Literal("discard") }),
  Schema.Struct({ type: Schema.Literal("restore") }),
  Schema.Struct({ type: Schema.Literal("snooze"), snoozedUntil: Schema.NullOr(IsoDateTime) }),
]);
export type ForkCommaDraftAction = typeof ForkCommaDraftAction.Type;

export const ForkCommaDraftVersion = Schema.Struct({
  draftId: ForkCommaDraftFields.draftId,
  draftUpdatedAt: ForkCommaDraftFields.draftUpdatedAt,
});
export type ForkCommaDraftVersion = typeof ForkCommaDraftVersion.Type;

export const ForkCommaDraftHistoryInput = Schema.Struct({
  expected: ForkCommaDraftVersion,
  threadId: ThreadId,
  turnItemId: TurnItemId,
  cursor: Schema.optional(TrimmedNonEmptyString),
});
export type ForkCommaDraftHistoryInput = typeof ForkCommaDraftHistoryInput.Type;

export const ForkCommaDraftMessage = Schema.Struct({
  id: TrimmedNonEmptyString,
  text: Schema.String,
  sender: Schema.String,
  isFromMe: Schema.Boolean,
  sentAt: Schema.Number,
  attachments: Schema.Array(Schema.String),
});
export type ForkCommaDraftMessage = typeof ForkCommaDraftMessage.Type;

export const ForkCommaDraftHistoryResult = Schema.Struct({
  messages: Schema.Array(ForkCommaDraftMessage),
  nextCursor: Schema.optional(TrimmedNonEmptyString),
});
export type ForkCommaDraftHistoryResult = typeof ForkCommaDraftHistoryResult.Type;

export const ForkCommaDraftActInput = Schema.Struct({
  // Decode older clients so the service can reject their unversioned actions without disconnecting them.
  expected: Schema.optional(ForkCommaDraftVersion),
  threadId: ThreadId,
  turnItemId: TurnItemId,
  action: ForkCommaDraftAction,
});
export type ForkCommaDraftActInput = typeof ForkCommaDraftActInput.Type;

/**
 * `changed`: the displayed version is stale or absent, or with `moved`, the conversation moved on and
 * the card now says so. No action was applied.
 */
export const ForkCommaDraftActResult = Schema.Struct({
  moved: Schema.optional(ForkCommaDraftMoved),
  savedVersion: Schema.optional(ForkCommaDraftVersion),
  outcome: Schema.Literals([
    "saved",
    "sent",
    "discarded",
    "restored",
    "snoozed",
    "changed",
    "gone",
  ]),
});
export type ForkCommaDraftActResult = typeof ForkCommaDraftActResult.Type;

const FORK_COMMA_DRAFT_FAILURE_MESSAGES = {
  not_found: "This draft no longer exists.",
  not_open: "This draft was already sent or discarded.",
  not_configured: "Comma is not set up on this machine.",
  user_draft: "This conversation has a draft you wrote in Comma.",
  agent_draft: "Another bot already has a pending draft on this conversation in Comma.",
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
