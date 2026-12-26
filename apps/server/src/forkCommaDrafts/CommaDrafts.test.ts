// fork: comma-drafts
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { NodeId, ProjectId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import type { OrchestrationV2ServerCommand, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as CommaDraftCards from "./CommaDraftCards.ts";
import * as CommaDrafts from "./CommaDrafts.ts";

const threadId = ThreadId.make("thread:drafts");
const expected = { draftId: "draft1", draftUpdatedAt: 100 };
const card = {
  id: TurnItemId.make("comma-draft:1"),
  threadId,
  runId: RunId.make("run:1"),
  nodeId: NodeId.make("node:1"),
  type: "comma_draft",
  status: "completed",
  startedAt: DateTime.makeUnsafe(0),
  completedAt: DateTime.makeUnsafe(0),
  conversationId: "conv1",
  ...expected,
  platform: "imessage",
  recipientName: "Jordan Lee",
  recipientAddress: "(415) 555-0142",
  text: "Running late",
  attachments: [],
  url: "https://comma.test/c/conv1",
  draftStatus: "open",
} as unknown as OrchestrationV2TurnItem;

const ids = ["conversationId", "draftId"];
/** Every field today's Comma takes. It answers 400 to any other, and 404 to `status`. */
const TODAY: Record<string, ReadonlyArray<string>> = {
  prepare: ["to", "text", "note", "force", "attachments"],
  read: [...ids, "updatedAt", "recipientAddress"],
  history: [...ids, "updatedAt", "cursor"],
  update: [...ids, "text"],
  send: [...ids, "text", "subject", "baseUpdatedAt", "clientKey"],
  discard: ids,
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Today's Comma, answering each route from `answers`. Every call but a `status` probe is kept. */
const useComma = (answers: Record<string, unknown>) => {
  const calls: Array<{ route: string; body: Record<string, unknown> }> = [];
  const fetch = (async (input: string | URL, init?: RequestInit) => {
    const route = String(input).split("/comma/t3-drafts/")[1]!;
    const raw = init?.body;
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw as Uint8Array);
    if (!(route in TODAY)) return reply({ error: "not_found" }, 404);
    const body = JSON.parse(text) as Record<string, unknown>;
    calls.push({ route, body });
    if (Object.keys(body).some((field) => !TODAY[route]!.includes(field))) {
      return reply({ error: "ArgumentValidationError" }, 400);
    }
    return reply(answers[route]);
  }) as typeof globalThis.fetch;
  return { calls, fetch };
};

const harness = (
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  activeRunId: RunId | null,
  thread: {
    readonly botId?: string;
    readonly runs?: ReadonlyArray<unknown>;
    readonly watches?: () => readonly CommaDraftCards.ReplyWatch[];
  } = {},
) => {
  const dispatched: Array<OrchestrationV2ServerCommand> = [];
  const steered: Array<string> = [];
  const messages: Parameters<Threads.ThreadManagementService["Service"]["sendToThread"]>[0][] = [];
  const sent: Array<{
    readonly mode: string;
    readonly commandId: string;
    readonly messageId: string;
    readonly text: string;
  }> = [];
  const cards = items as Array<OrchestrationV2TurnItem>;
  const drafts = () => cards.flatMap((item) => (item.type === "comma_draft" ? [item] : []));
  /** Commands are applied once per id, as command receipts do. */
  const seen = new Set<string>();
  const dispatch = (command: OrchestrationV2ServerCommand) => {
    if (seen.has(command.commandId)) return;
    seen.add(command.commandId);
    dispatched.push(command);
    if (command.type !== "comma_draft.record") return;
    const at = cards.findIndex((item) => item.id === command.turnItemId);
    const { type: _type, commandId: _commandId, turnItemId, ...fields } = command;
    const next = { ...card, ...fields, id: turnItemId, type: "comma_draft" };
    if (at === -1) cards.push(next as OrchestrationV2TurnItem);
    else cards[at] = { ...next, startedAt: cards[at]!.startedAt } as OrchestrationV2TurnItem;
  };
  const threads = Layer.mock(Threads.ThreadManagementService)({
    getThreadRecords: (id) =>
      Effect.succeed({
        turnItems: cards.filter((item) => item.threadId === id),
        runs: thread.runs ?? [],
        messages: [],
      }) as never,
    getThreadShell: () =>
      Effect.succeed({
        projectId: ProjectId.make("project:1"),
        activeRunId,
        botId: thread.botId ?? null,
      }) as never,
    dispatch: (command) => Effect.sync(() => dispatch(command)) as never,
    hasReceipt: (id) => Effect.sync(() => seen.has(id)),
    sendToThread: (input) =>
      Effect.sync(() => {
        if (seen.has(input.commandId)) return;
        seen.add(input.commandId);
        messages.push(input);
        steered.push(input.text);
        sent.push({
          mode: input.mode,
          commandId: input.commandId,
          messageId: input.messageId,
          text: input.text,
        });
      }) as never,
  });
  const layer = Layer.effect(
    CommaDrafts.CommaDrafts,
    CommaDrafts.make(
      Effect.succeed({
        secret: "s",
        apiOrigin: "https://api.test",
        appOrigin: "https://comma.test",
      }),
    ),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        threads,
        Layer.mock(CommaDraftCards.CommaDraftCards)({
          replyWatches: () => Effect.sync(() => thread.watches?.() ?? []),
          open: (conversationId) =>
            Effect.sync(() =>
              drafts().filter(
                (item) => item.draftStatus === "open" && item.conversationId === conversationId,
              ),
            ),
          unsettled: ({ threadId: only }) =>
            Effect.sync(() =>
              drafts().filter(
                (item) =>
                  (only === undefined || item.threadId === only) &&
                  (item.draftStatus === "open" ||
                    (item.draftStatus === "sent" && item.draftDelivery !== undefined)),
              ),
            ),
        }),
        SecureRandom.layerWebCrypto,
        NodeServices.layer,
        FetchHttpClient.layer,
      ),
    ),
  );
  return { layer, dispatched, steered, messages, sent, drafts, seen };
};

