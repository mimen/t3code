import { ThreadId } from "@t3tools/contracts";
import {
  ForkThreadSearchAuthor,
  ForkThreadSearchMessageSource,
} from "@t3tools/contracts/forkFleetSearch";
import type { OrchestrationSearchThreadsResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type * as Statement from "effect/sql/Statement";

import {
  searchableThreadCondition,
  foldedMessageSearchText,
  indexedMessageCondition,
  recreateMessageSearchTriggers,
} from "./messageSearchIndex.ts";

// indexedMessageCondition carries this comment, so a live trigger shows which condition it runs.
const FLEET_SEARCH_MARKER = "fork: fleet-search";

/**
 * Databases indexed before fleet search left out messages agents sent in. Recreates the
 * triggers and adds the missing rows once; a database already on the new triggers skips it.
 */
export const upgradeFleetMessageSearch = Effect.fn("ForkFleetSearch.upgradeIndex")(function* (
  sql: SqlClient.SqlClient,
) {
  const triggers = yield* sql<{ readonly sql: string }>`
    SELECT sql FROM sqlite_master WHERE name = 'orchestration_v2_message_search_insert'
  `;
  const trigger = triggers[0];
  if (trigger === undefined) return;
  yield* ensureInboxSearch(sql);
  if (trigger.sql.includes(FLEET_SEARCH_MARKER)) return;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* recreateMessageSearchTriggers(sql);
      yield* sql`
        INSERT INTO orchestration_v2_message_search (rowid, text)
        SELECT messages.rowid, ${foldedMessageSearchText(sql)}
        FROM orchestration_v2_projection_messages AS messages
        WHERE ${indexedMessageCondition(sql)}
          AND json_extract(messages.payload_json, '$.text') IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_message_search AS indexed
            WHERE indexed.rowid = messages.rowid
          )
      `;
    }),
  );
});

/** Upgrades the index once the database is open and migrated. */
export const withFleetMessageSearch = <A, E, R>(setup: Layer.Layer<A, E, R>) =>
  Layer.effectDiscard(
    Effect.flatMap(SqlClient.SqlClient, (sql) => upgradeFleetMessageSearch(sql)),
  ).pipe(Layer.provideMerge(setup));

/** Who wrote the message aliased `messages`. */
const messageAuthor = (sql: SqlClient.SqlClient) =>
  sql.literal(`CASE
    WHEN messages.role = 'assistant' THEN 'agent'
    WHEN COALESCE(json_extract(messages.payload_json, '$.createdBy'), 'user') = 'user' THEN 'user'
    ELSE 'bot-sent'
  END`);

/**
 * The user's answers to agents' structured questions, newest first, as rows shaped like message
 * hits: each question on a line, its answer on the next. Every token must appear in the text.
 */
// ponytail: scans every answered picker (about a thousand); index them if that grows past tens of thousands.
const pickerAnswerHitsQuery = (
  sql: SqlClient.SqlClient,
  input: {
    /** JSON array of `{ token, accentInsensitive }`, as message search narrows. */
    readonly substrings: string;
    readonly hitLimit: number;
    readonly projectIds: string | null;
    readonly excludedThreadIds: string;
    readonly threadId?: string | null | undefined;
  },
) => sql`
  WITH answers AS (
    SELECT
      requests.rowid AS "messageRowid",
      requests.runtime_request_id AS "messageId",
      requests.thread_id AS "threadId",
      threads.project_id AS "projectId",
      'user' AS source,
      'picker' AS "foundIn",
      'user' AS author,
      0 AS "hasSearchText",
      (
        SELECT group_concat(
          answer.key || char(10) || CASE answer.type
            WHEN 'array' THEN (SELECT group_concat(choice.value, ', ') FROM json_each(answer.value) AS choice)
            ELSE answer.value
          END,
          char(10) || char(10)
        )
        FROM json_each(requests.payload_json, '$.answers') AS answer
      ) AS text,
      COALESCE(requests.resolved_at, requests.created_at) AS "messageCreatedAt"
    FROM orchestration_v2_projection_runtime_requests AS requests
    INNER JOIN orchestration_v2_projection_threads AS threads
      ON threads.thread_id = requests.thread_id
    INNER JOIN projection_projects AS projects
      ON projects.project_id = threads.project_id
    WHERE requests.kind = 'user_input' AND requests.runtime_request_id NOT GLOB 'fork:inbox:*'
      AND json_valid(requests.payload_json)
      AND json_type(requests.payload_json, '$.answers') = 'object'
      AND threads.deleted_at IS NULL
      AND projects.deleted_at IS NULL
      AND (${input.projectIds} IS NULL
        OR threads.project_id IN (SELECT value FROM json_each(${input.projectIds})))
      ${input.threadId == null ? sql`` : sql`AND threads.thread_id = ${input.threadId}`}
      AND threads.thread_id NOT IN (SELECT value FROM json_each(${input.excludedThreadIds}))
      AND json_extract(threads.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
      AND json_extract(threads.payload_json, '$.lineage.sideChat') IS NOT 1
  )
  SELECT * FROM answers
  WHERE text IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM json_each(${input.substrings}) AS substring
      WHERE instr(lower(answers.text), json_extract(substring.value, '$.token')) = 0
        AND NOT answers.text GLOB json_extract(substring.value, '$.accentInsensitive')
    )
  ORDER BY "messageCreatedAt" DESC
  LIMIT ${input.hitLimit}
`;

