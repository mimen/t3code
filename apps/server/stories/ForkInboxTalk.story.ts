import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  NodeId,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import {
  type ForkInboxCommand,
  forkInboxItemRequestId,
  forkInboxRequestId,
} from "@t3tools/contracts/forkInbox";
import type { ForkInboxLand } from "@t3tools/contracts/forkInboxFacts";
import { forkPullRequestEnding } from "@t3tools/contracts/forkInboxPullRequest";
import type { OrchestrationV2Command, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { LandingHeadChecked } from "../src/orchestration-v2/ForkInboxLanding.ts";
import { recentInboxAnswers } from "../src/orchestration-v2/ForkInboxDecisions.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import { type CommandBuilder, projectionOf } from "../testkit/story/ThreadCommands.ts";

const story = Story.make({
  name: "fork-inbox-talk",
  forkBots: true,
  continueThreadsAfterServerUpdate: false,
});
const continuing = Story.make({
  name: "fork-inbox-talk-continues",
  forkBots: true,
  continueThreadsAfterServerUpdate: true,
});

const bot = Thread.ref("talk-bot");
/** A steer is stored as read once the provider takes it, so the server has nothing new to store. */
const steerRead = Provider.noWait(Provider.steerUpdated(bot, { status: "completed" }));
const ASK = CommandId.make("ask");
const key = forkInboxRequestId(ASK, 0);
const asked = {
  title: "Reply to Baptiste",
  header: "Baptiste",
  question: "Does this reply to Baptiste read right?",
  context: "He asked about March 20.",
  options: [
    { label: "Yes", description: "Use it" },
    { label: "No", description: "Write another" },
  ],
};

const does = (
  label: string,
  build: (threadId: ThreadId, commandId: CommandId) => OrchestrationV2Command | ForkInboxCommand,
): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId: bot,
  label,
  build: (ctx, tid) => Effect.succeed(build(tid, ctx.nextCommandId(label)) as never),
});
const becomesBot = does("bot", (threadId, commandId) => ({
  type: "thread.bot.set",
  commandId,
  threadId,
  botId: "artist-relations",
}));
const record = (label: string, change: ForkInboxCommand["change"], id?: CommandId) =>
  does(label, (threadId, commandId) => ({
    type: "fork.inbox.record",
    commandId: id ?? commandId,
    threadId,
    session: `mcp-test:${threadId}`,
    change,
  }));
const ask = record("ask", { type: "ask", questions: [asked] }, ASK);
const update = (
  label: string,
  change: Omit<Extract<ForkInboxCommand["change"], { type: "update" }>, "type" | "requestId">,
  requestId: RuntimeRequestId = key,
) => record(label, { type: "update", requestId, ...change });
/** What a client sends for typed words: one message, with the item it is about. */
const types = (
  id: string,
  text: string,
  about: {
    revision?: number;
    requestId?: RuntimeRequestId;
    itemId?: string;
    draftText?: string;
    undo?: true;
  } = {},
  queued = false,
): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId: bot,
  label: `types ${id}`,
  build: Effect.fn("ForkInboxTalk.types")(function* (ctx, threadId) {
    const { runs } = yield* projectionOf(ctx.orchestrator, threadId);
    const run = runs.find(({ status }) => status === "running");
    return {
      type: "message.dispatch" as const,
      commandId: CommandId.make(`types:${id}`),
      threadId,
      messageId: MessageId.make(`typed:${id}`),
      text: `[Inbox reply · old label]\n${text}`,
      attachments: [],
      dispatchMode: queued
        ? { type: "queue_after_active" as const }
        : run
          ? { type: "steer_active" as const, targetRunId: run.id }
          : { type: "start_immediately" as const },
      createdBy: "user" as const,
      creationSource: "web" as const,
      forkInboxTalk: { requestId: key, revision: 1, text, ...about },
    };
  }),
});
const act = (label: string, type: "seen" | "return") =>
  does(label, (threadId, commandId) => ({
    type: "fork.inbox.act",
    commandId,
    threadId,
    change: { type, requestId: key },
  }));

type Question = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
const item = (check: (item: Question, status: string | undefined) => void) =>
  Story.projection(bot, (p) => {
    const found = p.turnItems.find((i) => i.type === "user_input_request" && i.requestId === key);
    assert.ok(found?.type === "user_input_request");
    check(found, p.runtimeRequests.find((r) => r.id === key)?.status);
  });