it.effect("a confirmed reply queues one recheck for its bot, even without a draft", () => {
  const conversationId = "j57sk123abc45d67e89fg012h3ij456k";
  const botId = "bookings";
  const watched = { threadId, botId, conversationId, since: 100 };
  const links = [watched, { ...watched, threadId: ThreadId.make("other"), since: 400 }];
  const { layer, messages, dispatched } = harness([], RunId.make("active"), {
    botId,
    watches: () => links,
  });
  let at = 100;
  let close = false;
  const fetch = (async (_url: string | URL, init?: RequestInit) => {
    const raw = new TextDecoder().decode(init?.body as Uint8Array);
    const requested = JSON.parse(raw);
    calls.push(requested);
    if (close) links.length = 0;
    return reply({ items: [{ conversationId, platform: "slack", at }] });
  }) as typeof globalThis.fetch;
  const calls: unknown[] = [];
  return Effect.gen(function* () {
    const drafts = yield* CommaDrafts.CommaDrafts;
    yield* drafts.sync(undefined);
    expect(messages).toEqual([]);
    expect(calls).toEqual([{ items: [{ conversationId, since: 100 }] }]);
    at = 200;
    yield* drafts.sync(undefined);
    yield* drafts.sync(undefined);
    expect(messages).toMatchObject([
      {
        threadId,
        createdBy: "agent",
        creationSource: "server",
        mode: "queue",
        text: expect.stringContaining(conversationId),
      },
    ]);
    at = 300;
    yield* drafts.sync(undefined);
    expect(messages).toHaveLength(2);
    expect(messages[0]!.commandId).not.toBe(messages[1]!.commandId);
    at = 500;
    close = true;
    yield* drafts.sync(undefined);
    expect(messages).toHaveLength(2);
    expect(dispatched).toEqual([]);
  }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, fetch));
});

const records = (dispatched: ReadonlyArray<OrchestrationV2ServerCommand>) =>
  dispatched.flatMap((command) => (command.type === "comma_draft.record" ? [command] : []));