// paletteSearch's word-match floor, which it does not export.
const MESSAGE_PREFIX = 0.8;

/**
 * Among word matches, and among weaker ones, the user's own words and picker answers come
 * before agent and bot-sent text: a bot looking for what the user decided wants those first.
 */
const userAuthoredFirst = <
  T extends { readonly quality: number; readonly row: { readonly author: ForkThreadSearchAuthor } },
>(
  ranked: ReadonlyArray<T>,
) =>
  ranked.toSorted(
    (left, right) =>
      Number(right.quality >= MESSAGE_PREFIX) - Number(left.quality >= MESSAGE_PREFIX) ||
      Number(right.row.author === "user") - Number(left.row.author === "user"),
  );

/** What the fork adds to a search request. */
export const RequestFields = {
  /** An agent's search: archived threads, sent-in messages, and answers too. */
  fleet: Schema.optionalKey(Schema.Boolean),
  threadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  /** Every token of the query, for text no index covers. */
  everyToken: Schema.optionalKey(
    Schema.fromJsonString(
      Schema.Array(Schema.Struct({ token: Schema.String, accentInsensitive: Schema.String })),
    ),
  ),
};

/** What it reads with each hit: who wrote it, and the source to report where ranking changes it. */
export const RowFields = {
  author: ForkThreadSearchAuthor,
  foundIn: Schema.optionalKey(ForkThreadSearchMessageSource),
};
export type Author = ForkThreadSearchAuthor;
export type Source = ForkThreadSearchMessageSource;

type Scope = { readonly fleet?: boolean; readonly threadId?: string | null };

/** Threads aliased `threads` that a search reads: an agent's covers archived ones, or just one thread. */
export const searchedThreads = (sql: SqlClient.SqlClient, { fleet, threadId }: Scope) => sql`
  ${searchableThreadCondition(sql, "threads", fleet)}
  ${threadId == null ? sql`` : sql`AND threads.thread_id = ${threadId}`}`;

/** An agent's search also reads answers to its questions and messages other agents sent in. */
export const readableMessages = (sql: SqlClient.SqlClient, { fleet }: Scope) =>
  fleet
    ? sql``
    : sql`AND messages.message_id NOT LIKE 'async-answer:%'
        AND ${messageAuthor(sql)} <> 'bot-sent'`;

/** The fork's half of a search request. `plain` is the query as if nothing were indexed. */
export const searchScope = (
  input: { readonly fleet?: boolean; readonly threadId?: ThreadId | undefined },
  plain: {
    readonly substrings: ReadonlyArray<{
      readonly token: string;
      readonly accentInsensitive: string;
    }>;
  } | null,
) => ({
  fleet: input.fleet ?? false,
  ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
  ...(plain === null ? {} : { everyToken: plain.substrings }),
});

type HitRow = {
  readonly source: Source;
  readonly foundIn?: Source;
  readonly author: Author;
};
type AnswerRequest = Parameters<typeof inboxHitsQuery>[1] & { readonly everyToken?: string };