const talk = (check: (talk: NonNullable<Question["forkTalk"]>) => void) =>
  item((found) => {
    assert.ok(found.forkTalk);
    check(found.forkTalk);
  });
const said = (...words: ReadonlyArray<string>) =>
  talk(({ messages }) =>
    assert.deepEqual(
      messages.map((m) => `${m.from}: ${m.note ?? m.text}`),
      words,
    ),
  );
const back = (news: string | undefined) =>
  item((found, status) => {
    assert.equal(status, "pending");
    assert.equal(found.status, "waiting");
    assert.isUndefined(found.forkTalk?.waitingSince);
    assert.equal(found.forkTalk?.news, news);
  });
const withBot = item((found, status) => {
  assert.equal(status, "pending");
  assert.isDefined(found.forkTalk?.waitingSince);
  assert.isUndefined(found.forkTalk?.news);
});
/** A bot at rest with one open question. */
const opened = [
  ...Story.runningTurn(bot, "Clear my replies"),
  Story.when(becomesBot),
  Story.when(ask),
  Story.emit(Provider.turnCompleted(bot)),
];
const revised = {
  ...asked,
  title: "Offer Vitess October 30",
  question: "Does the October offer read right?",
  context: "It offers October 30.",
};

it.effect("keeps an item open for typed words, and takes the rewrite back under its own id", () =>
  story(
    ...opened,
    Story.when(types("offer", "offer him another show")),
    Story.turnStarts(
      bot,
      `[Inbox reply · Reply to Baptiste · v1 · ${key} · still open]\noffer him another show`,
    ),
    withBot,
    // The same command again, as a phone does that lost the answer to it.
    Story.when(types("offer", "offer him another show")),
    said("user: offer him another show"),
    Story.when(record("beside", { type: "ask", questions: [{ ...asked, question: "And now?" }] })),
    Story.rejected("OrchestratorDispatchError", /Revise that request/),
    Story.when(update("rewrite", { revision: 1, replacement: revised })),
    back("changed"),
    Story.when(act("open it", "seen")),
    back(undefined),
    Story.emit(Provider.assistantMessage(bot, "The email now names October 30.")),
    Story.emit(Provider.turnCompleted(bot)),
    // What it said came after the change was read, so it is not news a second time.
    back(undefined),
    said("user: offer him another show", "bot: The email now names October 30."),
    item((found) => {
      assert.equal(found.questions[0]?.forkRevision, 2);
      assert.equal(found.questions[0]?.question, revised.question);
      assert.equal(found.forkPriorQuestions?.[0]?.question, asked.question);
      assert.isUndefined(found.forkTalk?.awaiting);
    }),
  ),
);

it.effect("settles on the bot's reading, and Undo puts the item back as it was", () =>
  story(
    ...opened,
    Story.when(update("settle unasked", { revision: 1, settledAs: "You said yes" })),
    Story.rejected("OrchestratorDispatchError", /no longer running/),
    Story.when(types("call", "hold off, I'll call him")),
    Story.turnStarts(bot),
    Story.when(
      update("settle", {
        revision: 1,
        settledAs: "You'll call Baptiste yourself",
        reply: "I'll leave the draft.",
      }),
    ),
    item((found, status) => {
      assert.equal(status, "resolved");
      assert.equal(found.status, "completed");
      assert.equal(found.forkSettledAs, "You'll call Baptiste yourself");
      assert.equal(found.forkResolvedBy, "agent");
    }),
    Story.projection(bot, (p) =>
      assert.deepEqual(
        recentInboxAnswers(p.thread.id, p.turnItems).map(({ answer }) => answer),
        ["You'll call Baptiste yourself"],
      ),
    ),
    Story.emit(Provider.turnCompleted(bot)),
    said("user: hold off, I'll call him", "bot: I'll leave the draft."),
    Story.when(types("undo", "", { undo: true })),
    Story.turnStarts(bot, /still open\]\nI didn't mean that as settling it\. Stop acting on it/),
    back(undefined),
    item((found) => {
      assert.isUndefined(found.forkSettledAs);
      assert.isUndefined(found.questionAnswer);
      assert.isNull(found.completedAt);
      assert.equal(found.questions[0]?.id, "decision-1");
    }),
    // Another device had the same button on screen.
    Story.when(types("undo twice", "", { undo: true })),
    Story.rejected("OrchestratorDispatchError", /open again/),
    // Its button still answers it.
    Story.when(Thread.respond(bot, key, { answers: { "decision-1": "Yes" } })),
    Story.call(Provider.steerTurn, { threadId: bot }),
    Story.succeed(Provider.steerTurn),
    item((found, status) => {
      assert.equal(status, "resolved");
      assert.equal(found.questionAnswer?.answers["decision-1"], "Yes");
    }),
  ),
);

