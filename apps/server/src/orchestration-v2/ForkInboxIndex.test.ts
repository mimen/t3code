import { assert, it } from "@effect/vitest";
import type { ForkBotItem, ForkBotReport } from "@t3tools/contracts/forkBots";
import type { ForkBriefing } from "@t3tools/contracts/forkBriefings";
import { forkInboxItemRequestId } from "@t3tools/contracts/forkInbox";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { makeForkBotQueue } from "./ForkBotQueue.ts";
import { findForkBriefingRender } from "./ForkBriefings.ts";
import { makeForkInboxIndex } from "./ForkInboxIndex.ts";

const AT = "2026-12-03T10:00:00.000Z";
const item = (id: string, more: Partial<ForkBotItem> = {}): ForkBotItem => ({
  id,
  kind: "decide",
  summary: `Accept ${id}`,
  question: `Accept ${id}?`,
  context: "It arrived **today**.",
  options: [
    { label: "Accept", description: "Reply yes" },
    { label: "Hold", description: "Ask again" },
  ],
  ...more,
});

const briefing = (id: string, report: string, at: string, doneAt?: string): ForkBriefing => ({
  id,
  report,
  takeaway: "One sentence.",
  attachmentId: `${id}-html`,
  height: 900,
  at,
  ...(doneAt ? { doneAt } : {}),
});