it.effect("a send goes out as edited, closes the card, and tells the idle thread later", () => {
  const comma = useComma({ send: { status: "queued" } });
  const { layer, dispatched, steered } = harness([card], null);
  return Effect.gen(function* () {
    const drafts = yield* CommaDrafts.CommaDrafts;
    const result = yield* drafts.act({
      threadId,
      turnItemId: card.id,
      expected,
      action: { type: "send", text: "Running 10 min late" },
    });
    expect(result.outcome).toBe("sent");
    expect(comma.calls).toEqual([
      {
        route: "send",
        body: {
          conversationId: "conv1",
          draftId: "draft1",
          text: "Running 10 min late",
          baseUpdatedAt: 100,
          clientKey: "t3:comma-draft:1:draft1",
        },
      },
    ]);
    expect(records(dispatched).map((record) => [record.draftStatus, record.text])).toEqual([
      ["sent", "Running 10 min late"],
    ]);
    // No run is live, so the note waits in the inbox instead of starting one.
    expect(steered).toEqual([]);
    const inbox = dispatched.find((command) => command.type === "thread.bot.inbox");
    expect(inbox?.type === "thread.bot.inbox" && inbox.add?.text).toContain(
      "after editing it. Sent text follows.]\n\nRunning 10 min late",
    );
  }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

it.effect(
  "an edit returns the persisted version and an unchanged email subject stays explicit",
  () => {
    const comma = useComma({
      update: { status: "saved", updatedAt: 200 },
      send: { status: "queued" },
    });
    const email = { ...card, platform: "gmail", subject: "Re: Friday" } as OrchestrationV2TurnItem;
    const before = harness([email], null);
    const after = harness([{ ...email, draftUpdatedAt: 200 } as OrchestrationV2TurnItem], null);
    return Effect.gen(function* () {
      const result = yield* Effect.provide(
        CommaDrafts.CommaDrafts.use((drafts) =>
          drafts.act({
            threadId,
            turnItemId: card.id,
            expected,
            action: { type: "save", text: "Updated" },
          }),
        ),
        before.layer,
      );
      expect(result.savedVersion).toEqual({ draftId: "draft1", draftUpdatedAt: 200 });
      expect(records(before.dispatched)[0]?.draftUpdatedAt).toEqual(
        result.savedVersion?.draftUpdatedAt,
      );
      const sent = yield* Effect.provide(
        CommaDrafts.CommaDrafts.use((drafts) =>
          drafts.act({
            threadId,
            turnItemId: card.id,
            expected: result.savedVersion,
            action: { type: "send", text: "Updated" },
          }),
        ),
        after.layer,
      );
      expect(sent.outcome).toBe("sent");
      expect(comma.calls.at(-1)).toMatchObject({
        route: "send",
        body: { subject: "Re: Friday", baseUpdatedAt: 200 },
      });
    }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
  },
);

it.effect("a draft edited in Comma since the card loaded sends nothing and shows that text", () => {
  const comma = useComma({ send: { status: "changed", text: "Edited in Comma", updatedAt: 200 } });
  const { layer, dispatched } = harness([card], RunId.make("run:1"));
  return Effect.gen(function* () {
    const drafts = yield* CommaDrafts.CommaDrafts;
    const result = yield* drafts.act({
      threadId,
      turnItemId: card.id,
      expected,
      action: { type: "send", text: "Running late" },
    });
    expect(result.outcome).toBe("changed");
    expect(
      records(dispatched).map((record) => [record.draftStatus, record.text, record.draftUpdatedAt]),
    ).toEqual([["open", "Edited in Comma", 200]]);
    expect(dispatched.some((command) => command.type === "thread.bot.inbox")).toBe(false);
  }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

it.effect("a draft Comma no longer has closes as discarded, and Restore puts it back", () => {
  const comma = useComma({
    send: { status: "gone" },
    prepare: {
      conversationId: "conv1",
      draftId: "draft2",
      updatedAt: 300,
      platform: "imessage",
      recipient: { name: "Jordan Lee", address: "(415) 555-0142" },
      attachments: [],
      path: "/c/conv1",
    },
  });
  const discarded = { ...card, draftStatus: "discarded" } as OrchestrationV2TurnItem;
  const sent = harness([card], null);
  const restored = harness([discarded], null);
  return Effect.gen(function* () {
    const gone = yield* Effect.provide(
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({
          threadId,
          turnItemId: card.id,
          expected,
          action: { type: "send", text: "x" },
        }),
      ),
      sent.layer,
    );
    expect(gone.outcome).toBe("gone");
    expect(records(sent.dispatched).map((record) => record.draftStatus)).toEqual(["discarded"]);

    const staleRestore = yield* Effect.provide(
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({
          threadId,
          turnItemId: card.id,
          expected: { ...expected, draftId: "previous" },
          action: { type: "restore" },
        }),
      ),
      restored.layer,
    );
    expect(staleRestore.outcome).toBe("changed");
    expect(records(restored.dispatched)).toEqual([]);
    expect(comma.calls.map((call) => call.route)).toEqual(["send"]);

    for (const blocked of [
      [discarded, { ...card, id: TurnItemId.make("comma-draft:new") }],
      [{ ...discarded, attachments: ["proof.pdf"] } as OrchestrationV2TurnItem],
    ]) {
      const attempt = harness(blocked, null);
      const error = yield* CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({ threadId, turnItemId: card.id, expected, action: { type: "restore" } }),
      ).pipe(Effect.provide(attempt.layer), Effect.flip);
      expect(error.reason).toBe("comma_failed");
      expect(records(attempt.dispatched)).toEqual([]);
    }
    expect(comma.calls.map((call) => call.route)).toEqual(["send"]);

    const back = yield* Effect.provide(
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({ threadId, turnItemId: card.id, expected, action: { type: "restore" } }),
      ),
      restored.layer,
    );
    expect(back.outcome).toBe("restored");
    expect(comma.calls.at(-1)).toEqual({
      route: "prepare",
      body: { to: "conv1", text: "Running late" },
    });
    expect(
      records(restored.dispatched).map((record) => [record.draftStatus, record.draftId]),
    ).toEqual([["open", "draft2"]]);
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

it.effect("a stale or unversioned client cannot act on an edited or restored card", () => {
  const comma = useComma({});
  const { layer, dispatched, steered } = harness([card], null);
  return Effect.gen(function* () {
    const drafts = yield* CommaDrafts.CommaDrafts;
    for (const stale of [
      undefined,
      { ...expected, draftUpdatedAt: 99 },
      { ...expected, draftId: "previous" },
    ]) {
      for (const action of [
        { type: "save", text: "old" },
        { type: "send", text: "old" },
        { type: "discard" },
      ] as const) {
        const result = yield* drafts.act({
          threadId,
          turnItemId: card.id,
          expected: stale,
          action,
        });
        expect(result.outcome).toBe("changed");
      }
    }
    expect(comma.calls).toEqual([]);
    expect(dispatched).toEqual([]);
    expect(steered).toEqual([]);
  }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

it.effect("a sent card cannot be sent again", () => {
  const comma = useComma({});
  const { layer } = harness([{ ...card, draftStatus: "sent" } as OrchestrationV2TurnItem], null);
  return Effect.gen(function* () {
    const drafts = yield* CommaDrafts.CommaDrafts;
    const error = yield* drafts
      .act({ threadId, turnItemId: card.id, expected, action: { type: "send", text: "again" } })
      .pipe(Effect.flip);
    expect(error.reason).toBe("not_open");
  }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

it.effect("a bot thread's scheduled run gets a card, where another thread's does not", () => {
  const comma = useComma({
    prepare: {
      conversationId: "conv1",
      draftId: "draft1",
      updatedAt: 100,
      platform: "imessage",
      recipient: { name: "Jordan Lee", address: "(415) 555-0142" },
      attachments: [],
      path: "/c/conv1",
    },
  });
  const runId = RunId.make("run:1");
  // No user message starts the run, as when a schedule wakes the thread.
  const runs = [{ id: runId, rootNodeId: NodeId.make("node:1"), userMessageId: "message:1" }];
  const bot = harness([], runId, { botId: "chief-of-staff", runs });
  const plain = harness([], runId, { runs });
  const prepare = CommaDrafts.CommaDrafts.use((drafts) =>
    drafts.prepare(
      { to: "Jordan", text: "Running late", context: "The train was delayed" },
      { threadId },
    ),
  );
  return Effect.gen(function* () {
    const onBot = yield* Effect.provide(prepare, bot.layer);
    expect(onBot.card).toBe(true);
    expect(records(bot.dispatched)[0]).toMatchObject({ forkContext: "The train was delayed" });
    expect(JSON.stringify(comma.calls)).not.toContain("The train was delayed");
    expect(records(bot.dispatched).map((record) => [record.runId, record.draftStatus])).toEqual([
      [runId, "open"],
    ]);

    const onPlain = yield* Effect.provide(prepare, plain.layer);
    expect(onPlain.card).toBe(false);
    expect(records(plain.dispatched)).toEqual([]);
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

const registration = {
  conversationId: "conv1",
  draftId: "draft1",
  updatedAt: 100,
  recipientAddress: "(415) 555-0142",
};
const savedDraft = {
  conversationId: "conv1",
  draftId: "draft1",
  updatedAt: 100,
  source: "agent",
  text: "Running late",
  platform: "imessage",
  recipient: { name: "Jordan Lee", address: registration.recipientAddress },
  path: "/c/conv1",
  attachments: [],
};
const active = RunId.make("run:1");
const botThread = {
  botId: "chief-of-staff",
  runs: [{ id: active, rootNodeId: NodeId.make("node:1"), userMessageId: "message:1" }],
};

it.effect(
  "register reads the exact draft and revalidates a retry without replacing the card",
  () => {
    const comma = useComma({
      read: { ...savedDraft, text: " Exact ", attachments: [{ filename: "a.pdf" }] },
    });
    const items: Array<OrchestrationV2TurnItem> = [];
    const { layer, dispatched } = harness(items, active, botThread);
    return Effect.gen(function* () {
      const drafts = yield* CommaDrafts.CommaDrafts;
      expect((yield* drafts.register({ ...registration, context: "Private" }, threadId)).card).toBe(
        true,
      );
      const first = records(dispatched)[0]!;
      expect(first).toMatchObject({
        threadId,
        runId: active,
        ...expected,
        text: " Exact ",
        attachments: ["a.pdf"],
        recipientAddress: registration.recipientAddress,
        draftStatus: "open",
        forkContext: "Private",
      });
      expect((yield* drafts.register(registration, threadId)).card).toBe(true);
      expect(dispatched).toHaveLength(1);
      expect(comma.calls).toEqual(
        Array.from({ length: 2 }, () => ({ route: "read", body: registration })),
      );
    }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
  },
);

it.effect(
  "register rejects changed, foreign or user drafts even with a matching local card",
  () => {
    const { layer, dispatched } = harness([card], active, botThread);
    return Effect.gen(function* () {
      const drafts = yield* CommaDrafts.CommaDrafts;
      for (const change of [
        { conversationId: "another" },
        { draftId: "another" },
        { updatedAt: 101 },
        { recipient: { name: "Jordan Lee", address: "other" } },
        { source: "user" },
        { text: "different" },
        { path: "/c/other" },
      ]) {
        const comma = useComma({ read: { ...savedDraft, ...change } });
        yield* drafts
          .register(registration, threadId)
          .pipe(Effect.flip, Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
        expect(comma.calls).toEqual([{ route: "read", body: registration }]);
      }
      expect(dispatched).toEqual([]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("register requires an eligible run and never supersedes or reopens another card", () => {
  const comma = useComma({ read: savedDraft });
  return Effect.gen(function* () {
    for (const attempt of [
      harness([], null),
      harness([], active, { runs: botThread.runs }),
      harness([{ ...card, draftUpdatedAt: 99 } as OrchestrationV2TurnItem], active, botThread),
      harness(
        [{ ...card, draftStatus: "discarded" } as OrchestrationV2TurnItem],
        active,
        botThread,
      ),
    ]) {
      yield* CommaDrafts.CommaDrafts.use((drafts) => drafts.register(registration, threadId)).pipe(
        Effect.flip,
        Effect.provide(attempt.layer),
      );
      expect(attempt.dispatched).toEqual([]);
    }
    expect(comma.calls.map(({ route }) => route)).toEqual(["read", "read"]);
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

it.effect(
  "history follows the open card's conversation and version without changing the thread",
  () => {
    const comma = useComma({ history: { messages: [], nextCursor: "older" } });
    const { layer, dispatched, steered } = harness([card], null);
    return Effect.gen(function* () {
      const drafts = yield* CommaDrafts.CommaDrafts;
      const input = { threadId, turnItemId: card.id, expected };
      for (const invalid of [
        { ...input, threadId: ThreadId.make("other") },
        { ...input, expected: { ...expected, draftUpdatedAt: 99 } },
        { ...input, expected: { ...expected, draftId: "other" } },
      ]) {
        expect(yield* Effect.flip(drafts.history(invalid))).toHaveProperty(
          "_tag",
          "ForkCommaDraftError",
        );
      }
      expect(yield* drafts.history({ ...input, cursor: "before" })).toEqual({
        messages: [],
        nextCursor: "older",
      });
      expect(comma.calls).toEqual([
        {
          route: "history",
          body: { conversationId: "conv1", draftId: "draft1", updatedAt: 100, cursor: "before" },
        },
      ]);
      expect(dispatched).toEqual([]);
      expect(steered).toEqual([]);
    }).pipe(Effect.provide(layer), Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
  },
);

it.effect(
  "sending a draft on a running bot thread queues botInbox and never steers mid-turn",
  () => {
    const comma = useComma({ send: { status: "queued" } });
    const runningBot = harness([card], RunId.make("run:1"), { botId: "whoville" });
    const runningHuman = harness([card], RunId.make("run:1"));
    return Effect.gen(function* () {
      const botResult = yield* Effect.provide(
        CommaDrafts.CommaDrafts.use((drafts) =>
          drafts.act({
            threadId,
            turnItemId: card.id,
            expected,
            action: { type: "send", text: "Running late" },
          }),
        ),
        runningBot.layer,
      );
      expect(botResult.outcome).toBe("sent");
      expect(runningBot.steered).toEqual([]);
      const botInbox = runningBot.dispatched.find((command) => command.type === "thread.bot.inbox");
      expect(botInbox?.type === "thread.bot.inbox" && botInbox.add?.text).toContain(
        "sent your Comma draft to Jordan Lee (iMessage)",
      );

      const humanResult = yield* Effect.provide(
        CommaDrafts.CommaDrafts.use((drafts) =>
          drafts.act({
            threadId,
            turnItemId: card.id,
            expected,
            action: { type: "send", text: "Running late" },
          }),
        ),
        runningHuman.layer,
      );
      expect(humanResult.outcome).toBe("sent");
      expect(runningHuman.steered).toHaveLength(1);
      expect(runningHuman.dispatched.some((command) => command.type === "thread.bot.inbox")).toBe(
        false,
      );
    }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
  },
);

it.effect("snooze sets and clears forkSnoozedUntil locally without calling Comma", () => {
  const comma = useComma({ discard: { status: "discarded" } });
  const future = "2099-01-01T12:00:00.000Z";
  const snoozing = harness([card], null);
  const waking = harness([{ ...card, forkSnoozedUntil: future } as OrchestrationV2TurnItem], null);
  const discarding = harness(
    [{ ...card, forkSnoozedUntil: future } as OrchestrationV2TurnItem],
    null,
  );
  return Effect.gen(function* () {
    const snoozed = yield* Effect.provide(
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({
          threadId,
          turnItemId: card.id,
          expected,
          action: { type: "snooze", snoozedUntil: future },
        }),
      ),
      snoozing.layer,
    );
    expect(snoozed.outcome).toBe("snoozed");
    expect(comma.calls).toEqual([]);
    expect(records(snoozing.dispatched)[0]?.forkSnoozedUntil).toBe(future);

    const woken = yield* Effect.provide(
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({
          threadId,
          turnItemId: card.id,
          expected,
          action: { type: "snooze", snoozedUntil: null },
        }),
      ),
      waking.layer,
    );
    expect(woken.outcome).toBe("snoozed");
    expect(comma.calls).toEqual([]);
    expect(records(waking.dispatched)[0]?.forkSnoozedUntil).toBeUndefined();

    const discarded = yield* Effect.provide(
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({
          threadId,
          turnItemId: card.id,
          expected,
          action: { type: "discard" },
        }),
      ),
      discarding.layer,
    );
    expect(discarded.outcome).toBe("discarded");
    expect(records(discarding.dispatched)[0]?.draftStatus).toBe("discarded");
    expect(records(discarding.dispatched)[0]?.forkSnoozedUntil).toBeUndefined();
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

type Delivery = { state: string; at: number; attempt: number; reason?: string };
/**
 * The Comma that reports delivery, for conversation `conv1` and its one draft. Mirrors its `send` and
 * `status`; a test moves the conversation and the delivery along by assigning to `state`.
 */
const newComma = () => {
  const state = {
    draft: { updatedAt: 100, source: "agent" } as { updatedAt: number; source: string } | null,
    direct: true,
    delivery: null as Delivery | null,
    mine: null as { at: number } | null,
    theirs: null as { at: number; senderName: string } | null,
    /** The user's reply on its way out, which a send counts and `status` does not. */
    leaving: null as { at: number } | null,
    down: false,
    loseAnswer: false,
  };
  /** What left for a real person. */
  const queued: Array<{ text: unknown; attempt: unknown }> = [];
  const calls: Array<{ route: string; body: Record<string, any> }> = [];
  const send = (body: Record<string, any>) => {
    const last = state.delivery;
    const attempt = body.attempt ?? 1;
    const retrying = last?.state === "failed" && attempt === last.attempt + 1;
    if (last && !body.baseline) return { status: "queued" };
    if (last && !retrying) return { status: "existing", delivery: last };
    if (!retrying && !state.draft) return { status: "gone" };
    if (!retrying && state.draft!.updatedAt > body.baseUpdatedAt) {
      return { status: "changed", text: "Edited in Comma", updatedAt: state.draft!.updatedAt };
    }
    if (body.baseline && !body.allowChanged) {
      const mine = state.mine ?? state.leaving;
      if (mine) return { status: "conversation_changed", by: "me", ...mine };
      if (state.theirs) return { status: "conversation_changed", by: "them", ...state.theirs };
    }
    queued.push({ text: body.text, attempt });
    state.draft = null;
    state.delivery = { state: "sending", at: 0, attempt };
    return { status: "queued" };
  };
  const answer = (route: string, body: Record<string, any>): unknown => {
    switch (route) {
      case "status":
        return {
          items: (body.items as Array<Record<string, any>>).map((item) => {
            const newer = state.draft !== null && state.draft.updatedAt > item.updatedAt;
            return {
              key: item.key,
              draft: !state.draft
                ? "gone"
                : newer && state.draft.source === "agent"
                  ? "replaced"
                  : "current",
              edited: newer && state.draft?.source === "user",
              direct: state.direct,
              delivery: state.delivery,
              mine: state.mine,
              theirs: state.theirs,
            };
          }),
        };
      case "send":
        return send(body);
      case "discard":
        if (!state.draft) {
          return state.delivery
            ? { status: "existing", delivery: state.delivery }
            : { status: "gone" };
        }
        state.draft = null;
        return { status: "discarded" };
      case "update":
        if (!state.draft) {
          return state.delivery
            ? { status: "existing", delivery: state.delivery }
            : { status: "gone" };
        }
        state.draft = { updatedAt: 200, source: "user" };
        return { status: "saved", updatedAt: 200 };
      case "prepare":
        state.draft = { updatedAt: 300, source: "agent" };
        return {
          ...savedDraft,
          updatedAt: 300,
          baseline: { messageId: "m1", at: 250 },
          direct: state.direct,
        };
      default:
        throw new Error(`Unexpected ${route}`);
    }
  };
  const fetch = (async (input: string | URL, init?: RequestInit) => {
    const route = String(input).split("/comma/t3-drafts/")[1]!;
    const raw = init?.body;
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw as Uint8Array);
    const body = JSON.parse(text) as Record<string, any>;
    calls.push({ route, body });
    if (state.down) return reply({ error: "down" }, 500);
    const result = answer(route, body);
    return route === "send" && state.loseAnswer ? reply({ error: "lost" }, 502) : reply(result);
  }) as typeof globalThis.fetch;
  return { state, queued, calls, fetch };
};

const fresh = { ...card, baseline: { messageId: "m0", at: 50 } } as OrchestrationV2TurnItem;
const notes = (dispatched: ReadonlyArray<OrchestrationV2ServerCommand>) =>
  dispatched.flatMap((command) =>
    command.type === "thread.bot.inbox" && command.add ? [command.add.text] : [],
  );
/** One card on a bot thread, with the new Comma behind it. */
const scene = (item: OrchestrationV2TurnItem = fresh) => {
  const comma = newComma();
  const world = harness([item], null, { botId: "whoville" });
  const now = () => world.drafts()[0]!;
  return {
    ...world,
    comma,
    now,
    act: (action: Parameters<CommaDrafts.CommaDrafts["Service"]["act"]>[0]["action"]) =>
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({
          threadId,
          turnItemId: item.id,
          expected: { draftId: now().draftId, draftUpdatedAt: now().draftUpdatedAt },
          action,
        }),
      ),
    sync: CommaDrafts.CommaDrafts.use((drafts) => drafts.sync(undefined)),
    run: <A, E>(effect: Effect.Effect<A, E, CommaDrafts.CommaDrafts>) =>
      effect.pipe(
        Effect.provide(world.layer),
        Effect.provideService(FetchHttpClient.Fetch, comma.fetch),
      ),
  };
};
const sendUnseen = { type: "send", text: "Running late", seenMovedAt: null } as const;

it.effect("a send reads as sending until Comma confirms it, and only then is the bot told", () => {
  const { comma, dispatched, now, act, sync, run } = scene();
  return run(
    Effect.gen(function* () {
      expect((yield* act({ ...sendUnseen, text: "Running 10 min late" })).outcome).toBe("sent");
      expect(now()).toMatchObject({ draftStatus: "sent", draftDelivery: { state: "sending" } });
      yield* sync;
      expect(notes(dispatched)).toEqual([]);

      comma.state.delivery = { state: "sent", at: 5, attempt: 1 };
      yield* sync;
      expect(now()).toMatchObject({ draftStatus: "sent", draftDelivery: { state: "sent" } });
      comma.state.delivery = { state: "delivered", at: 9, attempt: 1 };
      yield* sync;
      expect(now().draftDelivery).toEqual({ state: "delivered", at: 9, attempt: 1 });
      expect(notes(dispatched)).toEqual([
        expect.stringContaining("after editing it. Sent text follows.]\n\nRunning 10 min late"),
      ]);
      expect(comma.queued).toEqual([{ text: "Running 10 min late", attempt: 1 }]);
    }),
  );
});

it.effect("a failed send reopens with the user's words and goes out once more on Try again", () => {
  const { comma, dispatched, now, act, sync, run } = scene();
  const today = useComma({ send: { status: "queued" } });
  return run(
    Effect.gen(function* () {
      yield* act({ ...sendUnseen, text: "Running 10 min late" });
      comma.state.delivery = { state: "failed", at: 0, attempt: 1, reason: "invalid_auth" };
      yield* sync;
      expect(now()).toMatchObject({
        draftStatus: "open",
        text: "Running 10 min late",
        draftDelivery: { state: "failed", reason: "invalid_auth" },
      });
      // Comma has no draft any more, so an edit stays on the card instead of closing it.
      expect((yield* act({ type: "save", text: "Running 15 min late" })).outcome).toBe("saved");
      expect(now()).toMatchObject({ draftStatus: "open", text: "Running 15 min late" });
      expect(comma.calls.some(({ route }) => route === "update")).toBe(false);

      yield* TestClock.adjust("11 minutes");
      yield* sync;
      yield* sync;
      expect(notes(dispatched)).toEqual([expect.stringContaining("has not sent it again")]);

      // A Comma rolled back to one that cannot retry would answer "queued" and send nothing.
      yield* act(sendUnseen).pipe(
        Effect.flip,
        Effect.provideService(FetchHttpClient.Fetch, today.fetch),
      );
      expect(now().draftStatus).toBe("open");

      yield* act({ ...sendUnseen, text: "Running 15 min late" });
      expect(comma.queued).toEqual([
        { text: "Running 10 min late", attempt: 1 },
        { text: "Running 15 min late", attempt: 2 },
      ]);
      // A slow answer about the first attempt must not reopen the card under the second.
      comma.state.delivery = { state: "failed", at: 0, attempt: 1 };
      yield* sync;
      expect(now()).toMatchObject({ draftStatus: "sent", draftDelivery: { state: "sending" } });
      comma.state.delivery = { state: "sent", at: 9, attempt: 2 };
      yield* sync;
      expect(notes(dispatched)).toHaveLength(2);
      expect(notes(dispatched)[1]).toContain("Running 15 min late");
    }),
  );
});

it.effect(
  "a send nobody can confirm stays closed, cannot be retried, and tells the bot nothing",
  () => {
    const { comma, dispatched, now, act, sync, run } = scene();
    return run(
      Effect.gen(function* () {
        yield* act(sendUnseen);
        comma.state.delivery = { state: "unknown", at: 1, attempt: 1 };
        yield* sync;
        expect(now()).toMatchObject({ draftStatus: "sent", draftDelivery: { state: "unknown" } });
        expect((yield* Effect.flip(act(sendUnseen))).reason).toBe("not_open");
        expect(comma.queued).toHaveLength(1);
        expect(notes(dispatched)).toEqual([]);
      }),
    );
  },
);

it.effect("a send whose answer was lost shows what went out, and is not sent again", () => {
  const { comma, now, act, sync, run } = scene();
  return run(
    Effect.gen(function* () {
      yield* sync;
      comma.state.loseAnswer = true;
      yield* Effect.flip(act({ ...sendUnseen, text: "Running 10 min late" }));
      yield* sync;
      expect(now()).toMatchObject({
        draftStatus: "sent",
        text: "Running 10 min late",
        draftDelivery: { state: "sending" },
      });
      expect(comma.queued).toHaveLength(1);
    }),
  );
});

it.effect("a reply from another app closes an untouched draft, and Reopen keeps it open", () => {
  const withFile = { ...fresh, attachments: ["set-times.pdf"] } as OrchestrationV2TurnItem;
  const { comma, dispatched, now, act, sync, run } = scene(withFile);
  return run(
    Effect.gen(function* () {
      comma.state.mine = { at: 120 };
      yield* sync;
      expect(now()).toMatchObject({ draftStatus: "discarded", repliedAt: 120 });
      expect(notes(dispatched)).toEqual([
        expect.stringContaining("This does not mark any other task as done."),
      ]);

      // Its files are still with the draft in Comma, so nothing is prepared again.
      expect((yield* act({ type: "restore" })).outcome).toBe("restored");
      expect(comma.calls.some(({ route }) => route === "prepare")).toBe(false);
      comma.state.mine = { at: 140 };
      yield* sync;
      expect(now()).toMatchObject({ draftStatus: "open", moved: { by: "me", at: 140 } });
      expect(notes(dispatched)).toHaveLength(1);
      yield* TestClock.adjust("2 seconds");
      expect((yield* act({ ...sendUnseen, seenMovedAt: 140 })).outcome).toBe("sent");
      expect(comma.queued).toHaveLength(1);
    }),
  );
});

it.effect("a reply never closes a group's draft, an edited one, or one from before baselines", () =>
  Effect.gen(function* () {
    for (const kind of [
      "group",
      "edited in T3",
      "edited in Comma",
      "older card",
      "linked question",
    ]) {
      const { comma, dispatched, now, act, sync, run } = scene(
        kind === "older card"
          ? card
          : kind === "linked question" && fresh.type === "comma_draft"
            ? {
                ...fresh,
                forkQuestion: {
                  id: "decision-1",
                  header: "Time",
                  question: "When?",
                  options: [],
                  forkFacts: {
                    replyConversationId: "j57sk123abc45d67e89fg012h3ij456k",
                    replySince: 100,
                  },
                },
              }
            : fresh,
      );
      yield* run(
        Effect.gen(function* () {
          if (kind === "group") comma.state.direct = false;
          if (kind === "edited in T3") {
            yield* sync;
            yield* act({ type: "save", text: "Running 10 min late" });
          }
          if (kind === "edited in Comma") comma.state.draft = { updatedAt: 150, source: "user" };
          comma.state.mine = { at: 250 };
          yield* sync;
          expect(now(), kind).toMatchObject({ draftStatus: "open", moved: { by: "me", at: 250 } });
          expect(notes(dispatched), kind).toHaveLength(kind === "older card" ? 0 : 1);
        }),
      );
    }
  }),
);

it.effect(
  "nothing goes into a conversation that moved on until the user has seen that it did",
  () => {
    const { comma, now, act, run } = scene();
    return run(
      Effect.gen(function* () {
        comma.state.theirs = { at: 120, senderName: "Sam" };
        const edited = { ...sendUnseen, text: "Running 10 min late" };
        expect(yield* act(edited)).toEqual({
          outcome: "changed",
          moved: { by: "them", at: 120, senderName: "Sam" },
        });
        expect(now()).toMatchObject({
          draftStatus: "open",
          moved: { at: 120 },
          text: "Running late",
        });

        // Sam wrote once more while the line about the first message was on screen.
        comma.state.theirs = { at: 130, senderName: "Sam" };
        yield* TestClock.adjust("2 seconds");
        expect((yield* act({ ...edited, seenMovedAt: 120 })).outcome).toBe("changed");
        // Then the user's own reply is on its way out, which only a send can tell yet.
        comma.state.theirs = null;
        comma.state.leaving = { at: 140 };
        expect((yield* act(edited)).moved).toEqual({ by: "me", at: 140 });
        // The second half of a double click, before anybody could read the line.
        yield* TestClock.adjust("300 millis");
        expect((yield* act({ ...edited, seenMovedAt: 140 })).outcome).toBe("changed");
        expect(comma.queued).toEqual([]);
        yield* TestClock.adjust("2 seconds");
        expect((yield* act({ ...edited, seenMovedAt: 140 })).outcome).toBe("sent");
        expect(comma.queued).toEqual([{ text: "Running 10 min late", attempt: 1 }]);
      }),
    );
  },
);

it.effect("an installed phone app, which cannot show the line, reads it as an error once", () => {
  const { comma, act, sync, run } = scene();
  const send = { type: "send", text: "Running late" } as const;
  return run(
    Effect.gen(function* () {
      comma.state.theirs = { at: 120, senderName: "Sam" };
      // The card already carries the line, but this app never drew it.
      yield* sync;
      yield* TestClock.adjust("2 seconds");
      const refused = yield* Effect.flip(act(send));
      expect(refused.message).toContain("Sam wrote again after this was written. Press Send again");
      yield* Effect.flip(act(send));
      expect(comma.queued).toEqual([]);
      yield* TestClock.adjust("2 seconds");
      expect((yield* act(send)).outcome).toBe("sent");
      expect(comma.queued).toHaveLength(1);
    }),
  );
});

it.effect("a card from before baselines closes quietly once its draft is gone from Comma", () => {
  const { comma, dispatched, now, sync, run } = scene(card);
  return run(
    Effect.gen(function* () {
      comma.state.draft = null;
      comma.state.mine = { at: 250 };
      yield* sync;
      expect(now().draftStatus).toBe("discarded");
      expect(notes(dispatched)).toEqual([]);
    }),
  );
});

it.effect("a newer draft from any bot closes the older card", () => {
  const { comma, now, sync, run } = scene();
  const other = ThreadId.make("thread:other-bot");
  const elsewhere = { ...fresh, threadId: other } as OrchestrationV2TurnItem;
  const world = harness([elsewhere], active, botThread);
  return Effect.gen(function* () {
    // Another T3 machine prepared it, so only Comma knows.
    comma.state.draft = { updatedAt: 180, source: "agent" };
    yield* run(sync);
    expect(now().draftStatus).toBe("superseded");

    yield* CommaDrafts.CommaDrafts.use((drafts) =>
      drafts.prepare({ to: "conv1", text: "Leaving now" }, { threadId }),
    ).pipe(Effect.provide(world.layer));
    expect(world.drafts().map((item) => [item.threadId, item.draftStatus])).toEqual([
      [other, "superseded"],
      [threadId, "open"],
    ]);
    expect(world.drafts()[1]!.baseline).toEqual({ messageId: "m1", at: 250 });
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});

it.effect(
  "a Comma that goes down changes no card, and one updated while T3 runs is noticed",
  () => {
    const { comma, dispatched, now, act, sync, run } = scene();
    const today = useComma({ update: { status: "saved", updatedAt: 200 } });
    return run(
      Effect.gen(function* () {
        const before = now();
        comma.state.mine = { at: 120 };
        comma.state.down = true;
        yield* sync;
        // Whether this Comma would refuse a stale send is unknown, so nothing is sent.
        yield* Effect.flip(act(sendUnseen));
        expect(now()).toEqual(before);
        expect(dispatched).toEqual([]);

        yield* Effect.provideService(
          act({ type: "save", text: "Running late!" }),
          FetchHttpClient.Fetch,
          today.fetch,
        );
        expect(now().text).toBe("Running late!");
        comma.state.down = false;
        yield* sync;
        expect(now().moved).toEqual({ by: "me", at: 120 });
      }),
    );
  },
);

it.effect(
  "the regular sync settles a send by itself and asks nothing without a card to ask about",
  () => {
    const { comma, now, act, run } = scene();
    return run(
      Effect.scoped(
        Effect.gen(function* () {
          yield* CommaDrafts.CommaDrafts.use((drafts) => drafts.start());
          yield* act(sendUnseen);
          comma.state.delivery = { state: "delivered", at: 1, attempt: 1 };
          yield* TestClock.adjust("2 minutes");
          expect(now().draftDelivery?.state).toBe("delivered");
        }),
      ),
    );
  },
);

it.effect("distinguishes 409 agent_draft conflicts (with existingNote) from user_draft", () => {
  const { layer } = harness([], RunId.make("run:1"));
  const fetchConflict = (body: unknown) =>
    (async () => reply(body, 409)) as unknown as typeof globalThis.fetch;
  return Effect.gen(function* () {
    const agentConflict = yield* CommaDrafts.CommaDrafts.use((drafts) =>
      drafts.prepare({ to: "conv1", text: "Hi there", note: "Pluto PLUTO-1" }, { threadId }),
    ).pipe(
      Effect.provideService(
        FetchHttpClient.Fetch,
        fetchConflict({ error: "agent_draft", existingNote: "Social SOC-7" }),
      ),
      Effect.flip,
    );
    expect(agentConflict.reason).toBe("agent_draft");
    expect(agentConflict.message).toContain('Existing draft: "Social SOC-7"');

    const userConflict = yield* CommaDrafts.CommaDrafts.use((drafts) =>
      drafts.prepare({ to: "conv1", text: "Hi there", note: "Pluto PLUTO-1" }, { threadId }),
    ).pipe(
      Effect.provideService(FetchHttpClient.Fetch, fetchConflict({ error: "user_draft" })),
      Effect.flip,
    );
    expect(userConflict.reason).toBe("user_draft");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "wakeOnSend queues one run with the edited sent text and conversation id, never interrupts, and survives restarts",
  () => {
    const comma = newComma();
    const sharedCards: Array<OrchestrationV2TurnItem> = [];
    const world1 = harness(sharedCards, active, botThread);
    const runWith = <A, E>(
      world: ReturnType<typeof harness>,
      effect: Effect.Effect<A, E, CommaDrafts.CommaDrafts>,
    ) =>
      effect.pipe(
        Effect.provide(world.layer),
        Effect.provideService(FetchHttpClient.Fetch, comma.fetch),
      );
    return Effect.gen(function* () {
      yield* runWith(
        world1,
        CommaDrafts.CommaDrafts.use((drafts) =>
          drafts.prepare(
            { to: "conv1", text: "See you at 2", context: "Move call", wakeOnSend: true },
            { threadId },
          ),
        ),
      );
      const prepared = world1.drafts()[0]!;
      expect(prepared.wakeOnSend).toBe(true);

      // Edit and send while a run is active on the bot thread; pending delivery must not wake yet.
      expect(
        (yield* runWith(
          world1,
          CommaDrafts.CommaDrafts.use((drafts) =>
            drafts.act({
              threadId,
              turnItemId: prepared.id,
              expected: { draftId: prepared.draftId, draftUpdatedAt: prepared.draftUpdatedAt },
              action: { type: "send", text: "See you at 3", seenMovedAt: null },
            }),
          ),
        )).outcome,
      ).toBe("sent");
      expect(world1.sent).toEqual([]);
      expect(notes(world1.dispatched)).toEqual([]);

      // Simulate a server restart before confirmation: persisted card still carries wakeOnSend.
      const world2 = harness(sharedCards, active, botThread);
      comma.state.delivery = { state: "sent", at: 5, attempt: 1 };
      yield* runWith(
        world2,
        CommaDrafts.CommaDrafts.use((drafts) => drafts.sync(undefined)),
      );
      expect(world2.sent).toHaveLength(1);
      expect(world2.sent[0]).toMatchObject({
        mode: "queue",
        text: expect.stringContaining("conversation conv1"),
      });
      expect(world2.sent[0]!.text).toContain(
        "after editing it. Sent text follows.]\n\nSee you at 3",
      );
      expect(notes(world2.dispatched)).toEqual([]);

      // Subsequent delivery transition and another restart must not wake a second time.
      const world3 = harness(sharedCards, null, botThread);
      for (const id of world2.seen) world3.seen.add(id);
      comma.state.delivery = { state: "delivered", at: 9, attempt: 1 };
      yield* runWith(
        world3,
        CommaDrafts.CommaDrafts.use((drafts) => drafts.sync(undefined)),
      );
      expect(world3.sent).toEqual([]);

      // Even if a crash happened after waking and before recording `sent`, the same commandId deduplicates it.
      const unrecordedCard = {
        ...sharedCards[0]!,
        draftDelivery: { state: "sending", at: 1, attempt: 1 },
      } as OrchestrationV2TurnItem;
      const world4 = harness([unrecordedCard], null, botThread);
      for (const id of world2.seen) world4.seen.add(id);
      yield* runWith(
        world4,
        CommaDrafts.CommaDrafts.use((drafts) => drafts.sync(undefined)),
      );
      expect(world4.sent).toEqual([]);
      expect(world4.drafts()[0]!.draftDelivery?.state).toBe("delivered");
    });
  },
);

it.effect(
  "wakeOnSend does not wake on failed or unknown sends, and wakes once when a retry confirms",
  () => {
    const wakeCard = { ...fresh, wakeOnSend: true } as OrchestrationV2TurnItem;
    const { comma, dispatched, sent, act, sync, run } = scene(wakeCard);
    return run(
      Effect.gen(function* () {
        yield* act({ ...sendUnseen, text: "First try" });
        comma.state.delivery = { state: "failed", at: 0, attempt: 1, reason: "invalid_auth" };
        yield* sync;
        expect(sent).toEqual([]);

        // Failure note after 11 minutes goes to the passive inbox, never waking as sent.
        yield* TestClock.adjust("11 minutes");
        yield* sync;
        expect(sent).toEqual([]);
        expect(notes(dispatched)).toEqual([expect.stringContaining("did not go out")]);

        // Retry goes unknown first: still must not wake.
        yield* act({ ...sendUnseen, text: "Second try" });
        comma.state.delivery = { state: "unknown", at: 2, attempt: 2 };
        yield* sync;
        expect(sent).toEqual([]);

        // Confirmed on attempt 2: wakes once with the retried text and attempt-2 commandId.
        comma.state.delivery = { state: "sent", at: 9, attempt: 2 };
        yield* sync;
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
          mode: "queue",
          commandId: expect.stringContaining("comma-draft-sent-2:"),
          text: expect.stringContaining("Second try"),
        });
        expect(sent[0]!.text).toContain("conversation conv1");
      }),
    );
  },
);

it.effect("discarding a wakeOnSend draft wakes nothing, and restoring preserves wakeOnSend", () => {
  const wakeCard = { ...fresh, wakeOnSend: true } as OrchestrationV2TurnItem;
  const { comma, sent, now, act, run } = scene(wakeCard);
  comma.state.draft = { updatedAt: 100, source: "agent" };
  return run(
    Effect.gen(function* () {
      expect((yield* act({ type: "discard" })).outcome).toBe("discarded");
      expect(sent).toEqual([]);

      expect((yield* act({ type: "restore" })).outcome).toBe("restored");
      expect(now().wakeOnSend).toBe(true);
      expect(sent).toEqual([]);
    }),
  );
});