/**
 * Message hits, then Inbox cards and, for an agent, picker answers. Ranking boosts a hit whose
 * `source` is the user, so only the user's own words read that way.
 */
export const findAll = <
  Req extends Schema.Constraint & {
    readonly Type: { readonly fleet?: boolean };
    readonly Encoded: AnswerRequest;
  },
  Res extends Schema.Constraint & { readonly Type: HitRow },
>(
  sql: SqlClient.SqlClient,
  options: {
    readonly Request: Req;
    readonly Result: Res;
    readonly execute: (request: Req["Encoded"]) => Statement.Statement<unknown>;
  },
) => {
  const { Request, Result, execute } = options;
  const everyToken = (request: AnswerRequest) => ({
    ...request,
    substrings: request.everyToken ?? request.substrings,
  });
  // Read beside the hits, once the limit has cut them, so upstream's query stays as it is.
  const messages = SqlSchema.findAll({
    Request,
    Result,
    execute: (request) => sql`
      SELECT hits.*, (
        SELECT ${messageAuthor(sql)} FROM orchestration_v2_projection_messages AS messages
        WHERE messages.message_id = hits."messageId"
      ) AS author
      FROM (${execute(request)}) AS hits
    `,
  });
  const cards = SqlSchema.findAll({
    Request,
    Result,
    execute: (request) => inboxHitsQuery(sql, everyToken(request)),
  });
  const picks = SqlSchema.findAll({
    Request,
    Result,
    execute: (request) => pickerAnswerHitsQuery(sql, everyToken(request)),
  });
  return Effect.fnUntraced(function* (request: Req["Type"]) {
    const rows = [...(yield* messages(request)), ...(yield* cards(request))];
    if (request.fleet === true) rows.push(...(yield* picks(request)));
    return rows.map((row: Res["Type"]) => ({
      ...row,
      foundIn: row.foundIn ?? row.source,
      source: row.author === "user" ? ("user" as const) : ("assistant" as const),
    }));
  });
};

/** The first hits as matches. An agent looks for what the user decided, so the user's words lead. */
export const bestMatches = <
  Hit extends { readonly quality: number; readonly row: HitRow },
  Match extends object,
>(
  ranked: ReadonlyArray<Hit>,
  { fleet }: { readonly fleet?: boolean },
  limit: number,
  toMatch: (hit: Hit) => Match,
) =>
  (fleet ? userAuthoredFirst(ranked) : ranked).slice(0, limit).map((hit) => ({
    ...toMatch(hit),
    source: hit.row.foundIn ?? hit.row.source,
    author: hit.row.author,
  }));

/** Client search reads neither picker answers nor authors. */
export const forClients = <E, R>(
  search: Effect.Effect<
    {
      readonly matches: ReadonlyArray<
        Omit<OrchestrationSearchThreadsResult["matches"][number], "source"> & {
          readonly source: Source;
          readonly author: Author;
        }
      >;
    },
    E,
    R
  >,
) =>
  Effect.map(search, ({ matches }) => ({
    matches: matches.flatMap(({ author: _author, source, ...match }) =>
      source === "picker" ? [] : [{ ...match, source }],
    ),
  }));

/** The candidates an agent's search ranks: all of them, or the one thread it is for. */
export const onlyThread = <T extends { readonly thread: { readonly id: ThreadId } }>(
  candidates: ReadonlyArray<T>,
  threadId: ThreadId | undefined,
) =>
  threadId === undefined ? candidates : candidates.filter(({ thread }) => thread.id === threadId);

/** Message matches in threads whose titles don't match. */
export const untitled = (
  matches: ReadonlyArray<{ readonly threadId: ThreadId }>,
  titled: ReadonlySet<ThreadId>,
) => matches.filter((match) => !titled.has(match.threadId)).length;

/**
 * An agent's message search. A bot searches by topic, often a bot's name, so a thread whose title
 * matches, which the request leaves out, still gives its messages when the titles leave room. A
 * read of its own keeps a busy titled thread from crowding the others out of the hit limit.
 */