it.layer(SqlitePersistence.layerMemory)("ForkInboxIndex", (it) => {
  it.effect("lists only what bots ask now, and opens the exact version listed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const thread = (id: string, state: object, report?: Partial<ForkBotReport>) =>
        sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, archived_at, deleted_at, payload_json
          ) VALUES (${id}, 'project-1', ${id}, 'codex', 'full-access', 'default', ${AT}, ${AT}, NULL,
            NULL, ${JSON.stringify({
              ...state,
              botReport: report && { asks: 0, status: "", due: false, reportedAt: AT, ...report },
            })})`;
      const request = (
        threadId: string,
        id: string,
        question: Partial<OrchestrationV2UserInputQuestion>,
        closed?: object,
      ) =>
        Effect.all([
          sql`INSERT INTO orchestration_v2_projection_runtime_requests (
              runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json
            ) VALUES (${id}, ${threadId}, ${`node:${id}`}, 'user_input',
              ${closed ? "resolved" : "pending"}, ${AT},
              ${JSON.stringify({ responseCapability: { type: "message" } })})`,
          sql`INSERT INTO orchestration_v2_projection_turn_items (
              turn_item_id, thread_id, node_id, ordinal, type, status, updated_at, payload_json
            ) VALUES (${`item:${id}`}, ${threadId}, ${`node:${id}`}, 1, 'user_input_request',
              ${closed ? "completed" : "waiting"}, ${AT}, ${JSON.stringify({
                id: `item:${id}`,
                threadId,
                runId: null,
                nodeId: `node:${id}`,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status: "waiting",
                title: null,
                startedAt: AT,
                completedAt: null,
                updatedAt: AT,
                ...closed,
                type: "user_input_request",
                requestId: id,
                questions: [
                  {
                    id: "decision-1",
                    header: "Tent",
                    question: "Accept the tent quote?",
                    options: [],
                    forkRevision: 1,
                    ...question,
                  },
                ],
              })})`,
        ]);
      yield* thread(
        "talent",
        { botId: "talent" },
        {
          items: [
            item("held", { quiet: true, title: "Price the pass", waiting: { who: "Mimi" } }),
            item("asked"),
          ],
          updates: [{ id: "u1", text: "Ana booked Friday", at: AT }],
          briefings: [
            {
              ...briefing("fees-nov", "Fees", "2026-11-01T10:00:00.000Z"),
              requests: ["paid", "dropped"],
            },
            {
              ...briefing("holds", "Holds", "2026-11-02T10:00:00.000Z", AT),
              requests: ["asked", "held"],
            },
            {
              ...briefing("fees-dec", "Fees", "2026-12-01T10:00:00.000Z"),
              requests: ["held", "fork:inbox:direct:0"],
            },
          ],
          withdrawnItems: [{ item: item("dropped"), at: AT }],
        },
      );
      yield* thread(
        "talent-helper",
        { botId: "talent", settledOverride: "settled" },
        { items: [item("stale")] },
      );
      yield* thread(
        "mine",
        { botId: null },
        { items: [item("copy")], briefings: [briefing("copy", "Copy", AT, AT)] },
      );
      yield* thread("started", { settledOverride: "settled" });
      yield* request("talent", "fork:inbox:tent:0", {
        forkReportItemId: "asked",
        forkContext: "Long private context.",
        forkReportDue: "2026-12-05",
        forkThreadId: ThreadId.make("started"),
      });
      yield* request("mine", "fork:inbox:mine:0", {});
      const link = (key: string) => ({ threadId: ThreadId.make("talent"), key });
      yield* thread(
        "chief",
        { botId: "chief" },
        {
          today: {
            day: "1970-01-01",
            timeZone: "UTC",
            at: "1970-01-01T00:00:00.000Z",
            headline: "Book the show",
            lines: [
              {
                id: "decide",
                title: "Set the price",
                why: "Doors open soon",
                section: "focus",
                links: [link("held"), link("paid"), link("unknown")],
              },
            ],
          },
        },
      );
      const over = { status: "completed", completedAt: AT };
      yield* request("talent", "fork:inbox:item:paid", { forkReportItemId: "paid" }, over);
      yield* request("talent", "fork:inbox:direct:0", { forkFacts: { title: "Rent it" } }, over);

      const index = yield* makeForkInboxIndex;
      const list = yield* index.list();
      assert.deepStrictEqual(list.today?.closed, [link("paid")]);
      assert.deepStrictEqual(
        list.rows.map(({ title, itemId, reported, due, waiting, startedThreadId }) => ({
          title,
          itemId,
          reported,
          due,
          waiting: waiting?.who,
          startedThreadId,
        })),
        [
          // The thread it was taken into has finished, so it is back in the list.
          {
            title: "Accept the tent quote",
            itemId: "asked",
            reported: undefined,
            due: "2026-12-05",
            waiting: undefined,
            startedThreadId: undefined,
          },
          {
            title: "Price the pass",
            itemId: "held",
            reported: true,
            due: undefined,
            waiting: "Mimi",
            startedThreadId: undefined,
          },
        ],
      );
      assert.deepStrictEqual(
        list.updates.map(({ text, botId }) => [text, botId]),
        [["Ana booked Friday", "talent"]],
      );
      assert.notInclude(JSON.stringify(list), "private context");
      const ids = (rows: typeof list.briefings) => rows?.map(({ id, botId }) => [id, botId]);
      assert.deepStrictEqual(ids(list.briefings), [["fees-dec", "talent"]]);
      const past = yield* index.briefings({ threadId: ThreadId.make("talent") });
      assert.deepStrictEqual(ids(past.briefings), [
        ["holds", "talent"],
        ["fees-nov", "talent"],
      ]);
      // A finished series is reached from the history once nothing of it is in the list.
      assert.deepStrictEqual(ids((yield* index.history()).briefings), [["holds", "talent"]]);
      // A thread that is no longer a bot keeps its old copy to itself.
      assert.isEmpty((yield* index.briefings({ threadId: ThreadId.make("mine") })).briefings);

      const threadId = ThreadId.make("talent");
      const key = forkInboxItemRequestId(threadId, item("held"));
      assert.strictEqual(list.rows[1]?.key, key);
      const opened = yield* index.item({ threadId, key });
      assert.strictEqual(
        opened.item?.type === "user_input_request" && opened.item.questions[0]?.forkContext,
        "It arrived **today**.",
      );
      // A briefing names a question by an id that stays, and the question finds the newest one.
      const named = (id: string) =>
        Effect.map(index.item({ threadId, key: id }), ({ item: found, title, briefing: by }) => [
          found?.type === "user_input_request" ? found.requestId : null,
          found?.status,
          title,
          by?.id,
        ]);
      assert.deepStrictEqual(opened.briefing?.id, "fees-dec");
      assert.deepStrictEqual(list.briefings?.[0]?.requests, ["held", "fork:inbox:direct:0"]);
      assert.deepStrictEqual(yield* named("held"), [key, "waiting", "Price the pass", "fees-dec"]);
      assert.deepStrictEqual(yield* named("asked"), [
        "fork:inbox:tent:0",
        "waiting",
        "Accept the tent quote",
        "holds",
      ]);
      assert.deepStrictEqual(yield* named("paid"), [
        "fork:inbox:item:paid",
        "completed",
        "Accept the tent quote",
        "fees-nov",
      ]);
      assert.deepStrictEqual(yield* named("fork:inbox:direct:0"), [
        "fork:inbox:direct:0",
        "completed",
        "Rent it",
        "fees-dec",
      ]);
      assert.deepStrictEqual((yield* named("dropped")).slice(1), [
        "cancelled",
        "Accept dropped",
        "fees-nov",
      ]);
      const changed = forkInboxItemRequestId(threadId, item("held", { question: "Accept both?" }));
      assert.isNull((yield* index.item({ threadId, key: changed })).item);

      // Phones from before this list keep what they had.
      const { entries } = yield* yield* makeForkBotQueue;
      assert.deepStrictEqual(
        entries.map((entry) => entry.item.id),
        ["asked"],
      );
    }),
  );

  it.effect("finds a report's page only as an HTML render of the bot's own thread", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tool = (threadId: string, id: string, toolName: string, output: object) =>
        sql`INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json,
            inline_work_output
          ) VALUES (${id}, ${threadId}, 1, 'dynamic_tool', 'completed', ${AT},
            ${JSON.stringify({ type: "dynamic_tool", toolName, output })}, 1)`;
      const page = (threadId: string, n: number) =>
        `${threadId}-0000000${n}-0000-4000-8000-000000000000-html`;
      const render = (attachmentId: string) => ({
        htmlRender: { attachmentId, title: "Usage", height: 900, heights: [[375, 1200]] },
        message: "Shown",
      });
      const models = ThreadId.make("models");
      yield* tool("models", "own", "mcp__t3-code__html_render", render(page("models", 1)));
      yield* tool("other", "theirs", "mcp__t3-code__html_render", render(page("other", 2)));
      yield* tool("models", "quoted", "mcp__t3-code__t3_thread_read", render(page("models", 3)));

      const find = findForkBriefingRender(sql, undefined);
      assert.deepStrictEqual(yield* find(models, page("models", 1)), {
        attachmentId: page("models", 1),
        title: "Usage",
        height: 900,
        heights: [[375, 1200]],
      });
      assert.isUndefined(yield* find(models, page("other", 2)));
      assert.isUndefined(yield* find(models, page("models", 3)));
    }),
  );
});

it.effect(
  "follows reopened Today links while open and once closed, and closes declined/cancelled secrets",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const AT_LATER = "2026-12-01T12:00:00.000Z";
      const threadRow = (id: string, botId: string, botReport?: Record<string, unknown>) =>
        sql`INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES (
          ${id}, 'project-1', ${id}, 'codex', 'full-access', 'default', '2026-12-01T00:00:00.000Z', ${AT_LATER},
          ${JSON.stringify({
            id,
            botId,
            ...(botReport
              ? {
                  botReport: {
                    asks: 0,
                    status: "",
                    due: false,
                    reportedAt: AT_LATER,
                    ...botReport,
                  },
                }
              : {}),
          })}
        )`;
      const insertItem = (
        threadId: string,
        id: string,
        ordinal: number,
        type: "user_input_request" | "secret_request",
        status: string,
        payload: Record<string, unknown>,
      ) =>
        sql`INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, node_id, ordinal, type, status, updated_at, payload_json
        ) VALUES (
          ${id}, ${threadId}, ${`node:${id}`}, ${ordinal}, ${type}, ${status}, ${AT_LATER},
          ${JSON.stringify(payload)}
        )`;
      const insertRuntime = (
        threadId: string,
        requestId: string,
        itemId: string,
        status: "pending" | "resolved",
      ) =>
        sql`INSERT INTO orchestration_v2_projection_runtime_requests (
          runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json
        ) VALUES (
          ${requestId}, ${threadId}, ${`node:${itemId}`}, 'user_input', ${status}, ${AT_LATER}, '{}'
        )`;

      const tid = ThreadId.make("today-reopen-bot");
      const link = (key: string) => ({ threadId: tid, key });
      yield* threadRow(tid, "ops");
      yield* threadRow("today-chief", "chief", {
        today: {
          day: "1970-01-01",
          timeZone: "UTC",
          at: "1970-01-01T00:00:00.000Z",
          headline: "Today checks",
          lines: [
            {
              id: "reopen-live",
              title: "Reopened still open",
              why: "Taken back",
              section: "focus",
              links: [link("talk:live-1")],
            },
            {
              id: "reopen-done",
              title: "Reopened then answered",
              why: "Answered second time",
              section: "focus",
              links: [link("fork:inbox:done:1")],
            },
            {
              id: "secrets",
              title: "Declined and cancelled secrets",
              why: "No longer pending",
              section: "focus",
              links: [link("sec:declined"), link("sec:cancelled")],
            },
          ],
        },
      });

      // Reopened question whose replacement (fork:inbox:live:2) is still open in rows.
      yield* insertItem(tid, "item:live:1", 1, "user_input_request", "completed", {
        requestId: "fork:inbox:live:1",
        forkTalk: { id: "talk:live-1", turns: [] },
        forkReopenedAs: "fork:inbox:live:2",
        questions: [{ id: "q1", header: "H", question: "Live?", options: [] }],
      });
      yield* insertItem(tid, "item:live:2", 2, "user_input_request", "waiting", {
        requestId: "fork:inbox:live:2",
        questions: [{ id: "q1", header: "H", question: "Live?", options: [] }],
      });
      yield* insertRuntime(tid, "fork:inbox:live:2", "item:live:2", "pending");

      // Reopened question whose replacement (fork:inbox:done:2) was answered.
      yield* insertItem(tid, "item:done:1", 3, "user_input_request", "completed", {
        requestId: "fork:inbox:done:1",
        forkReopenedAs: "fork:inbox:done:2",
        questions: [{ id: "q2", header: "H", question: "Done?", options: [] }],
      });
      yield* insertItem(tid, "item:done:2", 4, "user_input_request", "completed", {
        requestId: "fork:inbox:done:2",
        questions: [{ id: "q2", header: "H", question: "Done?", options: [] }],
      });

      // Declined and cancelled secret requests.
      yield* insertItem(tid, "sec:declined", 5, "secret_request", "completed", {
        secretStatus: "declined",
        label: "API key",
      });
      yield* insertItem(tid, "sec:cancelled", 6, "secret_request", "cancelled", {
        secretStatus: "cancelled",
        label: "Token",
      });

      const index = yield* makeForkInboxIndex;
      const list = yield* index.list();
      // Live reopened link remaps to the active replacement requestId so it is not stranded.
      assert.deepStrictEqual(list.today?.lines[0]?.links, [link("fork:inbox:live:2")]);
      // Answered replacement + declined/cancelled secrets all appear in closed.
      assert.deepStrictEqual(list.today?.closed, [
        link("fork:inbox:done:1"),
        link("sec:declined"),
        link("sec:cancelled"),
      ]);
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