it.effect("never settles, and never drops words, when a bot has nothing to read or no item", () =>
  story(
    ...Story.runningTurn(bot, "Clear my replies"),
    Story.when(becomesBot),
    Story.when(ask),
    Story.when(update("guess", { revision: 1, settledAs: "You said yes" })),
    Story.rejected("OrchestratorDispatchError", /has not written about this request/),
    Story.emit(Provider.turnCompleted(bot)),
    Story.when(
      types("lost", "still want this", { requestId: RuntimeRequestId.make("fork:inbox:gone:0") }),
    ),
    Story.turnStarts(bot, "[Inbox reply · old label]\nstill want this"),
    Story.emit(Provider.turnCompleted(bot)),
    item((found) => assert.isUndefined(found.forkTalk)),
  ),
);

it.effect("lets one of two devices win, and tells the bot which version words were about", () =>
  story(
    ...opened,
    Story.when(types("mac", "shorter please")),
    Story.turnStarts(bot),
    Story.when(update("rewrite", { revision: 1, replacement: revised, reply: "Shorter now." })),
    // The phone still showed the first version, both for words and for its button.
    Story.when(types("phone", "and warmer")),
    Story.call(Provider.steerTurn, {
      threadId: bot,
      text: `[Inbox reply · Offer Vitess October 30 · v2 · ${key} · written about v1 · still open]\nand warmer`,
    }),
    Story.succeed(Provider.steerTurn),
    Story.emit(steerRead),
    said("user: shorter please", "bot: Shorter now.", "user: and warmer"),
    withBot,
    Story.when(Thread.respond(bot, key, { answers: { "decision-1": "Yes" } })),
    Story.rejected("OrchestratorDispatchError", /answer/i),
    // The Mac presses the current button while the bot rewrites it again.
    Story.when(Thread.respond(bot, key, { answers: { "decision-2": "Yes" } })),
    Story.call(Provider.steerTurn, { threadId: bot }),
    Story.succeed(Provider.steerTurn),
    Story.emit(steerRead),
    Story.when(update("late rewrite", { revision: 2, replacement: revised })),
    Story.rejected("OrchestratorDispatchError", /changed or closed/),
    // Words sent to it now reach the bot and leave it closed.
    Story.when(types("after", "thanks", { revision: 2 })),
    Story.call(Provider.steerTurn, {
      threadId: bot,
      text: /already closed\]\nthanks$/,
    }),
    Story.succeed(Provider.steerTurn),
    Story.emit(steerRead),
    Story.emit(Provider.assistantMessage(bot, "Sent it.")),
    Story.emit(Provider.turnCompleted(bot)),
    item((found, status) => {
      assert.equal(status, "resolved");
      assert.equal(found.questions[0]?.forkRevision, 2);
      assert.equal(found.forkTalk?.messages.at(-1)?.text, "Sent it.");
      assert.isUndefined(found.forkTalk?.waitingSince);
    }),
  ),
);

it.effect("brings the item back with the bot's words when it did none of the three", () =>
  story(
    ...opened,
    Story.when(types("why", "why March?")),
    Story.turnStarts(bot),
    Story.emit(Provider.assistantMessage(bot, "He is in New York on the 19th.")),
    withBot,
    Story.when(act("too early", "return")),
    withBot,
    Story.emit(Provider.turnCompleted(bot)),
    back("replied"),
    said("user: why March?", "bot: He is in New York on the 19th."),
    item((found) => assert.equal(found.questions[0]?.forkRevision, 1)),
  ),
);

