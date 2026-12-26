// fork: comma-drafts. What Comma's `status` answer means for one card. Pure, so every rule about when a
// card may change by itself is in one place.
import {
  ForkCommaDraftDelivery,
  type ForkCommaDraftMoved,
} from "@t3tools/contracts/forkCommaDrafts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

export type CommaDraftItem = Extract<OrchestrationV2TurnItem, { readonly type: "comma_draft" }>;

const CommaDraftStatus = Schema.Struct({
  key: Schema.String,
  /** `current` can still carry the user's own edits made in Comma; `edited` says so. */
  draft: Schema.Literals(["current", "replaced", "gone"]),
  edited: Schema.optional(Schema.Boolean),
  direct: Schema.Boolean,
  delivery: Schema.NullOr(ForkCommaDraftDelivery),
  mine: Schema.NullOr(Schema.Struct({ at: Schema.Number })),
  theirs: Schema.NullOr(Schema.Struct({ at: Schema.Number, senderName: Schema.String })),
});
export type CommaDraftStatus = typeof CommaDraftStatus.Type;
export const CommaDraftStatuses = Schema.Struct({ items: Schema.Array(CommaDraftStatus) });

export type CardChange =
  | { readonly type: "delivery"; readonly delivery: ForkCommaDraftDelivery }
  | { readonly type: "replaced" }
  | { readonly type: "replied"; readonly at: number }
  | { readonly type: "discarded" }
  | { readonly type: "moved"; readonly moved: ForkCommaDraftMoved | undefined };

/** Comma gives up on a send within minutes. Past this, silence about one means it cannot tell. */
const SENDING_WITHOUT_ANSWER_MS = 10 * 60_000;

export const commaClientKey = (item: CommaDraftItem) => `t3:${item.id}:${item.draftId}`;

export const isConfirmed = (delivery: ForkCommaDraftDelivery | undefined) =>
  delivery?.state === "sent" || delivery?.state === "delivered";

/** A card from before baselines counts from when it was written. */
export const baselineOf = (item: CommaDraftItem) =>
  item.baseline ?? {
    messageId: null,
    at: item.startedAt === null ? item.draftUpdatedAt : DateTime.toEpochMillis(item.startedAt),
  };

export const statusRequest = (item: CommaDraftItem) => ({
  key: item.id,
  conversationId: item.conversationId,
  draftId: item.draftId,
  updatedAt: item.draftUpdatedAt,
  clientKey: commaClientKey(item),
  baseline: baselineOf(item),
});

export function movedOf({
  mine,
  theirs,
}: Pick<CommaDraftStatus, "mine" | "theirs">): ForkCommaDraftMoved | undefined {
  if (theirs !== null && (mine === null || theirs.at > mine.at)) {
    return {
      by: "them",
      at: theirs.at,
      ...(theirs.senderName === "" ? {} : { senderName: theirs.senderName }),
    };
  }
  return mine === null ? undefined : { by: "me", at: mine.at };
}

/** Whether Comma knows more about the send than the card does. An answer about an earlier attempt is stale. */
function isNews(item: CommaDraftItem, next: ForkCommaDraftDelivery) {
  const known = item.draftDelivery;
  if (known === undefined) return item.draftStatus === "open";
  const attempts = (next.attempt ?? 1) - (known.attempt ?? 1);
  if (attempts !== 0) return attempts > 0;
  if (next.state === known.state) return false;
  if (known.state === "delivered") return next.state === "failed";
  return known.state !== "sent" || next.state === "delivered" || next.state === "failed";
}

export function cardChange(
  item: CommaDraftItem,
  status: CommaDraftStatus,
  nowMs: number,
): CardChange | null {
  const { delivery, mine } = status;
  if (delivery !== null && isNews(item, delivery)) return { type: "delivery", delivery };
  if (item.draftStatus === "sent") {
    return delivery === null &&
      item.draftDelivery?.state === "sending" &&
      nowMs - item.draftDelivery.at > SENDING_WITHOUT_ANSWER_MS
      ? { type: "delivery", delivery: { ...item.draftDelivery, state: "unknown", at: nowMs } }
      : null;
  }
  if (item.draftStatus !== "open") return null;
  // Sending took the draft out of Comma, so a failed card has none to lose there.
  const failed = item.draftDelivery?.state === "failed";
  if (!failed && status.draft === "replaced") return { type: "replaced" };
  if (item.baseline !== undefined) {
    const untouched =
      status.direct &&
      !item.forkQuestion?.forkFacts?.replyConversationId &&
      item.kept === undefined &&
      status.edited !== true;
    const answered = mine !== null && (untouched || (!failed && status.draft === "gone"));
    if (answered) return { type: "replied", at: mine.at };
  }
  // A card from before baselines closes too, without a word to its bot about a reply it may be too old to date.
  if (!failed && status.draft === "gone") return { type: "discarded" };
  const moved = movedOf(status);
  return moved?.at === item.moved?.at && moved?.by === item.moved?.by
    ? null
    : { type: "moved", moved };
}
