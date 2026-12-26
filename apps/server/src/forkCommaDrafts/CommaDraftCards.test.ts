import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as CommaDraftCards from "./CommaDraftCards.ts";

const layerTest = CommaDraftCards.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
const AT = "2026-12-22T09:00:00.000Z";
const delivery = (state: string, at: number) => ({ draftDelivery: { state, at } });

it.layer(layerTest)("comma draft cards", (it) => {
  it.effect("only open questions owned by a bot follow replies, once per conversation", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const cards = yield* CommaDraftCards.CommaDraftCards;
      const facts = { replyConversationId: "j57sk123abc45d67e89fg012h3ij456k", replySince: 40 };
      const reported = { ...facts, replyConversationId: "k57sk123abc45d67e89fg012h3ij456k" };
      const draft = { ...facts, replyConversationId: "m57sk123abc45d67e89fg012h3ij456k" };
      const report = {
        items: [
          { id: "live", ...facts },
          { id: "report-only", ...reported },
          { id: "promoted", ...facts, replySince: 10 },
          { id: "later", ...facts, replySince: 5, snoozedUntil: "2099-01-01T00:00:00.000Z" },
        ],
      };
      for (const id of ["bot", "archived", "ordinary", "settled"]) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, archived_at, payload_json)
          VALUES (${id}, 'project:1', ${id}, 'codex', 'full-access', 'default', ${AT}, ${AT},
            ${id === "archived" ? AT : null}, ${JSON.stringify({
              botId: id === "ordinary" ? null : "bookings",
              ...(id === "settled" ? { settledOverride: "settled" } : {}),
              botReport: report,
            })})`;
      }
      for (const [id, q] of Object.entries({
        current: { forkFacts: { ...facts, replySince: 30 } },
        promoted: { forkReportItemId: "promoted", forkThreadId: "taken", forkFacts: facts },
        closed: { forkFacts: { ...facts, replySince: 1 } },
        unlinked: { forkContext: facts.replyConversationId },
      })) {
        const requestId = `fork:inbox:${id}`;
        yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests
          (runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json)
          VALUES (${requestId}, 'bot', ${id}, 'user_input', ${id === "closed" ? "resolved" : "pending"}, ${AT}, '{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, node_id, ordinal, type, status, updated_at, payload_json)
          VALUES (${id}, 'bot', ${id}, 1, 'user_input_request', 'waiting', ${AT},
            ${JSON.stringify({ requestId, questions: [q] })})`;
      }
      for (const [id, fields] of Object.entries({
        live: { draftStatus: "open", forkQuestion: { forkFacts: draft } },
        settled: {
          draftStatus: "open",
          forkQuestion: { forkFacts: { ...draft, replySince: 1 } },
          forkSettledAs: "Done",
        },
        sent: { draftStatus: "sent", forkQuestion: { forkFacts: { ...draft, replySince: 2 } } },
      })) {
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json)
          VALUES (${`comma-draft:${id}`}, 'bot', 1, 'comma_draft', 'completed', ${AT}, ${JSON.stringify(fields)})`;
      }
      const owner = { threadId: ThreadId.make("bot"), botId: "bookings" };
      const watches = yield* cards.replyWatches();
      assert.deepStrictEqual(
        watches.toSorted((a, b) => a.conversationId.localeCompare(b.conversationId)),
        [
          {
            ...owner,
            conversationId: facts.replyConversationId,
            since: 30,
          },
          { ...owner, conversationId: reported.replyConversationId, since: reported.replySince },
          { ...owner, conversationId: draft.replyConversationId, since: draft.replySince },
        ],
      );
    }),
  );

  it.effect("finds the cards Comma can still say something about, in every live thread", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const cards = yield* CommaDraftCards.CommaDraftCards;
      const add = (id: string, threadId: string, fields: Record<string, unknown>) => sql`
        INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        VALUES (${`comma-draft:${id}`}, ${threadId}, 'run:1', 1, 'comma_draft', 'completed', ${AT},
          ${JSON.stringify({
            id: `comma-draft:${id}`,
            threadId,
            runId: "run:1",
            nodeId: "node:1",
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: AT,
            completedAt: AT,
            updatedAt: AT,
            type: "comma_draft",
            conversationId: "conv1",
            draftId: "draft1",
            draftUpdatedAt: 100,
            platform: "imessage",
            recipientName: "Sam Rivera",
            recipientAddress: "",
            text: "Hi",
            attachments: [],
            url: "https://comma.test",
            draftStatus: "sent",
            ...fields,
          })})`;
      for (const [id, archivedAt] of [
        ["thread:a", null],
        ["thread:b", null],
        ["thread:archived", AT],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_threads
          (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, archived_at, payload_json)
          VALUES (${id}, 'project:1', ${id}, 'codex', 'full-access', 'default', ${AT}, ${AT}, ${archivedAt}, '{}')`;
      }
      yield* add("1-open", "thread:a", { draftStatus: "open" });
      yield* add("2-open", "thread:b", { draftStatus: "open", conversationId: "conv2" });
      yield* add("3-sending", "thread:b", delivery("sending", 1));
      yield* add("4-unknown", "thread:b", delivery("unknown", 60));
      yield* add("5-sent", "thread:b", delivery("sent", 60));
      yield* add("6-archived", "thread:archived", { draftStatus: "open" });
      yield* add("7-old", "thread:b", delivery("sent", 40));
      yield* add("8-slack", "thread:b", { ...delivery("sent", 60), platform: "slack" });
      yield* add("9-before", "thread:b", {});
      yield* add("10-closed", "thread:b", { draftStatus: "discarded" });

      const ids = (items: ReadonlyArray<{ readonly id: string }>) =>
        items.map((item) => item.id.split(":")[1]);
      assert.deepStrictEqual(ids(yield* cards.unsettled({ since: 50 })), [
        "1-open",
        "2-open",
        "3-sending",
        "4-unknown",
        "5-sent",
      ]);
      assert.deepStrictEqual(
        ids(yield* cards.unsettled({ since: 50, threadId: ThreadId.make("thread:a") })),
        ["1-open"],
      );
      assert.deepStrictEqual(ids(yield* cards.open("conv1")), ["1-open"]);
    }),
  );
});