it.effect("brings the item back and says so when the user stops the bot", () =>
  story(
    ...opened,
    Story.when(types("why", "why March?")),
    Story.turnStarts(bot),
    Story.when(Thread.interrupt(bot)),
    ...Story.turnInterrupts(bot),
    back("unfinished"),
    said("user: why March?", "t3: stopped"),
  ),
);

it.effect("brings back words that wait in a queue the user stopped, and answers them later", () =>
  story(
    ...opened,
    Story.when(Thread.send(bot, "Sort my mail")),
    Story.turnStarts(bot),
    Story.when(types("why", "why March?", {}, true)),
    withBot,
    Story.when(Thread.stop(bot)),
    ...Story.turnInterrupts(bot),
    back("unfinished"),
    said("user: why March?", "t3: stopped"),
    Story.when(Thread.resumeQueue(bot)),
    Story.turnStarts(bot, /why March\?$/),
    Story.emit(Provider.assistantMessage(bot, "He is in New York on the 19th.")),
    Story.emit(Provider.turnCompleted(bot)),
    back("replied"),
    talk(({ messages }) => assert.equal(messages.at(-1)?.text, "He is in New York on the 19th.")),
  ),
);

it.effect.each([
  ["provider_error", "failed"],
  ["usage_limit", "limited"],
] as const)("brings the item back and says so when the run fails (%s)", ([failure, note]) =>
  story(
    ...opened,
    Story.when(types("why", "why March?")),
    Story.turnStarts(bot),
    Story.emit(Provider.turnFailed(bot, { message: "No", class: failure })),
    back("unfinished"),
    said("user: why March?", `t3: ${note}`),
  ),
);

it.effect("gives the item back to a bot whose failed run is tried again", () => {
  const retry: CommandBuilder = {
    _tag: "CommandBuilder",
    threadId: bot,
    label: "retry",
    build: Effect.fn("ForkInboxTalk.retry")(function* (ctx, threadId) {
      const failed = (yield* projectionOf(ctx.orchestrator, threadId)).runs.at(-1)!;
      return {
        type: "message.dispatch" as const,
        commandId: ctx.nextCommandId("retry"),
        threadId,
        messageId: MessageId.make(`fork-bot-retry:${failed.id}:1`),
        text: "Try again",
        attachments: [],
        dispatchMode: { type: "start_immediately" as const },
        createdBy: "agent" as const,
        creationSource: "server" as const,
      };
    }),
  };
  return story(
    ...opened,
    Story.when(types("why", "why March?")),
    Story.turnStarts(bot),
    Story.emit(Provider.turnFailed(bot, { message: "Overloaded" })),
    back("unfinished"),
    Story.when(retry),
    Story.turnStarts(bot),
    withBot,
    said("user: why March?"),
    Story.emit(Provider.assistantMessage(bot, "He is in New York on the 19th.")),
    Story.emit(Provider.turnCompleted(bot)),
    back("replied"),
    said("user: why March?", "bot: He is in New York on the 19th."),
  );
});

it.effect("does not leave an item with a bot that a restart cut off", () =>
  story(
    ...opened,
    Story.when(types("why", "why March?")),
    Story.turnStarts(bot),
    withBot,
    Story.reconcile("shutdown"),
    Story.reconcile("startup"),
    back("unfinished"),
    said("user: why March?", "t3: stopped"),
  ),
);

it.effect("follows the work a restart picks up again, to the bot's answer", () =>
  continuing(
    ...opened,
    Story.when(types("why", "why March?")),
    Story.turnStarts(bot),
    Story.reconcile("startup"),
    Story.turnStarts(bot),
    withBot,
    said("user: why March?"),
    Story.emit(Provider.assistantMessage(bot, "He is in New York on the 19th.")),
    Story.emit(Provider.turnCompleted(bot)),
    back("replied"),
    said("user: why March?", "bot: He is in New York on the 19th."),
  ),
);

