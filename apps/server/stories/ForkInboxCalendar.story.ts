import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, NodeId, type ThreadId, TurnItemId } from "@t3tools/contracts";
import { type ForkInboxCommand, forkInboxRequestId } from "@t3tools/contracts/forkInbox";
import type { OrchestrationV2Command, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import {
  projectTurnItemForDetail,
  projectTurnItemForWire,
} from "../src/orchestration-v2/WireProjection.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import { type CommandBuilder, projectionOf } from "../testkit/story/ThreadCommands.ts";

const story = Story.make({
  name: "fork-inbox-calendar",
  forkBots: true,
  continueThreadsAfterServerUpdate: false,
});
const bot = Thread.ref("scheduler");
const ASK = CommandId.make("ask");
const key = forkInboxRequestId(ASK, 0);
const LA = "America/Los_Angeles";

const does = (
  label: string,
  build: (threadId: ThreadId, commandId: CommandId) => OrchestrationV2Command | ForkInboxCommand,
): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId: bot,
  label,
  build: (ctx, tid) => Effect.succeed(build(tid, ctx.nextCommandId(label)) as never),
});
const record = (label: string, change: ForkInboxCommand["change"], id?: CommandId) =>
  does(label, (threadId, commandId) => ({
    type: "fork.inbox.record",
    commandId: id ?? commandId,
    threadId,
    session: `mcp-test:${threadId}`,
    change,
  }));

const calendar = {
  minutes: 30,
  timeZone: LA,
  readAt: "2040-01-02T09:00:00-08:00",
  from: "2040-01-02",
  to: "2040-01-08",
  events: [
    {
      title: "Dentist with Dr. Vance",
      start: "2040-01-03T10:00:00-08:00",
      end: "2040-01-03T11:00:00-08:00",
    },
  ],
  offers: [
    { start: "2040-01-03T14:00:00-08:00", end: "2040-01-03T17:00:00-08:00", best: true },
    { start: "2040-01-05T09:00:00-08:00", end: "2040-01-05T10:30:00-08:00" },
  ],
};
const asked = {
  title: "Offer Ada times to talk",
  header: "Ada call",
  question: "Which times should I offer Ada?",
  context: "Ada asked for 30 minutes this week.",
  options: [],
  calendar,
};
const opened = [
  ...Story.runningTurn(bot, "Set up a call with Ada"),
  Story.when(
    does("bot", (threadId, commandId) => ({
      type: "thread.bot.set",
      commandId,
      threadId,
      botId: "scheduler",
    })),
  ),
  Story.when(record("ask", { type: "ask", questions: [asked] }, ASK)),
  Story.emit(Provider.turnCompleted(bot)),
];

type Question = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
const item = (check: (item: Question) => void) =>
  Story.projection(bot, (p) => {
    const found = p.turnItems.find((i) => i.type === "user_input_request" && i.requestId === key);
    assert.ok(found?.type === "user_input_request");
    check(found);
  });
const TUESDAY = { start: "2040-01-03T14:00", end: "2040-01-03T16:00" };
const FRIDAY = { start: "2040-01-06T23:00", end: "2040-01-06T24:00" };
const offers = (
  label: string,
  windows: readonly { start: string; end: string }[] = [FRIDAY, TUESDAY],
  { revision = 1, by = "user" as "user" | "agent" } = {},
) =>
  does(label, (threadId, commandId) => ({
    type: "runtime-request.respond",
    commandId,
    threadId,
    requestId: key,
    forkOffer: { revision, windows },
    createdBy: by,
    creationSource: "web",
  }));

