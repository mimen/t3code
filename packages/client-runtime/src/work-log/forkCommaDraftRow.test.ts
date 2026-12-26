import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import {
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { buildThreadFeed, deriveThreadFeedPresentation } from "./threadFeed.ts";

const threadId = ThreadId.make("thread-1");
const at = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");

const row = (id: string, position: number, item: object): OrchestrationV2ProjectedTurnItem => ({
  position,
  visibility: "local",
  sourceThreadId: threadId,
  sourceItemId: TurnItemId.make(id),
  item: {
    id: TurnItemId.make(id),
    threadId,
    runId: RunId.make("run-1"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: position,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    ...item,
  } as unknown as OrchestrationV2TurnItem,
});
const command = (id: string, position: number) =>
  row(id, position, { type: "command_execution", input: "ls", output: "", exitCode: 0 });

it("keeps a drafted message out of the folded work, named by who it is for", () => {
  const feed = deriveThreadFeedPresentation(
    buildThreadFeed([
      command("before", 1),
      row("draft", 2, {
        type: "comma_draft",
        conversationId: "conversation",
        draftId: "draft",
        draftUpdatedAt: 1,
        platform: "imessage",
        recipientName: "Sam Rivera",
        recipientAddress: "",
        text: "Soundcheck is at 4",
        attachments: [],
        url: "https://comma.test",
        draftStatus: "open",
      }),
      command("after", 3),
    ]),
    null,
    new Set(),
  );
  const groups = feed.flatMap((entry) => (entry.type === "activity-group" ? [entry] : []));
  const card = groups.find((group) =>
    group.activities.some((activity) => activity.projectedItem.item.type === "comma_draft"),
  );
  // Alone in its group: beside other work it would be folded into "3 steps".
  expect(card?.activities).toHaveLength(1);
  expect(card?.activities[0]).toMatchObject({
    summary: "Draft to Sam Rivera",
    detail: "Soundcheck is at 4",
  });
});
