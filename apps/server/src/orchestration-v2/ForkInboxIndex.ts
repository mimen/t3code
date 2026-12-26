import { ForkBotReport } from "@t3tools/contracts/forkBots";
import {
  ForkCommaDraftDelivery,
  type ForkCommaDraftStatus,
  forkCommaDraftState,
} from "@t3tools/contracts/forkCommaDrafts";
import {
  forkBriefingNames,
  latestForkBriefings,
  pastForkBriefings,
  unreadForkBriefings,
} from "@t3tools/contracts/forkBriefings";
import {
  type ForkInboxBriefingRow,
  type ForkInboxBriefingsInput,
  type ForkInboxBriefingsResult,
  type ForkInboxHistoryResult,
  type ForkInboxHistoryRow,
  type ForkInboxItemInput,
  type ForkInboxItemResult,
  type ForkInboxListResult,
  ForkInboxReadError,
  type ForkInboxRow,
} from "@t3tools/contracts/forkInboxList";
import { forkInboxItemRequestId, isForkInboxItemRequest } from "@t3tools/contracts/forkInbox";
import { ForkInboxLanding } from "@t3tools/contracts/forkInboxFacts";
import { ForkOffered } from "@t3tools/contracts/forkCalendar";
import type { ForkInboxTalkRun } from "@t3tools/contracts/forkInboxTalk";
import { MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2RunJson,
  OrchestrationV2TurnItemJson,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts/orchestrationV2";
import { readForkPullRequestEnding } from "@t3tools/contracts/forkInboxPullRequest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { isToday, readToday, type TodayPublication } from "./ForkToday.ts";
import { offerLabel } from "./ForkInboxCalendar.ts";
import { reportItemRequest, withdrawnItemRequest } from "./ForkInboxAct.ts";
import { talkRunOf } from "./ForkInboxTalk.ts";
import {
  inboxDraftTitle,
  inboxItemCategory,
  inboxItemTitle,
  inboxQuestionCategory,
  inboxQuestionTitle,
} from "./ForkInboxTitles.ts";

/** The most of each source one read takes. What is left out is counted, never dropped in silence. */
const LIMIT = 400;
const HISTORY_LIMIT = 100;
const ANSWER_PREVIEW = 160;

const decodeReport = Schema.decodeUnknownOption(Schema.fromJsonString(ForkBotReport));
const decodeQuestion = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2UserInputQuestion),
);
const decodeLanding = Schema.decodeUnknownOption(Schema.fromJsonString(ForkInboxLanding));
const decodeOffered = Schema.decodeUnknownOption(Schema.fromJsonString(ForkOffered));
const decodeDelivery = Schema.decodeUnknownOption(Schema.fromJsonString(ForkCommaDraftDelivery));
const decodeItem = Schema.decodeUnknownEffect(Schema.fromJsonString(OrchestrationV2TurnItemJson));
const decodeStrings = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

const RowTalk = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    waitingSince: Schema.NullOr(Schema.String),
    news: Schema.NullOr(Schema.String),
  }),
);
const decodeTalk = Schema.decodeUnknownOption(RowTalk);
const decodeRun = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestrationV2RunJson));

const LIVE = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/** What a line says of its exchange. The words load with the item. */
function rowTalk(json: string | null): Pick<ForkInboxRow, "talk"> {
  const talk = json === null ? undefined : Option.getOrUndefined(decodeTalk(json));
  if (!talk) return {};
  const { id, waitingSince, news } = talk;
  return { talk: { id, ...(waitingSince ? { waitingSince } : {}), ...(news ? { news } : {}) } };
}

const awake = (until: string | null | undefined, nowMs: number) =>
  until && Date.parse(until) > nowMs ? { snoozedUntil: until } : {};

interface BotRow {
  readonly threadId: string;
  readonly botId: string;
  readonly report: string;
}
const briefingRows = (
  { threadId, botId, report }: BotRow,
  pick: typeof pastForkBriefings,
): ForkInboxBriefingRow[] =>
  pick(Option.getOrUndefined(decodeReport(report))?.briefings).map((briefing) => ({
    ...briefing,
    threadId: ThreadId.make(threadId),
    botId,
  }));

