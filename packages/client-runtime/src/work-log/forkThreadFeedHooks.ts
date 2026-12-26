// What threadFeed.ts calls for the fork, behind one import there.
import type { OrchestrationV2ProjectedTurnItem, OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { M } from "gt-i18n";

import { forkInboxDetail, forkInboxLink, forkInboxWorkDetail } from "./forkInboxLinks.ts";
import { isForkQuestionItem } from "./forkQuestionPassages.ts";
import type { ThreadFeedActivity } from "./threadFeed.ts";
import { getQuestionAnswerHistory } from "./userInput.ts";

export { forkInboxAnswerVisibleOnCard } from "@t3tools/contracts/forkInbox";
export { forkInboxLink, forkInboxPeers } from "./forkInboxLinks.ts";
export { threadFeedActivityId } from "./forkThreadFeed.ts";

/** Cards that stay in view while the work around them folds. */
export const isForkProminentItem = (item: OrchestrationV2TurnItem) =>
  isForkQuestionItem(item) || item.type === "comma_draft";

/** An Inbox decision as copied text: what was asked, the files sent back, and the work it led to. */
export const copiedDecision = (item: OrchestrationV2TurnItem, resolve: M) => {
  const decision = forkInboxDetail(item, resolve, "copy");
  if (!decision || item.type !== "user_input_request") return undefined;
  const files =
    item.questionAnswer &&
    getQuestionAnswerHistory(item.questionAnswer, item.questions, resolve).entries.flatMap(
      (entry) => entry.attachments.map((file) => file.name),
    );
  return [decision, ...(files ?? []), forkInboxWorkDetail(item)].filter(Boolean).join("\n\n");
};

/** Everything the phones' jump pill points to. Undefined leaves the entry to T3's own rule. */
export const matchesSource = (activity: ThreadFeedActivity | undefined, sourceId: string) => {
  const item = activity?.projectedItem.item;
  if (activity?.forkWorkSourceId === sourceId) return true;
  if (activity?.forkLink?.delivery) return item?.id === sourceId;
  return item &&
    (isForkQuestionItem(item) || item.type === "comma_draft" || item.type === "secret_request")
    ? item.id === sourceId
    : undefined;
};

/** A row and its Inbox peer link to each other, so neither folds away. */
export const peerEntry = (
  activity: ThreadFeedActivity,
  row: OrchestrationV2ProjectedTurnItem,
  peer: OrchestrationV2ProjectedTurnItem,
) => ({
  type: "activity" as const,
  id: activity.id,
  createdAt: activity.createdAt,
  runId: row.item.runId,
  activity: {
    ...activity,
    prominent: true,
    ...(row.item.type === "user_input_request" || row.item.type === "user_message"
      ? { forkLink: forkInboxLink(row, peer) }
      : { forkWorkSourceId: row.item.id }),
  },
});
