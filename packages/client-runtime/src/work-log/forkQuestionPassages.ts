import { looksLikeInterimNarration } from "@t3tools/shared/orchestrationV2Timeline";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { RuntimeRequestId } from "@t3tools/contracts";

const STRUCTURE_RE = /(?:^#{1,6}\s+\S|^```|^\|.+\|\s*$|^\s*(?:[-*+]|\d+\.)\s+\S)/m;

/** A reply long enough to be an answer, by the rule turnFoldReplies.ts keeps to itself. */
export function isSubstantiveReply(reply: { readonly text: string }): boolean {
  const text = reply.text.trim();
  const narration =
    text.length < 320 &&
    !text.includes("\n\n") &&
    !STRUCTURE_RE.test(text) &&
    looksLikeInterimNarration(text);
  return text.length >= 120 && !narration;
}

/** An async question keeps its own row, open or closed. A provider form stays by the composer. */
export function isForkQuestionItem(item: OrchestrationV2TurnItem) {
  return (
    item.type === "user_input_request" &&
    (item.questions[0]?.forkRevision !== undefined ||
      (item.responseMode === "message" && item.status === "waiting" && item.questions.length === 1))
  );
}

interface PassageEntry {
  readonly type: string;
  readonly id: string;
  readonly message?: { readonly role?: string; readonly text: string };
  readonly activities?: ReadonlyArray<{
    readonly projectedItem: { readonly item: OrchestrationV2TurnItem };
  }>;
}

const questionItem = (entry: PassageEntry) => {
  const item =
    entry.type === "activity-group" && entry.activities?.length === 1
      ? entry.activities[0]!.projectedItem.item
      : undefined;
  return item?.type === "user_input_request" && isForkQuestionItem(item) ? item : undefined;
};

export interface ForkFeedPassages {
  /** The question each row leads up to, the question's own row included. */
  readonly requestByRow: ReadonlyMap<string, RuntimeRequestId>;
  readonly rowByRequest: ReadonlyMap<RuntimeRequestId, string>;
  /** Questions whose message says enough that the card can leave its context closed. */
  readonly explained: ReadonlySet<RuntimeRequestId>;
}

/** The message each open question follows, in the rows a phone's feed shows. */
export function forkFeedPassages(feed: readonly PassageEntry[]): ForkFeedPassages {
  const requestByRow = new Map<string, RuntimeRequestId>();
  const rowByRequest = new Map<RuntimeRequestId, string>();
  const explained = new Set<RuntimeRequestId>();
  for (const [index, entry] of feed.entries()) {
    const item = questionItem(entry);
    if (item?.status !== "waiting") continue;
    const { requestId } = item;
    requestByRow.set(entry.id, requestId);
    rowByRequest.set(requestId, entry.id);
    const between: string[] = [];
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const before = feed[cursor]!;
      if (before.type === "message") {
        if (before.message?.role !== "assistant") break;
        for (const id of [...between, before.id]) requestByRow.set(id, requestId);
        if (isSubstantiveReply(before.message)) explained.add(requestId);
        break;
      }
      const passes =
        before.type === "activity-group"
          ? !questionItem(before)
          : before.type === "work-toggle" || before.type === "thinking";
      if (!passes) break;
      between.push(before.id);
    }
  }
  return { requestByRow, rowByRequest, explained };
}

/** Which way an off-screen card is, or null while enough of it shows. Edges are in one space. */
export function forkQuestionPlace(
  card: { readonly top: number; readonly bottom: number },
  view: { readonly top: number; readonly bottom: number },
): "above" | "below" | null {
  if (card.bottom < view.top + 24) return "above";
  return card.top > view.bottom - 24 ? "below" : null;
}

/** An agent marks its pick in the label, or in a description that says nothing else. */
export function recommendedOption(option: {
  readonly label: string;
  readonly description?: string | undefined;
}) {
  const label = option.label.replace(/\s*\(recommended\)$/i, "") || option.label;
  const only = /^recommended$/i.test(option.description ?? "");
  return {
    label,
    recommended: label !== option.label || only,
    description: only || option.description === option.label ? undefined : option.description,
  };
}