interface QuestionRow {
  readonly key: string;
  readonly threadId: string;
  readonly botId: string;
  readonly at: string;
  readonly question: string;
}
interface DraftRow {
  readonly key: string;
  readonly threadId: string;
  readonly botId: string;
  readonly at: string | null;
  readonly platform: string;
  readonly recipientName: string | null;
  readonly recipientAddress: string | null;
  readonly subject: string | null;
  readonly title: string | null;
  readonly text: string | null;
  readonly version: number | null;
}

/**
 * Fork: the Inbox. Only bots reach it: an ordinary thread keeps its questions to itself, and a
 * thread that once was a bot still carries a copy of an old report that must never show.
 */
export const makeForkInboxIndex = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const botThread = sql`t.archived_at IS NULL AND t.deleted_at IS NULL
    AND json_extract(t.payload_json, '$.botId') IS NOT NULL
    AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departed'`;
  const liveBotThread = sql`${botThread}
    AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'`;
  const notRolledBack = sql`NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_runs run
    WHERE run.run_id = i.run_id AND run.status = 'rolled_back')`;
  // A line needs the wording. What the person reads and picks from loads with the item.
  const questionLine = sql`json_set(
    json_remove(json_extract(i.payload_json, '$.questions[0]'), '$.forkContext',
      '$.forkCalendar', '$.forkFacts.facts'),
    '$.options', json('[]'))`;
  const talkColumn = sql`CASE WHEN json_type(i.payload_json, '$.forkTalk') = 'object'
    THEN json_object('id', json_extract(i.payload_json, '$.forkTalk.id'),
      'waitingSince', json_extract(i.payload_json, '$.forkTalk.waitingSince'),
      'news', json_extract(i.payload_json, '$.forkTalk.news')) END`;
  const draftColumns = sql`
    i.turn_item_id AS key, i.thread_id AS "threadId",
    json_extract(t.payload_json, '$.botId') AS "botId",
    json_extract(i.payload_json, '$.platform') AS platform,
    json_extract(i.payload_json, '$.recipientName') AS "recipientName",
    json_extract(i.payload_json, '$.recipientAddress') AS "recipientAddress",
    json_extract(i.payload_json, '$.subject') AS subject,
    json_extract(i.payload_json, '$.forkTitle') AS title,
    substr(json_extract(i.payload_json, '$.text'), 1, 200) AS text,
    json_extract(i.payload_json, '$.draftUpdatedAt') AS version`;

  const describeDraft = (draft: DraftRow) => ({
    key: draft.key,
    threadId: ThreadId.make(draft.threadId),
    botId: draft.botId,
    type: "draft",
    version: String(draft.version ?? ""),
    title: inboxDraftTitle({
      platform: draft.platform,
      recipientName: draft.recipientName ?? "",
      recipientAddress: draft.recipientAddress ?? "",
      subject: draft.subject,
      title: draft.title,
      text: draft.text,
    }),
    category: "message",
    via: draft.platform,
  });
  const describeQuestion = (row: QuestionRow, question: OrchestrationV2UserInputQuestion) => {
    const title = inboxQuestionTitle(question);
    return {
      key: row.key,
      threadId: ThreadId.make(row.threadId),
      botId: row.botId,
      type: "question",
      version: String(question.forkRevision ?? ""),
      title,
      category: inboxQuestionCategory(question, title),
    };
  };

  const botReports = (which: Statement.Fragment) => sql<BotRow>`
    SELECT t.thread_id AS "threadId", json_extract(t.payload_json, '$.botId') AS "botId",
      coalesce(json_extract(t.payload_json, '$.botReport'), 'null') AS report
    FROM orchestration_v2_projection_threads t
    WHERE ${botThread} AND ${which}
    ORDER BY json_extract(t.payload_json, '$.settledOverride') IS 'settled',
      json_extract(t.payload_json, '$.botReport.reportedAt') DESC`;

  const list = Effect.fn("ForkInboxIndex.list")(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const [bots, questions, drafts, secrets] = yield* Effect.all([
      // A bot's live thread speaks for it even with nothing to report. A settled helper never does.
      botReports(sql`json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'`),
      sql<QuestionRow & { readonly reportItemId: string | null; readonly talk: string | null }>`
        SELECT r.runtime_request_id AS key, r.thread_id AS "threadId",
          json_extract(t.payload_json, '$.botId') AS "botId", r.created_at AS at,
          ${questionLine} AS question, ${talkColumn} AS talk,
          json_extract(i.payload_json, '$.questions[0].forkReportItemId') AS "reportItemId"
        FROM orchestration_v2_projection_runtime_requests r
        JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
        JOIN orchestration_v2_projection_turn_items i
          ON i.thread_id = r.thread_id AND i.node_id = r.node_id AND i.type = 'user_input_request'
          AND json_extract(i.payload_json, '$.requestId') = r.runtime_request_id
        WHERE r.status = 'pending' AND r.kind = 'user_input' AND ${liveBotThread}
        ORDER BY r.created_at, r.runtime_request_id LIMIT ${LIMIT + 1}`,
      sql<
        DraftRow & {
          readonly snoozedUntil: string | null;
          readonly startedThreadId: string | null;
          readonly talk: string | null;
          readonly question: string | null;
        }
      >`
        SELECT ${draftColumns}, json_extract(i.payload_json, '$.startedAt') AS at,
          ${talkColumn} AS talk, json_extract(i.payload_json, '$.forkQuestion') AS question,
          json_extract(i.payload_json, '$.forkSnoozedUntil') AS "snoozedUntil",
          json_extract(i.payload_json, '$.forkThreadId') AS "startedThreadId"
        FROM orchestration_v2_projection_turn_items i
        JOIN orchestration_v2_projection_threads t ON t.thread_id = i.thread_id
        WHERE i.turn_item_id GLOB 'comma-draft:*' AND i.type = 'comma_draft' AND ${liveBotThread}
          AND json_extract(i.payload_json, '$.draftStatus') = 'open' AND ${notRolledBack}
          AND json_extract(i.payload_json, '$.forkSettledAs') IS NULL
        ORDER BY at, i.turn_item_id LIMIT ${LIMIT + 1}`,
      sql<Omit<QuestionRow, "question"> & { readonly label: string }>`
        SELECT i.turn_item_id AS key, i.thread_id AS "threadId",
          json_extract(t.payload_json, '$.botId') AS "botId",
          json_extract(i.payload_json, '$.startedAt') AS at,
          json_extract(i.payload_json, '$.label') AS label
        FROM orchestration_v2_projection_threads t
        -- In this order. Left to choose, SQLite reads every item of every thread, which takes seconds.
        CROSS JOIN orchestration_v2_projection_turn_items i
          ON i.thread_id = t.thread_id AND i.type = 'secret_request' AND i.status = 'waiting'
        CROSS JOIN orchestration_v2_projection_runs run ON run.run_id = i.run_id
        WHERE ${liveBotThread} AND json_extract(i.payload_json, '$.secretStatus') = 'pending'
          AND run.status IN ('preparing', 'starting', 'running', 'waiting')
        ORDER BY at LIMIT ${LIMIT + 1}`,
    ]);

    const rows: Array<ForkInboxRow> = [];
    const updates: Array<ForkInboxListResult["updates"][number]> = [];
    const briefings: Array<ForkInboxBriefingRow> = [];
    const asked = new Set<string>();
    const started = new Set<ThreadId>();
    for (const row of questions.slice(0, LIMIT)) {
      if (row.reportItemId) asked.add(`${row.threadId}\n${row.reportItemId}`);
      const question = Option.getOrUndefined(decodeQuestion(row.question));
      if (!question) continue;
      if (question.forkThreadId) started.add(question.forkThreadId);
      rows.push({
        ...describeQuestion(row, question),
        createdAt: row.at,
        ...(question.forkReportItemId ? { itemId: question.forkReportItemId } : {}),
        ...(question.forkReportDue ? { due: question.forkReportDue } : {}),
        ...(question.forkFacts?.waiting ? { waiting: question.forkFacts.waiting } : {}),
        ...(question.forkFacts?.quick ? { quick: true as const } : {}),
        ...(question.forkThreadId ? { startedThreadId: question.forkThreadId } : {}),
        ...awake(question.forkSnoozedUntil, nowMs),
        ...rowTalk(row.talk),
      });
    }
    let today: TodayPublication | undefined;
    const resolved = new Map<string, Set<string>>();
    const seen = new Set<string>();
    for (const { threadId: id, botId, report } of bots) {
      if (seen.has(botId)) continue;
      seen.add(botId);
      const decoded = Option.getOrUndefined(decodeReport(report));
      const threadId = ThreadId.make(id);
      if (decoded?.today && (!today || today.at < decoded.today.at) && isToday(decoded.today, now))
        today = { ...decoded.today, threadId, botId };
      if (decoded?.resolvedItems?.length)
        resolved.set(id, new Set(decoded.resolvedItems.map(({ itemId }) => itemId)));
      for (const update of decoded?.updates ?? []) updates.push({ ...update, threadId, botId });
      for (const briefing of unreadForkBriefings(decoded?.briefings))
        briefings.push({ ...briefing, threadId, botId });
      for (const item of decoded?.items ?? []) {
        if (asked.has(`${id}\n${item.id}`)) continue;
        const title = inboxItemTitle(item);
        rows.push({
          key: forkInboxItemRequestId(threadId, item),
          threadId,
          botId,
          type: "question",
          itemId: item.id,
          reported: true,
          title,
          category: inboxItemCategory(item, title),
          createdAt: item.since ?? decoded!.reportedAt,
          ...(item.due ? { due: item.due } : {}),
          ...(item.waiting ? { waiting: item.waiting } : {}),
          ...(item.quick ? { quick: true as const } : {}),
          ...awake(item.snoozedUntil, nowMs),
        });
      }
    }
    for (const draft of drafts.slice(0, LIMIT)) {
      if (!draft.at) continue;
      const startedThreadId = draft.startedThreadId
        ? ThreadId.make(draft.startedThreadId)
        : undefined;
      if (startedThreadId) started.add(startedThreadId);
      const asks = Option.getOrUndefined(decodeQuestion(draft.question ?? "null"));
      rows.push({
        ...describeDraft(draft),
        // Its bot has to know something first, so it is a question until that is answered.
        ...(asks
          ? { category: inboxQuestionCategory(asks, inboxQuestionTitle(asks)), via: undefined }
          : {}),
        createdAt: draft.at,
        ...(startedThreadId ? { startedThreadId } : {}),
        ...awake(draft.snoozedUntil, nowMs),
        ...rowTalk(draft.talk),
      });
    }
    for (const secret of secrets.slice(0, LIMIT))
      rows.push({
        key: secret.key,
        threadId: ThreadId.make(secret.threadId),
        botId: secret.botId,
        type: "secret",
        title: `Enter ${secret.label}`,
        category: "access",
        createdAt: secret.at,
      });
    // Once the thread the user took it into is finished, the request is theirs to close again.
    const open = started.size
      ? new Set(
          (yield* sql<{ readonly id: string }>`
            SELECT t.thread_id AS id FROM orchestration_v2_projection_threads t
            WHERE ${sql.in("t.thread_id", [...started])}
              AND t.archived_at IS NULL AND t.deleted_at IS NULL
              AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'`).map(
            ({ id }) => id,
          ),
        )
      : new Set<string>();
    const list: ForkInboxListResult = {
      ...(today ? { today: yield* readToday(sql, today, rows, resolved) } : {}),
      rows: rows.map(({ startedThreadId, ...row }) =>
        startedThreadId && open.has(startedThreadId) ? { ...row, startedThreadId } : row,
      ),
      updates,
      ...(briefings.length ? { briefings } : {}),
      more: [questions, drafts, secrets].reduce(
        (sum, source) => sum + Math.max(0, source.length - LIMIT),
        0,
      ),
    };
    return list;
  });

  // What the bot said before a picker that carries no context: its messages and `send_to_user`
  // text since the user's last turn or answer.
  const saidBefore = (threadId: ThreadId, ordinal: number) =>
    sql<{ readonly texts: string }>`
      SELECT json_group_array(text) AS texts FROM (
        SELECT CASE c.type
          WHEN 'assistant_message' THEN (
            SELECT json_extract(m.payload_json, '$.text')
            FROM orchestration_v2_projection_messages m
            WHERE m.message_id = json_extract(c.payload_json, '$.messageId'))
          ELSE json_extract(c.payload_json, '$.input.message') END AS text
        FROM orchestration_v2_projection_turn_items c
        WHERE c.thread_id = ${threadId} AND c.ordinal < ${ordinal}
          AND c.ordinal > COALESCE((
            SELECT MAX(b.ordinal) FROM orchestration_v2_projection_turn_items b
            WHERE b.thread_id = ${threadId} AND b.ordinal < ${ordinal}
              AND b.type IN ('user_message', 'user_input_request')), -1)
          AND (c.type = 'assistant_message' OR (c.type = 'dynamic_tool'
            AND json_extract(c.payload_json, '$.toolName') LIKE '%send_to_user'))
        ORDER BY c.ordinal
      ) WHERE text IS NOT NULL AND trim(text) <> ''`.pipe(
      Effect.map((rows) =>
        Option.getOrElse(decodeStrings(rows[0]?.texts ?? "[]"), (): readonly string[] => []),
      ),
    );

  const talkRun = Effect.fn("ForkInboxIndex.talkRun")(function* (
    threadId: ThreadId,
    messageId: string,
  ) {
    const rows = yield* sql<{ readonly payload: string; readonly messageRunId: string | null }>`
      SELECT run.payload_json AS payload,
        (SELECT m.run_id FROM orchestration_v2_projection_messages m
          WHERE m.message_id = ${messageId}) AS "messageRunId"
      FROM orchestration_v2_projection_runs run WHERE run.thread_id = ${threadId}
      ORDER BY run.ordinal DESC LIMIT 40`;
    const runs = rows
      .flatMap(({ payload }) =>
        Option.getOrElse(
          Option.map(decodeRun(payload), (run) => [run]),
          () => [],
        ),
      )
      .toReversed();
    const run = talkRunOf(
      { id: MessageId.make(messageId), runId: RunId.make(rows[0]?.messageRunId ?? "none") },
      runs,
    );
    if (!run || !LIVE.has(run.status)) return undefined;
    // Only a bot's own words for what it is doing. A bare command would say nothing to the user.
    const [step] = yield* sql<{ readonly step: string | null }>`
      SELECT coalesce(
          json_extract(c.payload_json, '$.description'),
          (SELECT json_extract(todo.value, '$.text')
            FROM json_each(c.payload_json, '$.steps') todo
            WHERE json_extract(todo.value, '$.status') = 'running' LIMIT 1)) AS step
      FROM orchestration_v2_projection_turn_items c
      WHERE c.thread_id = ${threadId} AND c.run_id = ${run.id}
        AND (c.type = 'todo_list'
          OR (c.type = 'command_execution' AND c.status IN ('pending', 'running')))
      ORDER BY c.ordinal DESC LIMIT 1`;
    return {
      runId: run.id,
      started: run.status !== "queued",
      ...(step?.step?.trim() ? { step: step.step.trim() } : {}),
    } satisfies ForkInboxTalkRun;
  });

  /** What an id a briefing names stands for now: the open version, or else the last one closed. */
  const namedItem = Effect.fn("ForkInboxIndex.namedItem")(function* (
    threadId: ThreadId,
    itemId: string,
    report: ForkBotReport | null | undefined,
  ) {
    const [asked] = yield* sql<{
      readonly key: string;
      readonly status: string;
      readonly closedAt: string | null;
    }>`
      SELECT r.runtime_request_id AS key, r.status AS status,
        json_extract(i.payload_json, '$.completedAt') AS "closedAt"
      FROM orchestration_v2_projection_runtime_requests r
      JOIN orchestration_v2_projection_turn_items i
        ON i.thread_id = r.thread_id AND i.node_id = r.node_id AND i.type = 'user_input_request'
      WHERE r.thread_id = ${threadId} AND r.kind = 'user_input'
        AND json_extract(i.payload_json, '$.questions[0].forkReportItemId') = ${itemId}
      ORDER BY r.status = 'pending' DESC, i.ordinal DESC LIMIT 1`;
    // As in the list: once it is asked, that question speaks for the item.
    if (asked?.status === "pending") return { key: asked.key };
    const reported = report?.items?.find(({ id }) => id === itemId);
    if (reported) return { key: forkInboxItemRequestId(threadId, reported) };
    const withdrawn = report?.withdrawnItems?.find(({ item }) => item.id === itemId);
    // Asked and closed once, then reported again and dropped.
    return withdrawn && (!asked || (asked.closedAt && asked.closedAt < withdrawn.at))
      ? { withdrawn: withdrawnItemRequest(threadId, withdrawn) }
      : { key: asked?.key };
  });

  const item = Effect.fn("ForkInboxIndex.item")(function* (input: typeof ForkInboxItemInput.Type) {
    const { threadId } = input;
    const [bot] = yield* botReports(sql`t.thread_id = ${threadId}`);
    if (!bot) return { item: null } satisfies ForkInboxItemResult;
    const report = Option.getOrUndefined(decodeReport(bot.report));
    const about = (
      question: OrchestrationV2UserInputQuestion | undefined,
      key: string,
    ): Pick<ForkInboxItemResult, "title" | "briefing"> => {
      if (!question) return {};
      const names = { key, itemId: question.forkReportItemId };
      const briefing = report?.briefings?.findLast((entry) => forkBriefingNames(entry, names));
      return {
        title: inboxQuestionTitle(question),
        ...(briefing ? { briefing: { ...briefing, threadId, botId: bot.botId } } : {}),
      };
    };
    const named = report?.briefings?.some(({ requests }) => requests?.includes(input.key))
      ? yield* namedItem(threadId, input.key, report)
      : undefined;
    if (named?.withdrawn)
      return {
        item: named.withdrawn,
        responseCapability: "message",
        ...about(named.withdrawn.questions[0], named.withdrawn.requestId),
      } satisfies ForkInboxItemResult;
    const key = named?.key ?? input.key;
    const [row] = yield* sql<{ readonly payload: string; readonly capability: string | null }>`
      SELECT i.payload_json AS payload,
        json_extract(r.payload_json, '$.responseCapability.type') AS capability
      FROM orchestration_v2_projection_turn_items i
      JOIN orchestration_v2_projection_threads t ON t.thread_id = i.thread_id
      LEFT JOIN orchestration_v2_projection_runtime_requests r
        ON r.thread_id = i.thread_id AND r.node_id = i.node_id
        AND r.runtime_request_id = ${key}
      WHERE i.thread_id = ${threadId} AND ${botThread}
        AND i.type IN ('user_input_request', 'comma_draft', 'secret_request')
        AND (i.turn_item_id = ${key} OR r.runtime_request_id = ${key})
      LIMIT 1`;
    if (row) {
      const found = yield* decodeItem(row.payload);
      const responseCapability =
        row.capability === "live" || row.capability === "message"
          ? row.capability
          : "not_resumable";
      const talk =
        found.type === "user_input_request" || found.type === "comma_draft"
          ? found.forkTalk
          : undefined;
      const run =
        talk?.waitingSince && talk.awaiting ? yield* talkRun(threadId, talk.awaiting) : undefined;
      const exchange = { ...(run ? { talkRun: run } : {}), talks: true as const };
      if (found.type !== "user_input_request")
        return { item: found, ...exchange } satisfies ForkInboxItemResult;
      return {
        item: found,
        ...exchange,
        responseCapability,
        ...about(found.questions[0], found.requestId),
        ...(found.questions[0]?.forkRevision
          ? {}
          : { context: yield* saidBefore(threadId, found.ordinal) }),
      } satisfies ForkInboxItemResult;
    }
    if (!isForkInboxItemRequest(key)) return { item: null } satisfies ForkInboxItemResult;
    const reported = reportItemRequest({ id: threadId, botReport: report }, key);
    return {
      item: reported?.item ?? null,
      responseCapability: "message",
      talks: true,
      ...(reported
        ? { ...about(reported.item.questions[0], key), title: inboxItemTitle(reported.entry) }
        : {}),
    } satisfies ForkInboxItemResult;
  });

  const history = Effect.fn("ForkInboxIndex.history")(function* () {
    const [bots, questions, drafts] = yield* Effect.all([
      botReports(sql`json_type(t.payload_json, '$.botReport.briefings') = 'array'`),
      sql<
        QuestionRow & {
          readonly status: string;
          readonly by: string | null;
          readonly expired: number | null;
          readonly settledAs: string | null;
          readonly landing: string | null;
          readonly offered: string | null;
          readonly reason: string | null;
          readonly answer: string | null;
        }
      >`
        SELECT r.runtime_request_id AS key, r.thread_id AS "threadId",
          json_extract(t.payload_json, '$.botId') AS "botId",
          json_extract(i.payload_json, '$.completedAt') AS at, i.status AS status,
          ${questionLine} AS question,
          json_extract(i.payload_json, '$.forkResolvedBy') AS by,
          json_extract(i.payload_json, '$.forkExpired') AS expired,
          json_extract(i.payload_json, '$.title') AS reason,
          json_extract(i.payload_json, '$.forkSettledAs') AS "settledAs",
          json_extract(i.payload_json, '$.forkLanding') AS landing,
          json_extract(i.payload_json, '$.forkOffered') AS offered,
          (SELECT group_concat(atom, ', ')
            FROM json_tree(i.payload_json, '$.questionAnswer.answers') WHERE type = 'text') AS answer
        FROM orchestration_v2_projection_runtime_requests r
        JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
        JOIN orchestration_v2_projection_turn_items i
          ON i.thread_id = r.thread_id AND i.node_id = r.node_id AND i.type = 'user_input_request'
        WHERE r.runtime_request_id GLOB 'fork:inbox:*' AND r.status <> 'pending' AND ${botThread}
          AND json_extract(i.payload_json, '$.completedAt') IS NOT NULL
        ORDER BY at DESC LIMIT ${HISTORY_LIMIT}`,
      sql<
        DraftRow & {
          readonly draftStatus: ForkCommaDraftStatus;
          readonly delivery: string | null;
          readonly repliedAt: number | null;
          readonly settledAs: string | null;
        }
      >`
        SELECT ${draftColumns}, json_extract(i.payload_json, '$.forkSettledAs') AS "settledAs",
          CASE WHEN json_extract(i.payload_json, '$.draftStatus') = 'open'
            THEN json_extract(i.payload_json, '$.updatedAt')
            ELSE coalesce(json_extract(i.payload_json, '$.completedAt'),
              json_extract(i.payload_json, '$.updatedAt')) END AS at,
          json_extract(i.payload_json, '$.draftStatus') AS "draftStatus",
          json_extract(i.payload_json, '$.draftDelivery') AS delivery,
          json_extract(i.payload_json, '$.repliedAt') AS "repliedAt"
        FROM orchestration_v2_projection_turn_items i
        JOIN orchestration_v2_projection_threads t ON t.thread_id = i.thread_id
        WHERE i.turn_item_id GLOB 'comma-draft:*' AND i.type = 'comma_draft' AND ${botThread}
          -- A replaced draft lives on in the newer one.
          AND (json_extract(i.payload_json, '$.draftStatus') IN ('sent', 'discarded')
            OR (json_extract(i.payload_json, '$.draftStatus') = 'open'
              AND json_extract(i.payload_json, '$.forkSettledAs') IS NOT NULL))
          AND ${notRolledBack}
        ORDER BY at DESC LIMIT ${HISTORY_LIMIT}`,
    ]);
    const briefings = bots.flatMap((bot) =>
      briefingRows(bot, latestForkBriefings).filter(({ doneAt }) => doneAt !== undefined),
    );
    const rows = [
      ...questions.flatMap((row): ForkInboxHistoryRow[] => {
        const question = Option.getOrUndefined(decodeQuestion(row.question));
        if (!question) return [];
        const offered = Option.getOrUndefined(decodeOffered(row.offered));
        const answer = (
          row.settledAs ??
          offered?.windows.map(offerLabel).join("; ") ??
          row.answer
        )?.trim();
        const landing = Option.getOrUndefined(decodeLanding(row.landing));
        const ended = row.settledAs
          ? null
          : landing
            ? { state: landing.endedAs ?? "approved", number: landing.number }
            : readForkPullRequestEnding(answer);
        return [
          {
            ...describeQuestion(row, question),
            outcome: row.settledAs
              ? "settled"
              : row.expired
                ? "expired"
                : row.status === "cancelled"
                  ? row.by === "agent"
                    ? "withdrawn"
                    : "dismissed"
                  : question.forkTask
                    ? /^done\b/i.test(answer ?? "")
                      ? "done"
                      : "handed_back"
                    : (ended?.state ?? "answered"),
            ...(ended
              ? { answer: `#${ended.number}` }
              : answer
                ? { answer: answer.slice(0, ANSWER_PREVIEW) }
                : {}),
            closedAt: row.at,
          },
        ];
      }),
      ...drafts.flatMap((row): ForkInboxHistoryRow[] =>
        row.at
          ? [
              {
                ...describeDraft(row),
                ...(row.settledAs && row.draftStatus === "open"
                  ? { outcome: "settled", answer: row.settledAs }
                  : {
                      outcome: forkCommaDraftState({
                        draftStatus: row.draftStatus,
                        draftDelivery: Option.getOrUndefined(decodeDelivery(row.delivery)),
                        ...(row.repliedAt === null ? {} : { repliedAt: row.repliedAt }),
                      }),
                    }),
                closedAt: row.at,
              },
            ]
          : [],
      ),
    ];
    return {
      rows: rows
        .toSorted((left, right) => right.closedAt.localeCompare(left.closedAt))
        .slice(0, HISTORY_LIMIT),
      ...(briefings.length ? { briefings } : {}),
    } satisfies ForkInboxHistoryResult;
  });

  const briefings = Effect.fn("ForkInboxIndex.briefings")(function* ({
    threadId,
  }: typeof ForkInboxBriefingsInput.Type) {
    const [bot] = yield* botReports(sql`t.thread_id = ${threadId}`);
    return {
      briefings: bot ? briefingRows(bot, pastForkBriefings) : [],
    } satisfies ForkInboxBriefingsResult;
  });

  const readable = <A, E>(read: Effect.Effect<A, E>) =>
    read.pipe(
      NodeSqliteClient.readOnly,
      Effect.tapError((cause) => Effect.logWarning("inbox: read failed", { cause })),
      Effect.mapError(() => new ForkInboxReadError({ message: "Could not read the Inbox." })),
    );
  return {
    list: () => readable(list()),
    item: (
      input: typeof ForkInboxItemInput.Type,
    ): Effect.Effect<ForkInboxItemResult, ForkInboxReadError> => readable(item(input)),
    history: () => readable(history()),
    briefings: (input: typeof ForkInboxBriefingsInput.Type) => readable(briefings(input)),
  };
});
