// fork: comma-drafts
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  NodeId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2TurnItem,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";

import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as CommaDrafts from "./CommaDrafts.ts";

const threadId = ThreadId.make("thread:drafts");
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
  draftId: "draft1",
  draftUpdatedAt: 100,
  platform: "imessage",
  recipientName: "Jordan Lee",
  recipientAddress: "(415) 555-0142",
  text: "Running late",
  attachments: [],
  url: "https://comma.test/c/conv1",
  draftStatus: "open",
} as unknown as OrchestrationV2TurnItem;

/** Comma answers each route from `answers`; every call is kept. */
const useComma = (answers: Record<string, unknown>) => {
  const calls: Array<{ route: string; body: Record<string, unknown> }> = [];
  const fetch = (async (input: string | URL, init?: RequestInit) => {
    const route = String(input).split("/comma/t3-drafts/")[1]!;
    const raw = init?.body;
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw as Uint8Array);
    calls.push({ route, body: JSON.parse(text) });
    return new Response(JSON.stringify(answers[route]), { status: 200 });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
};

const harness = (
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  activeRunId: RunId | null,
  thread: { readonly botId?: string; readonly runs?: ReadonlyArray<unknown> } = {},
) => {
  const dispatched: Array<OrchestrationV2ServerCommand> = [];
  const steered: Array<string> = [];
  const threads = Layer.mock(Threads.ThreadManagementService)({
    getThreadRecords: () =>
      Effect.succeed({ turnItems: items, runs: thread.runs ?? [], messages: [] }) as never,
    getThreadShell: () =>
      Effect.succeed({
        projectId: ProjectId.make("project:1"),
        activeRunId,
        botId: thread.botId ?? null,
      }) as never,
    dispatch: (command) => Effect.sync(() => void dispatched.push(command)) as never,
    sendToThread: (input) => Effect.sync(() => void steered.push(input.text)) as never,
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
        SecureRandom.layerWebCrypto,
        NodeServices.layer,
        FetchHttpClient.layer,
      ),
    ),
  );
  return { layer, dispatched, steered };
};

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

it.effect("a draft edited in Comma since the card loaded sends nothing and shows that text", () => {
  const comma = useComma({ send: { status: "changed", text: "Edited in Comma", updatedAt: 200 } });
  const { layer, dispatched } = harness([card], RunId.make("run:1"));
  return Effect.gen(function* () {
    const drafts = yield* CommaDrafts.CommaDrafts;
    const result = yield* drafts.act({
      threadId,
      turnItemId: card.id,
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
        drafts.act({ threadId, turnItemId: card.id, action: { type: "send", text: "x" } }),
      ),
      sent.layer,
    );
    expect(gone.outcome).toBe("gone");
    expect(records(sent.dispatched).map((record) => record.draftStatus)).toEqual(["discarded"]);

    const back = yield* Effect.provide(
      CommaDrafts.CommaDrafts.use((drafts) =>
        drafts.act({ threadId, turnItemId: card.id, action: { type: "restore" } }),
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

it.effect("a sent card cannot be sent again", () => {
  const comma = useComma({});
  const { layer } = harness([{ ...card, draftStatus: "sent" } as OrchestrationV2TurnItem], null);
  return Effect.gen(function* () {
    const drafts = yield* CommaDrafts.CommaDrafts;
    const error = yield* drafts
      .act({ threadId, turnItemId: card.id, action: { type: "send", text: "again" } })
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
    drafts.prepare({ to: "Jordan", text: "Running late" }, { threadId }),
  );
  return Effect.gen(function* () {
    const onBot = yield* Effect.provide(prepare, bot.layer);
    expect(onBot.card).toBe(true);
    expect(records(bot.dispatched).map((record) => [record.runId, record.draftStatus])).toEqual([
      [runId, "open"],
    ]);

    const onPlain = yield* Effect.provide(prepare, plain.layer);
    expect(onPlain.card).toBe(false);
    expect(records(plain.dispatched)).toEqual([]);
  }).pipe(Effect.provideService(FetchHttpClient.Fetch, comma.fetch));
});
