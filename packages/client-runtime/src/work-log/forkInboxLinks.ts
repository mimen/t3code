import { msg, mSource, type M } from "gt-i18n";
import { forkInboxHistory, forkInboxTopic } from "@t3tools/contracts/forkInbox";
import type {
  OrchestrationV2TurnItem,
  OrchestrationV2Actor,
  OrchestrationV2UserInputQuestion,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { turnItemIsWithdrawnReply } from "../state/turnItemPresentation.ts";

type Row = OrchestrationV2ProjectedTurnItem;

export function forkInboxPeers(rows: readonly Row[]) {
  const peers = new Map<Row, Row>();
  const origins = new Map<string, Row>();
  const workOrigins = new Map<string, Row>();
  let last: Row | undefined;
  for (const row of rows) {
    const { item } = row;
    if (item.type === "checkpoint" || item.type === "todo_list" || turnItemIsWithdrawnReply(item))
      continue;
    if (
      item.type === "user_message" &&
      item.inputIntent === "queued_turn" &&
      item.status === "pending"
    )
      continue;
    if (row.visibility === "local" && item.threadId === row.sourceThreadId) {
      if (
        item.type === "user_input_request" &&
        item.questions[0]?.forkRevision &&
        item.questionAnswer?.requestId === item.requestId &&
        item.requestId.startsWith("fork:inbox:")
      ) {
        origins.set(`async-answer:${item.requestId}`, row);
        if (item.forkWork) workOrigins.set(item.forkWork.itemId, row);
      } else if (item.type === "command_execution" || item.type === "file_change") {
        const ask = workOrigins.get(item.id);
        if (
          ask?.sourceThreadId === row.sourceThreadId &&
          ask.item.type === "user_input_request" &&
          ask.item.forkWork?.kind === item.type
        )
          peers.set(row, ask);
      } else if (item.type === "user_message" && item.creationSource === "server") {
        const ask = origins.get(item.messageId);
        if (ask && ask !== last && ask.sourceThreadId === row.sourceThreadId) {
          peers.set(ask, row);
          peers.set(row, ask);
        }
      }
    }
    last = row;
  }
  return peers;
}

export function forkInboxLink(row: Row, peer: Row) {
  const delivery = row.item.type === "user_message";
  const ask = delivery ? peer.item : row.item;
  const answer = delivery ? row.item : peer.item;
  return {
    delivery,
    target: peer.item.id,
    topic: forkInboxTopic(ask) ?? "",
    answeredAt: DateTime.formatIso(answer.startedAt ?? answer.updatedAt),
  };
}

export function forkInboxAuthor(source: OrchestrationV2UserInputQuestion["forkAuthor"]) {
  if (!source) return undefined;
  const driver = source.driver;
  switch (String(driver)) {
    case "claudeAgent":
      return "Claude";
    case "codex":
      return "Codex";
    case "antigravity":
      return "Antigravity";
    default:
      return driver.charAt(0).toUpperCase() + driver.slice(1);
  }
}
function forkInboxActor(actor: OrchestrationV2Actor | undefined, resolve: M = mSource) {
  switch (actor) {
    case "system":
      return "T3";
    case "agent":
      return resolve(msg`Agent`);
    default:
      return undefined;
  }
}
export function forkInboxDetail(
  item: OrchestrationV2TurnItem,
  resolve: M = mSource,
  mode: "history" | "copy" = "history",
) {
  const record = forkInboxHistory(item);
  if (!record) return undefined;
  const stamp = (version: number | undefined, author: typeof record.author) =>
    [
      "v" + version,
      forkInboxAuthor(author),
      author?.at && DateTime.toDateUtc(DateTime.makeUnsafe(author.at)).toLocaleString(),
    ]
      .filter(Boolean)
      .join(" · ");
  const actor = forkInboxActor(record.resolvedBy, resolve);
  return [
    ...record.revisions.map(({ version, author, lines }) =>
      [stamp(version, author), ...lines].join("\n"),
    ),
    record.author && stamp(record.version, record.author),
    record.detailTitle !== record.question ? record.detailTitle : undefined,
    record.question,
    record.context,
    record.options.join("\n"),
    record.reason,
    (record.answer || item.completedAt) &&
      [
        actor,
        record.answer,
        item.completedAt && DateTime.toDateUtc(item.completedAt).toLocaleString(),
      ]
        .filter(Boolean)
        .join(" · "),
    mode === "history" &&
      record.work &&
      [
        forkInboxAuthor(record.work),
        DateTime.toDateUtc(DateTime.makeUnsafe(record.work.at)).toLocaleString(),
      ].join(" · "),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function forkInboxWorkDetail(item: OrchestrationV2TurnItem) {
  if (
    item.type !== "user_input_request" ||
    !item.forkWork ||
    item.questionAnswer?.requestId !== item.requestId
  )
    return undefined;
  const work = item.forkWork;
  return [forkInboxAuthor(work), work.at, work.summary].join(" · ");
}
