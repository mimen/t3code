// What the fork adds to the thread feed's public names.
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";

import type { ThreadFeedActivity } from "./threadFeed.ts";

export { forkInboxAuthor, forkInboxDetail } from "./forkInboxLinks.ts";
export * from "./forkQuestionPassages.ts";

export function isCommaDraftActivityGroup(entry: {
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
}): boolean {
  return (
    entry.activities.length === 1 && entry.activities[0]?.projectedItem.item.type === "comma_draft"
  );
}

/** Search identifies the source item, while native lists key the projected row. */
export function threadFeedActivityId(row: OrchestrationV2ProjectedTurnItem) {
  return `${row.visibility}:${row.sourceThreadId}:${row.sourceItemId}`;
}
