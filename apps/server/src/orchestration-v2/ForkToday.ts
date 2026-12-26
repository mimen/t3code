import type { ThreadId } from "@t3tools/contracts";
import type { ForkInboxRow } from "@t3tools/contracts/forkInboxList";
import type { ForkTodayIssue, ForkTodayRow } from "@t3tools/contracts/forkToday";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";

export function isToday(page: Pick<ForkTodayIssue, "day" | "timeZone">, now: DateTime.Utc) {
  const zone = DateTime.zoneMakeNamed(page.timeZone);
  return (
    Option.isSome(zone) &&
    DateTime.formatIsoZoned(DateTime.setZone(now, zone.value)).slice(0, 10) === page.day
  );
}

export type TodayPublication = ForkTodayIssue & { threadId: ThreadId; botId: string };

interface TodayTurnItemRow {
  readonly threadId: string;
  readonly id: string;
  readonly itemId: string | null;
  readonly talkId: string | null;
  readonly type: string;
  readonly status: string;
  readonly reopenedAs: string | null;
  readonly settledAs: string | null;
  readonly draftStatus: string | null;
  readonly secretStatus: string | null;
}

function isEndedTodayItem(row: TodayTurnItemRow): boolean {
  if (row.settledAs !== null) return true;
  if (row.type === "user_input_request") {
    return row.status === "completed" && row.reopenedAs === null;
  }
  if (row.type === "comma_draft") {
    return row.draftStatus === "sent" || row.draftStatus === "discarded";
  }
  if (row.type === "secret_request") {
    return (
      row.secretStatus === "saved" ||
      row.secretStatus === "declined" ||
      row.secretStatus === "cancelled"
    );
  }
  return false;
}

/** Never infer an answer from disappearance. History is paged and might not contain a linked item. */
export const readToday = Effect.fn("ForkInboxIndex.readToday")(function* (
  sql: SqlClient.SqlClient,
  page: TodayPublication,
  rows: readonly ForkInboxRow[],
  resolved: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const absent = page.lines
    .flatMap((line) => line.links)
    .filter(
      ({ threadId, key }) =>
        !rows.some(
          (row) =>
            row.threadId === threadId &&
            (row.key === key || row.itemId === key || row.talk?.id === key),
        ),
    );
  const closed = absent.filter(({ threadId, key }) => resolved.get(threadId)?.has(key));
  const remapped = new Map<string, string>();
  const threadIds = [
    ...new Set(absent.filter((link) => !closed.includes(link)).map((link) => link.threadId)),
  ];
  if (threadIds.length) {
    const items = yield* sql<TodayTurnItemRow>`
      SELECT i.thread_id AS "threadId",
        coalesce(json_extract(i.payload_json, '$.requestId'), i.turn_item_id) AS id,
        json_extract(i.payload_json, '$.questions[0].forkReportItemId') AS "itemId",
        json_extract(i.payload_json, '$.forkTalk.id') AS "talkId",
        i.type AS type,
        i.status AS status,
        json_extract(i.payload_json, '$.forkReopenedAs') AS "reopenedAs",
        json_extract(i.payload_json, '$.forkSettledAs') AS "settledAs",
        json_extract(i.payload_json, '$.draftStatus') AS "draftStatus",
        json_extract(i.payload_json, '$.secretStatus') AS "secretStatus"
      FROM orchestration_v2_projection_turn_items i
      WHERE ${sql.in("i.thread_id", threadIds)} AND i.updated_at >= ${page.at}
        AND i.type IN ('user_input_request','comma_draft','secret_request')
        AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs run
          WHERE run.run_id = i.run_id AND run.status = 'rolled_back')
    `.pipe(NodeSqliteClient.readOnly);

    const byThreadAndId = new Map<string, TodayTurnItemRow>();
    for (const row of items) {
      byThreadAndId.set(`${row.threadId}\n${row.id}`, row);
    }

    const followReopenChain = (
      threadId: string,
      start: TodayTurnItemRow,
    ): { readonly id: string; readonly row: TodayTurnItemRow | undefined } => {
      let current: TodayTurnItemRow | undefined = start;
      let currentId = start.id;
      const visited = new Set<string>([currentId]);
      while (current?.reopenedAs && !visited.has(current.reopenedAs)) {
        currentId = current.reopenedAs;
        visited.add(currentId);
        current = byThreadAndId.get(`${threadId}\n${currentId}`);
      }
      return { id: currentId, row: current };
    };

    for (const link of absent) {
      if (closed.includes(link)) continue;
      const matched = items.filter(
        (row) =>
          row.threadId === link.threadId && [row.id, row.itemId, row.talkId].includes(link.key),
      );
      for (const start of matched) {
        const terminal = followReopenChain(link.threadId, start);
        const liveRow = rows.find(
          (row) =>
            row.threadId === link.threadId &&
            (row.key === terminal.id || row.itemId === terminal.id),
        );
        if (liveRow !== undefined) {
          remapped.set(`${link.threadId}\n${link.key}`, liveRow.key);
          break;
        }
        if (
          resolved.get(link.threadId)?.has(terminal.id) ||
          (terminal.row !== undefined && isEndedTodayItem(terminal.row))
        ) {
          closed.push(link);
          break;
        }
      }
    }
  }
  const lines =
    remapped.size === 0
      ? page.lines
      : page.lines.map((line) => ({
          ...line,
          links: line.links.map((link) => {
            const nextKey = remapped.get(`${link.threadId}\n${link.key}`);
            return nextKey === undefined ? link : { ...link, key: nextKey };
          }),
        }));
  return { ...page, lines, closed } satisfies ForkTodayRow;
});