export const agentSearch =
  <
    Request extends { readonly excludedThreadIds?: ReadonlySet<ThreadId> },
    Match extends Parameters<typeof mergeRankedMatches>[0][number] & {
      readonly threadId: ThreadId;
    },
    E,
    R,
  >(
    search: (request: Request) => Effect.Effect<{ readonly matches: ReadonlyArray<Match> }, E, R>,
    input: { readonly threadId?: ThreadId | undefined },
    titleHits: ReadonlyArray<unknown>,
    limit: number,
  ) =>
  (request: Request) =>
    Effect.gen(function* () {
      const scoped = {
        ...request,
        fleet: true,
        ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      };
      const { matches } = yield* search(scoped);
      const titled = request.excludedThreadIds;
      if (titled === undefined || titled.size === 0 || titleHits.length >= limit)
        return { matches };
      const all = yield* search({ ...scoped, excludedThreadIds: new Set<ThreadId>() });
      const inTitled = all.matches.filter((match) => titled.has(match.threadId));
      return { matches: mergeRankedMatches(matches, inTitled) };
    });

/**
 * Two ranked lists of message hits as one, each keeping its own order: at each step the better
 * head goes first, a word match over a weaker one, then the user's words, then the newer.
 */
const mergeRankedMatches = <
  T extends {
    readonly quality: number;
    readonly author: ForkThreadSearchAuthor;
    readonly messageCreatedAt: string | null;
  },
>(
  left: ReadonlyArray<T>,
  right: ReadonlyArray<T>,
) => {
  const before = (a: T, b: T) =>
    Number(b.quality >= MESSAGE_PREFIX) - Number(a.quality >= MESSAGE_PREFIX) ||
    Number(b.author === "user") - Number(a.author === "user") ||
    (b.messageCreatedAt ?? "").localeCompare(a.messageCreatedAt ?? "");
  const merged: T[] = [];
  let l = 0;
  let r = 0;
  while (l < left.length || r < right.length) {
    const takeRight = l === left.length || (r < right.length && before(right[r]!, left[l]!) < 0);
    merged.push(takeRight ? right[r++]! : left[l++]!);
  }
  return merged;
};

// The same allowlist drives the initial backfill, live edits and SQLite's
// non-trigram fallback. Never include the surrounding tool payload.
function inboxDocument(sql: SqlClient.SqlClient, row: "new" | "i") {
  const payload = sql.literal(row + ".payload_json");
  return sql`replace(replace(
      coalesce(json_extract(${payload},'$.questions[0].header'),'') || char(10) ||
      json_extract(${payload},'$.questions[0].question') || char(10) ||
      coalesce(json_extract(${payload},'$.questions[0].forkContext'),'') || char(10) ||
      coalesce((SELECT group_concat(json_extract(value,'$.label')||' '||json_extract(value,'$.description'),char(10)) FROM json_each(${payload},'$.questions[0].options')),'') || char(10) ||
      coalesce((SELECT group_concat(atom, ', ') FROM json_tree(${payload},'$.questionAnswer.answers') WHERE type='text'),'') || char(10) ||
      coalesce(json_extract(${payload},'$.forkWork.summary'),'') || char(10) ||
      coalesce(json_extract(${payload},'$.title'),'') || char(10) ||
      coalesce((SELECT group_concat(atom, char(10)) FROM json_tree(${payload},'$.forkPriorQuestions') WHERE key IN ('question','forkContext','label','description') AND type='text'),''), '’', ''''), '‘', '''')`;
}