it.effect("asks a reported item for the words typed on it, also after its wording changed", () => {
  const mix = {
    kind: "decide" as const,
    id: "mix",
    summary: "Pick the mix",
    question: "Which mix?",
    context: "One is shorter.",
  };
  const report = (question: string) =>
    does("report", (threadId, commandId) => ({
      type: "thread.bot.report",
      commandId,
      threadId,
      asks: 1,
      due: false,
      status: "Mixing",
      items: [{ ...mix, question }],
    }));
  return story(
    ...Story.runningTurn(bot, "Mix the album"),
    Story.when(becomesBot),
    Story.when(report("Which mix?")),
    Story.when(report("Which of the two mixes?")),
    Story.emit(Provider.turnCompleted(bot)),
    Story.when(
      types("mix", "is there a third?", {
        requestId: forkInboxItemRequestId(bot, mix),
        itemId: "mix",
      }),
    ),
    Story.turnStarts(bot, /still open\]\nis there a third\?$/),
    Story.projection(bot, (p) => {
      assert.deepEqual(p.thread.botReport?.items, []);
      const open = p.turnItems.filter((i) => i.type === "user_input_request");
      assert.lengthOf(open, 1);
      assert.ok(open[0]?.type === "user_input_request");
      assert.equal(open[0].questions[0]?.question, "Which of the two mixes?");
      assert.equal(open[0].forkTalk?.messages[0]?.text, "is there a third?");
      assert.isDefined(open[0].forkTalk?.waitingSince);
    }),
  );
});

it.effect("carries the exchange from a draft to the one that replaces it", () => {
  const draftKey = (name: string) => RuntimeRequestId.make(`comma-draft:${name}`);
  const draft = (
    name: string,
    draftStatus: "open" | "superseded",
    text: string,
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    threadId: bot,
    label: `${name} ${draftStatus}`,
    build: Effect.fn("ForkInboxTalk.draft")(function* (ctx, threadId) {
      const p = yield* projectionOf(ctx.orchestrator, threadId);
      const existing = p.turnItems.find((i) => i.id === `comma-draft:${name}`);
      return {
        type: "comma_draft.record" as const,
        commandId: ctx.nextCommandId(name),
        threadId,
        runId: existing?.runId ?? p.runs.at(-1)!.id,
        nodeId: existing?.nodeId ?? NodeId.make(p.runs.at(-1)!.rootNodeId!),
        turnItemId: TurnItemId.make(`comma-draft:${name}`),
        conversationId: "baptiste",
        draftId: name,
        draftUpdatedAt: 1,
        platform: "gmail" as const,
        recipientName: "Baptiste",
        recipientAddress: "b@example.com",
        text,
        attachments: [],
        url: "https://comma.example/c/baptiste",
        draftStatus,
      } as never;
    }),
  });
  const card = (
    name: string,
    check: (item: Extract<OrchestrationV2TurnItem, { type: "comma_draft" }>) => void,
  ) =>
    Story.projection(bot, (p) => {
      const found = p.turnItems.find((i) => i.id === `comma-draft:${name}`);
      assert.ok(found?.type === "comma_draft");
      check(found);
    });
  const replaced = (from: string, to: string, text: string) => [
    Story.when(draft(from, "superseded", "Hi")),
    Story.when(draft(to, "open", text)),
  ];
  return story(
    ...Story.runningTurn(bot, "Answer Baptiste"),
    Story.when(becomesBot),
    Story.when(draft("one", "open", "Hi")),
    Story.emit(Provider.turnCompleted(bot)),
    Story.when(types("offer", "offer another show", { requestId: draftKey("one") })),
    Story.turnStarts(
      bot,
      `[Inbox reply · Email Baptiste · v1 · comma-draft:one · still open]\noffer another show`,
    ),
    // It has to know which show first, so the draft is a question until that is answered.
    Story.when(
      update(
        "which",
        { revision: 1, replacement: asked, reply: "Two are announced." },
        draftKey("one"),
      ),
    ),
    card("one", (found) => {
      assert.equal(found.forkQuestion?.question, asked.question);
      assert.equal(found.forkTalk?.news, "changed");
    }),
    Story.when(types("pick", "Yes", { requestId: draftKey("one") })),
    Story.call(Provider.steerTurn, { threadId: bot }),
    Story.succeed(Provider.steerTurn),
    Story.emit(steerRead),
    ...replaced("one", "two", "Hi, October 30?"),
    card("two", (found) => {
      assert.isUndefined(found.forkQuestion);
      assert.equal(found.forkTalk?.id, "comma-draft:one");
      assert.equal(found.forkTalk?.news, "changed");
      assert.isUndefined(found.forkTalk?.waitingSince);
      assert.deepEqual(
        found.forkTalk?.drafts?.map(({ text }) => text),
        ["Hi"],
      );
    }),
    Story.emit(Provider.assistantMessage(bot, "It names October 30.")),
    Story.emit(Provider.turnCompleted(bot)),
    card("two", (found) =>
      assert.deepEqual(
        found.forkTalk?.messages.map(({ text }) => text),
        ["offer another show", "Two are announced.", "Yes", "It names October 30."],
      ),
    ),
    // A phone that still shows the first card reaches the second, with an edit it had not saved.
    Story.when(
      types("call", "hold off, I'll call", { requestId: draftKey("one"), draftText: "Hey B" }),
    ),
    Story.turnStarts(
      bot,
      /v2 · comma-draft:two · written about v1 · still open\]\nhold off, I'll call\n\n\[T3 Code: the user edited the draft\..+\]\nHey B$/,
    ),
    Story.when(update("settle", { revision: 2, settledAs: "You'll call him" }, draftKey("two"))),
    card("two", (found) => {
      assert.equal(found.forkSettledAs, "You'll call him");
      // Settled is not discarded. The draft stays in Comma, unsent.
      assert.equal(found.draftStatus, "open");
    }),
    Story.emit(Provider.turnCompleted(bot)),
    Story.when(types("undo", "", { requestId: draftKey("two"), undo: true })),
    Story.turnStarts(bot, /Stop acting on it/),
    card("two", (found) => assert.isUndefined(found.forkSettledAs)),
  );
});

