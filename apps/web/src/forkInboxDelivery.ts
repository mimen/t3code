import { forkInboxLink } from "@t3tools/client-runtime/work-log/fork-inbox-links";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import type { TimelineEntry } from "./session-logic";

export { forkInboxPeers } from "@t3tools/client-runtime/work-log/fork-inbox-links";

export function forkInboxDelivery(
  row: OrchestrationV2ProjectedTurnItem,
  ask: OrchestrationV2ProjectedTurnItem,
): TimelineEntry {
  const { answeredAt: createdAt, topic, target } = forkInboxLink(row, ask);
  const id = target + ":delivery";
  return {
    id,
    kind: "work",
    createdAt,
    historyOrdinal: row.item.ordinal,
    entry: { id, createdAt, tone: "info", label: topic },
  };
}