const ensureInboxSearch = Effect.fn("ForkFleetSearch.ensureInboxSearch")(function* (
  sql: SqlClient.SqlClient,
) {
  const existing = yield* sql<{
    sql: string;
  }>`SELECT sql FROM sqlite_master WHERE name='fork_inbox_search_insert'`;
  if (existing[0]?.sql.includes("$.forkWork.summary")) return;
  // Store the stable item key, since VACUUM can reassign the projection's rowids.
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const installed = yield* sql<{
        sql: string;
      }>`SELECT sql FROM sqlite_master WHERE name='fork_inbox_search_insert'`;
      if (installed[0]?.sql.includes("$.forkWork.summary")) return;
      if (installed.length) {
        yield* sql`DROP TRIGGER IF EXISTS fork_inbox_search_insert`;
        yield* sql`DROP TRIGGER IF EXISTS fork_inbox_search_update`;
        yield* sql`DELETE FROM fork_inbox_search WHERE item_id IN (SELECT turn_item_id FROM orchestration_v2_projection_turn_items WHERE turn_item_id GLOB 'item:fork:inbox:*' AND json_extract(payload_json,'$.forkWork.summary') IS NOT NULL)`;
      }
      yield* sql`CREATE VIRTUAL TABLE IF NOT EXISTS fork_inbox_search USING fts5(item_id, text, tokenize='trigram remove_diacritics 1')`;
      yield* sql`CREATE TRIGGER IF NOT EXISTS fork_inbox_search_insert AFTER INSERT ON orchestration_v2_projection_turn_items
  WHEN new.turn_item_id GLOB 'item:fork:inbox:*' AND new.type='user_input_request'
  BEGIN INSERT INTO fork_inbox_search(item_id,text) VALUES(new.turn_item_id,${inboxDocument(sql, "new")}); END`;
      const remove = sql`DELETE FROM fork_inbox_search WHERE item_id MATCH '"'||replace(old.turn_item_id,'"','""')||'"' AND item_id=old.turn_item_id`;
      yield* sql`CREATE TRIGGER IF NOT EXISTS fork_inbox_search_delete AFTER DELETE ON orchestration_v2_projection_turn_items
  WHEN old.turn_item_id GLOB 'item:fork:inbox:*'
  BEGIN ${remove}; END`;
      yield* sql`CREATE TRIGGER IF NOT EXISTS fork_inbox_search_update AFTER UPDATE OF payload_json ON orchestration_v2_projection_turn_items
  WHEN new.turn_item_id GLOB 'item:fork:inbox:*'
  BEGIN ${remove};
  INSERT INTO fork_inbox_search(item_id,text) SELECT new.turn_item_id,${inboxDocument(sql, "new")} WHERE new.type='user_input_request'; END`;
      yield* sql`INSERT INTO fork_inbox_search(item_id,text)
  SELECT i.turn_item_id,${inboxDocument(sql, "i")} FROM orchestration_v2_projection_turn_items i
  WHERE i.turn_item_id GLOB 'item:fork:inbox:*' AND i.type='user_input_request' AND (${installed.length}=0 OR json_extract(i.payload_json,'$.forkWork.summary') IS NOT NULL)`;
    }),
  );
});

const inboxHitsQuery = (
  sql: SqlClient.SqlClient,
  input: Parameters<typeof pickerAnswerHitsQuery>[1] & {
    readonly fleet?: boolean;
    readonly match: string | null;
  },
) => sql`
  WITH documents AS (
    SELECT i.thread_id AS "threadId", i.turn_item_id AS "messageId", i.updated_at AS "messageCreatedAt",
      threads.project_id AS "projectId", 'assistant' AS source, 'agent' AS author,
      0 AS "hasSearchText",
      ${input.match === null ? inboxDocument(sql, "i") : sql`hits.text`} AS text
    FROM orchestration_v2_projection_turn_items i
    ${input.match === null ? sql`` : sql`JOIN fork_inbox_search hits ON hits.item_id=i.turn_item_id AND hits.text MATCH ${input.match}`}
    JOIN orchestration_v2_projection_threads threads ON threads.thread_id=i.thread_id
    JOIN projection_projects projects ON projects.project_id=threads.project_id
    WHERE i.turn_item_id GLOB 'item:fork:inbox:*' AND i.type='user_input_request'
      AND ${searchableThreadCondition(sql, "threads", input.fleet)}
      AND projects.deleted_at IS NULL
      AND (${input.projectIds} IS NULL OR threads.project_id IN (SELECT value FROM json_each(${input.projectIds})))
      ${input.threadId == null ? sql`` : sql`AND threads.thread_id = ${input.threadId}`}
      AND i.thread_id NOT IN (SELECT value FROM json_each(${input.excludedThreadIds}))
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.run_id=i.run_id AND r.status='rolled_back')
  )
  SELECT * FROM documents WHERE text IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM json_each(${input.substrings}) AS substring
    WHERE instr(lower(documents.text), json_extract(substring.value,'$.token'))=0
    AND NOT documents.text GLOB json_extract(substring.value,'$.accentInsensitive'))
  ORDER BY "messageCreatedAt" DESC LIMIT ${input.hitLimit}
`;