const HEAD = "0d4b0f79e2ce58761c0da328051489be04fa6254";
const review = {
  title: "Merge the approval reminder",
  header: "ENG-1",
  question: "Merge the approval reminder?",
  context: "It nudges approvers once a day.",
  options: [],
  pullRequest: { repository: "acme/app", number: 412, botLands: true },
};
const reviewed = [
  ...Story.runningTurn(bot, "Ship the reminder"),
  Story.when(becomesBot),
  Story.when(record("ask", { type: "ask", questions: [review] }, ASK)),
  Story.emit(Provider.turnCompleted(bot)),
];
/** What a press of Approve to land sends, after the transport asked the host for the head. */
const approves = (
  label: string,
  land: Partial<ForkInboxLand> = {},
  by: "user" | "agent" = "user",
) =>
  does(label, (threadId, commandId) => ({
    type: "runtime-request.respond",
    commandId,
    threadId,
    requestId: key,
    forkLand: { repository: "acme/app", number: 412, headSha: HEAD, revision: 1, ...land },
    createdBy: by,
    creationSource: "web",
  }));
const lands = (label: string, endedAs: "merged" | "closed") =>
  does(label, (threadId, commandId) => ({
    type: "fork.inbox.act",
    commandId,
    threadId,
    change: { type: "landed", requestId: key, endedAs },
  }));
const checked = Effect.provideService(LandingHeadChecked, true);
const approved = (endedAs?: string) =>
  item((found, status) => {
    assert.equal(status, "resolved");
    assert.equal(found.status, "completed");
    assert.equal(found.forkResolvedBy, "user");
    assert.deepEqual(found.forkLanding, {
      number: 412,
      headSha: HEAD,
      ...(endedAs ? { endedAs } : {}),
    });
  });

