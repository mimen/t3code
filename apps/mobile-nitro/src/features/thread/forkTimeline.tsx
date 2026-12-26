import type {
  deriveThreadFeedPresentation,
  ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { MessageId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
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
import { useForkQuestionPlaces } from "./ForkQuestionJump.tsx";
import { type TimelineActions, TimelineContext } from "./Timeline.tsx";
import { useForkDecisionJump } from "./useForkDecisionJump.ts";
import { type ForkQuestions, ForkQuestionsContext } from "./useForkQuestions.tsx";

/** What the Inbox adds to a thread's timeline: its open questions, and the decision it shows. */
export function useForkTimeline(input: {
  readonly threadRef: ScopedThreadRef;
  readonly questions: ForkQuestions | null;
  readonly forkDecisionId: string | undefined;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly ready: boolean;
  readonly setExpandedRows: Dispatch<SetStateAction<ReadonlySet<string>>>;
}) {
  const { threadRef, questions, forkDecisionId, items, ready, setExpandedRows } = input;
  const decision = useForkDecisionJump(threadRef, forkDecisionId, items, ready, questions?.reveal);
  const { decisionKey } = decision;
  const measureQuestions = useForkQuestionPlaces(questions, threadRef, items);
  const [openedDecision, setOpenedDecision] = useState<string | null>(null);
  if (openedDecision !== decisionKey) {
    setOpenedDecision(decisionKey);
    if (decisionKey) setExpandedRows((current) => new Set(current).add(decisionKey));
  }
  return { ...decision, threadRef, questions, measureQuestions };
}

/** `present`, with the work a decision led to kept out of the folds. */
export const revealing =
  (
    present: typeof deriveThreadFeedPresentation,
    revealedMessageId: MessageId | null,
  ): typeof deriveThreadFeedPresentation =>
  (feed, run, runs, groups, started, runless, cache, display, ...rest): ThreadFeedEntry[] =>
    present(
      feed,
      run,
      runs,
      groups,
      started,
      runless,
      cache,
      display && { ...display, revealedMessageId },
      ...rest,
    );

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
