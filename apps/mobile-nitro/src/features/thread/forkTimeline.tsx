import {
  forkFeedPassages,
  type ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  cloneElement,
  type Dispatch,
  type ReactElement,
  type SetStateAction,
  useMemo,
  useState,
} from "react";

import { appendToMessage } from "../../state/forkQuestionReplies.ts";
import { ForkJumpContext } from "./ForkDecisionLink.tsx";
import type { ForkRowQuestion } from "./ForkQuestionCard.tsx";
import { useForkQuestionPlaces } from "./ForkQuestionJump.tsx";
import { type TimelineActions, TimelineContext } from "./Timeline.tsx";
import { useForkDecisionJump } from "./useForkDecisionJump.ts";
import { type ForkQuestions, ForkQuestionsContext } from "./useForkQuestions.tsx";

/** What the Inbox adds to a thread's timeline: its open questions, and the decision it shows. */
export function useForkTimeline(
  input: {
    readonly threadRef: ScopedThreadRef;
    readonly questions: ForkQuestions | null;
    readonly forkDecisionId: string | undefined;
    readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
    readonly ready: boolean;
  },
  list: {
    /** Where a jump to a message holds the list. The newest jump owns the list's one anchor. */
    readonly jumpAnchor: object | null;
    readonly setJumpAnchor: (anchor: null) => void;
    readonly setExpandedRows: Dispatch<SetStateAction<ReadonlySet<string>>>;
  },
) {
  const { threadRef, questions, forkDecisionId, items, ready } = input;
  const { jumpAnchor, setJumpAnchor, setExpandedRows } = list;
  const decision = useForkDecisionJump(threadRef, forkDecisionId, items, ready, questions?.reveal);
  const { decisionKey } = decision;
  const measureQuestions = useForkQuestionPlaces(questions, threadRef, items);
  const [openedDecision, setOpenedDecision] = useState<string | null>(null);
  if (openedDecision !== decisionKey) {
    setOpenedDecision(decisionKey);
    if (decisionKey) {
      setJumpAnchor(null);
      setExpandedRows((current) => new Set(current).add(decisionKey));
    }
  }
  const [seenAnchor, setSeenAnchor] = useState(jumpAnchor);
  if (seenAnchor !== jumpAnchor) {
    setSeenAnchor(jumpAnchor);
    if (jumpAnchor) decision.jumpDecision(undefined);
  }
  return { ...decision, threadRef, questions, measureQuestions };
}

/** Tells each new row which question it is part of. */
export function markForkQuestions(
  rows: ReadonlyArray<{ readonly key: string; readonly data: object | null }>,
  feed: ReadonlyArray<ThreadFeedEntry>,
) {
  const passages = forkFeedPassages(feed);
  for (const { key, data } of rows) {
    const requestId = passages.requestByRow.get(key);
    if (requestId === undefined || data === null) continue;
    const forkQuestion: ForkRowQuestion = {
      requestId,
      own: passages.rowByRequest.get(requestId) === key,
      explained: passages.explained.has(requestId),
    };
    Object.assign(data, { forkQuestion });
  }
}

/** Wraps the screen's list, inside its own provider, so the list and `actions` stay upstream's. */
export function ForkTimeline(props: {
  readonly actions: TimelineActions;
  readonly fork: ReturnType<typeof useForkTimeline>;
  readonly children: ReactElement<{
    readonly anchorItem?: { type: "activity-group"; key: string; alignment: number };
    readonly onScroll?: () => void;
  }>;
}) {
  const { actions, children } = props;
  const { threadRef, questions, decisionKey, decisionAlignment, jumpDecision, measureQuestions } =
    props.fork;
  const forkActions = useMemo<TimelineActions>(
    () => ({
      ...actions,
      onQuote: (citation) => {
        // A quote belongs to a message, so an empty reply gives way to it.
        if (questions?.release() === false)
          appendToMessage(threadRef, serializeAssistantCitation(citation) + " ");
        else requestAnimationFrame(() => actions.onQuote(citation));
      },
    }),
    [actions, questions, threadRef],
  );
  const list = useMemo(
    () =>
      cloneElement(children, {
        ...(decisionKey
          ? {
              anchorItem: {
                type: "activity-group" as const,
                key: decisionKey,
                alignment: decisionAlignment,
              },
            }
          : {}),
        onScroll: measureQuestions,
      }),
    [children, decisionKey, decisionAlignment, measureQuestions],
  );
  return (
    <TimelineContext.Provider value={forkActions}>
      <ForkJumpContext.Provider value={jumpDecision}>
        <ForkQuestionsContext value={questions}>{list}</ForkQuestionsContext>
      </ForkJumpContext.Provider>
    </TimelineContext.Provider>
  );
}