it.effect("takes the times once, and the message draft has the item's place", () => {
  const draft: CommandBuilder = {
    _tag: "CommandBuilder",
    threadId: bot,
    label: "draft",
    build: Effect.fn("ForkInboxCalendar.draft")(function* (ctx, threadId) {
      const { runs } = yield* projectionOf(ctx.orchestrator, threadId);
      const run = runs.at(-1)!;
      return {
        type: "comma_draft.record" as const,
        commandId: ctx.nextCommandId("draft"),
        threadId,
        runId: run.id,
        nodeId: NodeId.make(run.rootNodeId!),
        turnItemId: TurnItemId.make("comma-draft:one"),
        conversationId: "ada",
        draftId: "one",
        draftUpdatedAt: 1,
        platform: "gmail" as const,
        recipientName: "Ada",
        recipientAddress: "ada@example.com",
        text: "Tuesday from 2 to 4?",
        attachments: [],
        url: "https://comma.example/c/ada",
        draftStatus: "open",
        forkFollows: key,
      } as never;
    }),
  };
  return story(
    ...opened,
    item((found) => {
      const [question] = found.questions;
      // Apps without the calendar pick from these.
      assert.deepEqual(
        question?.options.map(({ label }) => label),
        ["Tue, Jan 3, 2 to 5 PM", "Thu, Jan 5, 9 to 10:30 AM"],
      );
      assert.isTrue(question?.multiSelect);
      assert.equal(question?.forkFacts?.category, "date");
      assert.equal(question?.forkCalendar?.events[0]?.start, "2040-01-03T10:00");
      // A thread and everyone who reads it get the wording, never the calendar.
      assert.notInclude(JSON.stringify(projectTurnItemForWire(found)), "Vance");
      assert.notInclude(JSON.stringify(projectTurnItemForDetail(found)), "Vance");
    }),
    Story.when(offers("agent", [TUESDAY], { by: "agent" })),
    Story.rejected("OrchestratorDispatchError", /Only the user/),
    Story.when(offers("old", [TUESDAY], { revision: 2 })),
    Story.rejected("OrchestratorDispatchError", /The times changed/),
    Story.when(offers("short", [{ start: "2040-01-03T14:00", end: "2040-01-03T14:15" }])),
    Story.rejected("OrchestratorDispatchError", /at least the 30 minutes/),
    Story.when(offers("outside", [{ start: "2040-02-03T14:00", end: "2040-02-03T15:00" }])),
    Story.rejected("OrchestratorDispatchError", /falls on a day/),
    Story.when(offers("mac")),
    Story.turnStarts(
      bot,
      [
        `[Inbox answer · Ada call · v1 · ${key}]`,
        "Which times should I offer Ada?",
        `Offer these 2 times (${LA}, 30 min):`,
        "- Tue, Jan 3, 2 to 4 PM · 2040-01-03T14:00-08:00 to 2040-01-03T16:00-08:00",
        "- Fri, Jan 6, 11 PM to 12 AM · 2040-01-06T23:00-08:00 to 2040-01-07T00:00-08:00",
        `Nothing was sent. Write the message now, with requestId ${key} on t3_comma_draft so it takes this item's place.`,
      ].join("\n"),
    ),
    item((found) => {
      assert.equal(found.status, "completed");
      assert.equal(found.forkResolvedBy, "user");
      assert.deepEqual(found.forkOffered, { timeZone: LA, windows: [TUESDAY, FRIDAY] });
    }),
    Story.when(offers("phone")),
    Story.rejected("OrchestratorDispatchError", /is resolved/),
    Story.when(draft),
    Story.projection(bot, (p) => {
      const found = p.turnItems.find((i) => i.id === "comma-draft:one");
      assert.ok(found?.type === "comma_draft");
      assert.deepEqual(found.forkTalk, { id: key, messages: [], news: "changed" });
    }),
  );
});

it.effect("rewrites the times on what the user typed, starting from what they changed", () =>
  story(
    ...opened,
    Story.when({
      _tag: "CommandBuilder",
      threadId: bot,
      label: "types",
      build: (_ctx, threadId) =>
        Effect.succeed({
          type: "message.dispatch",
          commandId: CommandId.make("types"),
          threadId,
          messageId: MessageId.make("typed"),
          text: "[Inbox reply · old label]\nnot before noon",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
          forkInboxTalk: { requestId: key, revision: 1, text: "not before noon", times: [TUESDAY] },
        } as never),
    }),
    Story.turnStarts(
      bot,
      `[Inbox reply · Offer Ada times to talk · v1 · ${key} · still open]\nnot before noon\n\n[T3 Code: the user changed the times on the calendar. Start from these:]\nTue, Jan 3, 2 to 4 PM`,
    ),
    // The dentist moved into the first offer, so it is crossed out and another one suggested.
    Story.when(
      record("rewrite", {
        type: "update",
        requestId: key,
        revision: 1,
        replacement: {
          ...asked,
          calendar: {
            ...calendar,
            events: [
              {
                title: "Dentist with Dr. Vance",
                start: "2040-01-03T15:00",
                end: "2040-01-03T16:00",
              },
            ],
            offers: [
              { ...calendar.offers[0]!, best: false, gone: true },
              { start: "2040-01-04T13:00", end: "2040-01-04T15:00", best: true },
            ],
          },
        },
      }),
    ),
    item((found) => {
      assert.equal(found.forkTalk?.news, "changed");
      assert.equal(found.questions[0]?.forkRevision, 2);
      assert.deepEqual(
        found.questions[0]?.options.map(({ label }) => label),
        ["Wed, Jan 4, 1 to 3 PM"],
      );
      assert.isTrue(found.questions[0]?.forkCalendar?.offers[0]?.gone);
      // Only the current version keeps the calendar, however often the bot rewrites it.
      assert.isUndefined(found.forkPriorQuestions?.[0]?.forkCalendar);
    }),
  ),
);

it.effect("keeps the user's events out of the stored tool call that offers the times", () => {
  const call = Thread.ref("calendar-call");
  return story(
    Story.runningTurn(call, "Set up a call with Ada"),
    Story.emit(
      Provider.turnItem(call, {
        id: "ask-user",
        type: "dynamic_tool",
        status: "completed",
        toolName: "mcp__t3-code__t3_ask_user",
        input: { questions: [asked] },
        output: "Asked.",
      }),
    ),
    Story.events(call, (events) => {
      const json = JSON.stringify(events);
      assert.include(json, asked.question);
      assert.notInclude(json, "Dentist with Dr. Vance");
    }),
    Story.projection(call, (p) => {
      const stored = JSON.stringify(p.turnItems.find((found) => found.id === "ask-user"));
      assert.include(stored, asked.question);
      assert.notInclude(stored, "Dentist with Dr. Vance");
    }),
    Story.emit(Provider.turnCompleted(call)),
  );
});
