import type { ForkInboxBriefingRow, ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import { forkBriefingNames } from "@t3tools/contracts/forkBriefings";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { ForkInboxBriefingEntry } from "./forkInboxBriefings.ts";
import { type ForkInboxEntry, forkInboxVersionId } from "./forkInboxList.ts";
import type { ForkInboxSessionState, ForkInboxSubmitted } from "./forkInboxSession.ts";
import type { ForkInboxQuestionItem } from "./forkInboxText.ts";

/**
 * Fork: the questions attached to a report, the same on every client. A report names them by id and
 * the list has the rows, so what a report counts as open is always what the Inbox counts.
 */

type About = Pick<ForkInboxEntry, "environmentId" | "threadId" | "key" | "itemId">;

export const forkInboxBriefingHas = (briefing: ForkInboxBriefingEntry, question: About) =>
  briefing.environmentId === question.environmentId &&
  briefing.threadId === question.threadId &&
  forkBriefingNames(briefing, question);

/** How many of a report's questions the Inbox counts. `open` is the list's own. */
export const forkInboxBriefingOpen = (
  briefing: ForkInboxBriefingEntry,
  open: readonly ForkInboxEntry[],
) => (briefing.requests ? open.filter((entry) => forkInboxBriefingHas(briefing, entry)).length : 0);

/** The newest report that names an open entry or a closed one, for the way back to it. */
export const forkInboxBriefingOf = (
  detail: { readonly briefing?: ForkInboxBriefingRow | undefined } | null,
  entry: Pick<ForkInboxEntry, "environmentId">,
): ForkInboxBriefingEntry | undefined =>
  detail?.briefing && { ...detail.briefing, environmentId: entry.environmentId };

export type ForkInboxBriefingRequest =
  | { readonly state: "loading" | "failed"; readonly id: string }
  | {
      readonly state: "open";
      readonly id: string;
      readonly entry: ForkInboxEntry;
      readonly item: ForkInboxQuestionItem;
      readonly detail: ForkInboxItemResult;
      /** False while the list and the content show different versions of it. */
      readonly current: boolean;
    }
  | {
      readonly state: "closed";
      readonly id: string;
      readonly entry: ForkInboxEntry;
      readonly item: ForkInboxQuestionItem;
      /** Only the last thing done can be taken back, so only one of them ever says so. */
      readonly undo: boolean;
    };

/**
 * Where the exchanges about a report's questions stand by the list, which hears of it first. Empty
 * when there are none, and each change is a reason to read the questions again.
 */
export function forkInboxBriefingStage(requests: readonly ForkInboxBriefingRequest[]) {
  const talks = requests.flatMap((request) =>
    request.state === "open" && request.entry.talk
      ? [{ ...request.entry.talk, id: request.id }]
      : [],
  );
  return {
    key: talks.map(({ id, waitingSince, news }) => [id, waitingSince, news].join()).join("\n"),
    /** Its bot has one of them. */
    waits: talks.some(({ waitingSince }) => waitingSince !== undefined),
  };
}

const sameVersion = (
  entry: Pick<ForkInboxEntry, "key" | "version">,
  item: ForkInboxQuestionItem,
  question: OrchestrationV2UserInputQuestion,
) =>
  entry.key === item.requestId &&
  // A reported item is one version by its key alone.
  (entry.version === undefined || entry.version === String(question.forkRevision ?? ""));

/** What this client did with a question, shown before the server has been told. */
function closedHere(item: ForkInboxQuestionItem, done: ForkInboxSubmitted): ForkInboxQuestionItem {
  const at = DateTime.makeUnsafe(done.at);
  return {
    ...item,
    status: done.kind === "dismiss" ? "cancelled" : "completed",
    completedAt: at,
    updatedAt: at,
    ...(done.answers
      ? {
          questionAnswer: {
            requestId: item.requestId,
            answers: done.answers,
            attachmentsByQuestionId: {},
          },
        }
      : {}),
  };
}

/**
 * Each question of a report as it stands, in the report's order. `entries` are all that the list
 * shows, put off ones and ones a bot has too; `details` are the reads of the report's ids. A question nothing is left
 * of is left out.
 */
export function forkInboxBriefingRequests(
  briefing: ForkInboxBriefingEntry,
  entries: readonly ForkInboxEntry[],
  details: readonly AsyncResult.AsyncResult<ForkInboxItemResult, unknown>[],
  session: Pick<ForkInboxSessionState, "submitted" | "pending">,
): readonly ForkInboxBriefingRequest[] {
  return (briefing.requests ?? []).flatMap((id, index): ForkInboxBriefingRequest[] => {
    const read = details[index];
    const detail = read && AsyncResult.getOrElse(read, () => null);
    if (!detail) return [{ id, state: read?._tag === "Failure" ? "failed" : "loading" }];
    const { item } = detail;
    const question = item?.type === "user_input_request" ? item.questions[0] : undefined;
    if (item?.type !== "user_input_request" || !question) return [];
    const { environmentId, threadId, botId } = briefing;
    const itemId = question.forkReportItemId;
    const listed = entries.find((entry) =>
      forkInboxBriefingHas({ ...briefing, requests: [id] }, entry),
    );
    const entry: ForkInboxEntry = listed ?? {
      environmentId,
      threadId,
      botId,
      key: item.requestId,
      type: "question",
      version: String(question.forkRevision ?? ""),
      title: detail.title ?? question.question,
      category: "decision",
      createdAt: item.startedAt ? DateTime.formatIso(item.startedAt) : briefing.at,
      ...(itemId ? { itemId } : {}),
    };
    if (item.status !== "waiting") return [{ id, state: "closed", entry, item, undo: false }];
    const done = [...session.submitted.values()].find(
      ({ about }) =>
        about.environmentId === environmentId &&
        about.threadId === threadId &&
        sameVersion(about, item, question),
    );
    if (!done || listed)
      return [
        { id, state: "open", entry, item, detail, current: sameVersion(entry, item, question) },
      ];
    const undo = session.pending.at(-1)?.closes.includes(forkInboxVersionId(done.about)) ?? false;
    return [
      {
        id,
        state: "closed",
        entry: { ...entry, ...done.about },
        item: closedHere(item, done),
        undo,
      },
    ];
  });
}

/** Whether the last thing that can be taken back is an answer given in this report. */
export function forkInboxUndoesIn(
  briefing: ForkInboxBriefingEntry,
  { pending, submitted }: Pick<ForkInboxSessionState, "submitted" | "pending">,
) {
  const last = pending.at(-1);
  const done = last?.closes.map((id) => submitted.get(id)).find(Boolean);
  return done !== undefined && forkInboxBriefingHas(briefing, done.about);
}
