import type { SecretRequestItem } from "@t3tools/client-runtime/secret-request";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { TurnItemId } from "@t3tools/contracts";

export type ForkCredentialRef = ScopedThreadRef & { readonly turnItemId?: TurnItemId };

export function forkCredentialKey(ref: ForkCredentialRef) {
  return JSON.stringify(["secret", ref.environmentId, ref.threadId, ref.turnItemId]);
}

export type ForkDraftItem = Extract<OrchestrationV2TurnItem, { type: "comma_draft" }>;

export function selectForkPendingCards(projection: ThreadStructure | null) {
  const cards: (SecretRequestItem | ForkDraftItem)[] = [];
  if (!projection) return cards;
  const threadId = projection.thread.id;
  for (const { item, visibility, sourceThreadId } of projection.visibleTurnItems) {
    if (
      visibility === "local" &&
      sourceThreadId === threadId &&
      item.threadId === threadId &&
      ((item.type === "secret_request" &&
        item.secretStatus === "pending" &&
        item.status === "waiting") ||
        (item.type === "comma_draft" && item.draftStatus === "open"))
    )
      cards.push(item);
  }
  return cards;
}