it.effect("approves one version to land, once, and gives the bot exactly that pin", () =>
  story(
    ...reviewed,
    // Pressed while the bot is still at work on what was typed.
    Story.when(types("typed", "does it email twice?")),
    Story.turnStarts(bot),
    Story.when(approves("other number", { number: 413 })),
    Story.rejected("OrchestratorDispatchError", /This request changed/),
    Story.when(approves("other version", { revision: 2 })),
    Story.rejected("OrchestratorDispatchError", /This request changed/),
    Story.when(approves("agent", {}, "agent")),
    Story.rejected("OrchestratorDispatchError", /Only the user/),
    withBot,
    Story.when(approves("mac")),
    Story.call(Provider.steerTurn, {
      threadId: bot,
      text: `[Approved to land · ENG-1 · v1 · ${key}]\nMerge the approval reminder?\nApproved 412@${HEAD} to land. T3 merged nothing. Land that pin once, with your own landing command. If the head has moved, do not land it. Ask again.`,
    }),
    Story.succeed(Provider.steerTurn),
    Story.emit(steerRead),
    approved(),
    Story.when(approves("phone")),
    Story.rejected("OrchestratorDispatchError", /is resolved/),
    // The bot's answer to the typed words comes too late to open it again.
    Story.when(update("late rewrite", { revision: 1, replacement: review, reply: "No." })),
    Story.rejected("OrchestratorDispatchError", /changed or closed/),
    Story.emit(Provider.assistantMessage(bot, "Landing it now.")),
    Story.emit(Provider.turnCompleted(bot)),
    approved(),
    // Its landing asks nothing and tells the bot nothing.
    Story.when(lands("landed", "merged")),
    approved("merged"),
    Story.when(lands("landed again", "closed")),
    approved("merged"),
    Story.when(
      does("take back", (threadId, commandId) => ({
        type: "fork.inbox.act",
        commandId,
        threadId,
        change: { type: "reopen", requestId: key },
      })),
    ),
    Story.rejected("OrchestratorDispatchError", /no longer be taken back/),
  ).pipe(checked),
);

it.effect("never takes words for an approval to land, or one whose head nobody checked", () =>
  story(
    ...reviewed,
    Story.when(approves("unchecked")),
    Story.rejected("OrchestratorDispatchError", /Could not check/),
    Story.when(types("typed", "approved, land it")),
    Story.turnStarts(bot, /still open\]\napproved, land it/),
    Story.emit(Provider.assistantMessage(bot, "Press Approve to land when you are ready.")),
    Story.emit(Provider.turnCompleted(bot)),
    item((found) => assert.isUndefined(found.forkLanding)),
    // An app from before typed replies answers with them.
    Story.when(
      Thread.respond(bot, key, { answers: { "decision-1": `Approved 412@${HEAD} to land` } }),
    ),
    Story.turnStarts(bot, /^\[Inbox answer, not an approval to land · ENG-1/),
    item((found) => assert.isUndefined(found.forkLanding)),
  ),
);

it.effect("keeps the flag through a rewrite, and settles once when the merge comes first", () =>
  story(
    ...reviewed,
    Story.when(types("typed", "say who gets it")),
    Story.turnStarts(bot),
    Story.when(
      update("rewrite", {
        revision: 1,
        replacement: {
          ...review,
          context: "Approvers get it once a day.",
          pullRequest: { repository: "acme/app", number: 412 },
        },
        reply: "It says so now.",
      }),
    ),
    item((found) =>
      assert.deepEqual(found.questions[0]?.forkFacts?.pullRequest, review.pullRequest),
    ),
    Story.when(types("more", "and when")),
    Story.call(Provider.steerTurn, { threadId: bot }),
    Story.succeed(Provider.steerTurn),
    Story.emit(steerRead),
    // Somebody merged it on GitHub while the bot was at work.
    Story.when(
      does("merged", (threadId, commandId) => ({
        type: "runtime-request.respond",
        commandId,
        threadId,
        requestId: key,
        answers: {
          "decision-2": forkPullRequestEnding({ state: "merged", number: 412, headSha: HEAD }),
        },
        createdBy: "system",
        creationSource: "server",
      })),
    ),
    Story.call(Provider.steerTurn, { threadId: bot, text: /Merged #412 at 0d4b0f7\./ }),
    Story.succeed(Provider.steerTurn),
    Story.emit(steerRead),
    Story.when(approves("late", { revision: 2 })),
    Story.rejected("OrchestratorDispatchError", /is resolved/),
    Story.when(update("late rewrite", { revision: 2, replacement: review })),
    Story.rejected("OrchestratorDispatchError", /changed or closed/),
    Story.emit(Provider.assistantMessage(bot, "It is in.")),
    Story.emit(Provider.turnCompleted(bot)),
    item((found, status) => {
      assert.equal(status, "resolved");
      assert.isUndefined(found.forkLanding);
      assert.equal(found.forkResolvedBy, "system");
    }),
    Story.when(lands("not approved", "merged")),
    item((found) => assert.isUndefined(found.forkLanding)),
  ).pipe(checked),
);
