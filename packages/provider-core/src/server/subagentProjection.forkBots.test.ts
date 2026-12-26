import type { NodeId, ThreadId } from "@t3tools/contracts";
import type { OrchestrationV2AppThread } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeSubagentChildThread } from "./subagentProjection.ts";

describe("makeSubagentChildThread (fork: bots)", () => {
  it("does not inherit the parent's bot or bot state", () => {
    const parentThread = {
      id: "parent" as ThreadId,
      botId: "chief-of-staff",
      botReport: {
        status: "ok",
        asks: 0,
        owed: 0,
        due: false,
        reportedAt: "2026-12-16T00:00:00.000Z",
      },
      botReply: { runId: "run:1", messageId: "msg:1", completedAt: "2026-12-16T00:00:00.000Z" },
      ownerBotThreadId: "owner" as ThreadId,
      botInbox: [{ messageId: "msg:inbox", text: "hi", sentAt: "2026-12-16T00:00:00.000Z" }],
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "parent" },
    } as unknown as OrchestrationV2AppThread;

    const child = makeSubagentChildThread({
      parentThread,
      childThreadId: "child" as ThreadId,
      parentNodeId: "node" as NodeId,
      activeProviderThreadId: null,
      providerInstanceId: parentThread.providerInstanceId,
      modelSelection: parentThread.modelSelection,
      title: "Child",
      now: DateTime.makeUnsafe(0),
      createdBy: parentThread.createdBy,
      creationSource: parentThread.creationSource,
    });

    expect(child.botId).toBeNull();
    expect(child.botReport).toBeUndefined();
    expect(child.botReply).toBeUndefined();
    expect(child.ownerBotThreadId).toBeUndefined();
    expect(child.botInbox).toBeUndefined();
  });
});
