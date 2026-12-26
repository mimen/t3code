import {
  isForkQuestionItem,
  isSubstantiveReply,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { RuntimeRequestId } from "@t3tools/contracts";
import type { UserInputAttachmentAnswerPayload } from "@t3tools/contracts";
import type { WorkLogEntry } from "../../session-logic";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

/** An async question keeps its own row, open or closed. A provider form stays in the composer. */
export function isForkQuestionEntry(entry: WorkLogEntry) {
  const item = entry.projectedItem?.item;
  return item !== undefined && isForkQuestionItem(item);
}

/** An answer whose words its card already shows, leaving the files sent with it. */
export function answerFilesOnly(
  answer: UserInputAttachmentAnswerPayload,
): UserInputAttachmentAnswerPayload {
  const ids = [answer.questionTextById ?? {}, answer.answers, answer.attachmentsByQuestionId];
  return {
    ...answer,
    answers: {},
    questionTextById: Object.fromEntries(ids.flatMap(Object.keys).map((id) => [id, ""])),
  };
}

/** A question, the link its answer leaves where it was delivered, and work linked to it. */
export const isForkInboxEntry = (entry: WorkLogEntry) =>
  entry.forkLinkedWork === true ||
  entry.id.startsWith("item:fork:inbox:") ||
  isForkQuestionEntry(entry);

function forkQuestionRowRequest(row: MessagesTimelineRow): RuntimeRequestId | null {
  const item =
    row.kind === "work" && row.groupedEntries.length === 1
      ? row.groupedEntries[0]?.projectedItem?.item
      : undefined;
  return item?.type === "user_input_request" && item.status === "waiting" ? item.requestId : null;
}

export interface ForkQuestionPassages {
  /** The question each row leads up to, the question's own row included. */
  readonly requestByRow: ReadonlyMap<string, RuntimeRequestId>;
  /** Questions whose message says enough that the card can leave its context closed. */
  readonly explained: ReadonlySet<RuntimeRequestId>;
}

export function forkQuestionPassages(rows: readonly MessagesTimelineRow[]): ForkQuestionPassages {
  const requestByRow = new Map<string, RuntimeRequestId>();
  const explained = new Set<RuntimeRequestId>();
  rows.forEach((row, index) => {
    const requestId = forkQuestionRowRequest(row);
    if (requestId === null) return;
    requestByRow.set(row.id, requestId);
    const between: string[] = [];
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const before = rows[cursor]!;
      if (before.kind === "message") {
        if (before.message.role !== "assistant") return;
        for (const id of [...between, before.id]) requestByRow.set(id, requestId);
        if (isSubstantiveReply(before.message)) explained.add(requestId);
        return;
      }
      const passes =
        before.kind === "work"
          ? !before.groupedEntries.some(isForkQuestionEntry)
          : before.kind === "work-toggle" ||
            before.kind === "work-live" ||
            before.kind === "thinking" ||
            before.kind === "assistant-meta";
      if (!passes) return;
      between.push(before.id);
    }
  });
  return { requestByRow, explained };
}
