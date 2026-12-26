import { EnvironmentId, NodeId, RuntimeRequestId, ThreadId, TurnItemId } from "@t3tools/contracts";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import type { ForkInboxBriefingEntry } from "./forkInboxBriefings.ts";
import { type ForkInboxEntry, forkInboxVersionId } from "./forkInboxList.ts";
import {
  forkInboxBriefingOpen,
  forkInboxBriefingRequests,
  forkInboxBriefingStage,
  forkInboxUndoesIn,
} from "./forkInboxRequests.ts";
import { createForkInboxSession } from "./forkInboxSession.ts";

const AT = "2027-01-01T12:00:00.000Z";
const where = { environmentId: EnvironmentId.make("mini"), threadId: ThreadId.make("models") };
const briefing: ForkInboxBriefingEntry = {
  ...where,
  botId: "models",
  id: "mon",
  report: "AI plan usage",
  takeaway: "One plan has slack.",
  attachmentId: "mon-html",
  height: 900,
  at: AT,
  requests: ["GOOG-1", "fork:inbox:spare:0"],
};
const google: ForkInboxEntry = {
  ...where,
  botId: "models",
  key: "fork:inbox:item:google-1",
  itemId: "GOOG-1",
  reported: true,
  type: "question",
  title: "Decide on Google's cheaper plan",
  category: "decision",
  createdAt: AT,
};
const { itemId: _itemId, reported: _reported, ...asked } = google;
const spare: ForkInboxEntry = {
  ...asked,
  key: "fork:inbox:spare:0",
  version: "1",
  title: "Give Gemini the spare work",
};

const read = (
  { key, itemId, version, title }: ForkInboxEntry,
  status: "waiting" | "completed" = "waiting",
) =>
  AsyncResult.success<ForkInboxItemResult>({
    title,
    responseCapability: "message",
    item: {
      id: TurnItemId.make(`item:${key}`),
      threadId: where.threadId,
      runId: null,
      nodeId: NodeId.make(`node:${key}`),
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status,
      title: null,
      startedAt: DateTime.makeUnsafe(AT),
      completedAt: null,
      updatedAt: DateTime.makeUnsafe(AT),
      type: "user_input_request",
      requestId: RuntimeRequestId.make(key),
      questions: [
        {
          id: "decision-1",
          header: "Plan",
          question: "Move it?",
          options: [],
          forkRevision: Number(version ?? 1),
          ...(itemId ? { forkReportItemId: itemId } : {}),
        },
      ],
      responseMode: "message",
    },
  });

it("counts a report's questions as the Inbox does, and closes one here before the server knows", () => {
  const registry = AtomRegistry.make();
  const session = createForkInboxSession({ registry, windowMs: 60_000 });
  const state = () => registry.get(session.stateAtom);
  const submit = (entry: ForkInboxEntry, answer: string) =>
    session.submit({
      kind: "answer",
      label: entry.title,
      closes: [forkInboxVersionId(entry)],
      submitted: { kind: "answer", about: entry, answers: { "decision-1": answer }, at: AT },
      dispatch: async () => ({ type: "sent" }),
    });
  const details = [read(google), read(spare)];
  const shown = (entries: readonly ForkInboxEntry[], reads = details) =>
    forkInboxBriefingRequests(briefing, entries, reads, state()).map((request) =>
      request.state === "closed"
        ? [request.item.questionAnswer?.answers["decision-1"], request.undo]
        : request.state === "open"
          ? [request.entry.title, request.current]
          : request.state,
    );

  const elsewhere = { ...google, threadId: ThreadId.make("other") };
  expect(forkInboxBriefingOpen(briefing, [google, elsewhere, spare])).toBe(2);
  expect(shown([google, spare])).toEqual([
    [google.title, true],
    [spare.title, true],
  ]);

  submit(google, "Keep");
  expect(shown([spare])).toEqual([
    ["Keep", true],
    [spare.title, true],
  ]);
  expect(forkInboxUndoesIn(briefing, state())).toBe(true);
  expect(forkInboxUndoesIn({ ...briefing, requests: ["fork:inbox:spare:0"] }, state())).toBe(false);
  // Both can still be taken back, one after the other.
  submit(spare, "Yes");
  expect(shown([])).toEqual([
    ["Keep", false],
    ["Yes", true],
  ]);
  session.undoLatest();
  expect(shown([spare])).toEqual([
    ["Keep", true],
    [spare.title, true],
  ]);

  // The bot reworded the one that was answered. The new wording was not.
  const reworded = { ...google, key: "fork:inbox:item:google-2" };
  expect(shown([reworded, spare], [read(reworded), read(spare)])[0]).toEqual([google.title, true]);
  // The list is ahead of the content, which must not be answered as if it were the new version.
  expect(shown([reworded, spare])[0]).toEqual([google.title, false]);
  // Closed on the server, whatever the list still says.
  expect(shown([google, spare], [read(google, "completed"), read(spare)])[0]).toEqual([
    undefined,
    false,
  ]);
  session.undoLatest();
});

it("keeps a question its bot has in the report, and says when to read it again", () => {
  const session = { submitted: new Map(), pending: [] };
  const stage = (talk?: ForkInboxEntry["talk"]) => {
    const requests = forkInboxBriefingRequests(
      briefing,
      [talk ? { ...google, talk } : google, spare],
      [read(google), read(spare)],
      session,
    );
    expect(requests.map(({ state }) => state)).toEqual(["open", "open"]);
    return forkInboxBriefingStage(requests);
  };
  expect(stage()).toEqual({ key: "", waits: false });
  // The list hears of it before the question is read again.
  const waiting = stage({ id: "t", waitingSince: AT });
  const back = stage({ id: "t", news: "replied" });
  expect(waiting.waits).toBe(true);
  expect(back.waits).toBe(false);
  expect(back.key).not.toBe(waiting.key);
});
