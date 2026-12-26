import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  NO_QUESTION_REPLY,
  forkInboxLabel,
  questionReply,
  questionReplyConflict,
  questionReplyPosition,
  splitQuestions,
  takesReply,
  userInputDraftKey,
  type QuestionReplyEvent,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { createContext, useLayoutEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useQuietThreadProjection } from "../../state/entities";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { PendingUserInput } from "../../session-logic";
import { toastManager } from "../ui/toast";
import type { ChatComposerHandle } from "./ChatComposer";
import { selectForkPendingCards } from "./forkInboxCredentials";
import { snoozedDraftUntil, snoozedQuestionUntil } from "./ForkInboxSnooze.logic";
import {
  carryReply,
  isTypingMessage,
  messageHoldsText,
  moveReplyToMessage,
  readQuestionReply,
  requestHoldsText,
  scopeToRequest,
  useQuestionReplies,
  useSentAnswers,
} from "./forkQuestionDrafts";
import type { ForkTaskClick } from "./forkThreadTask";

type Conflict = { readonly kind: "revised" | "answered" | "closed" };

export function useForkQuestions(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly requests: readonly PendingUserInput[];
  readonly projection: Pick<ThreadStructure, "thread" | "runtimeRequests"> | null;
  readonly messageTarget: ComposerThreadTarget;
  readonly approvalOpen: boolean;
  readonly respondingIds: readonly RuntimeRequestId[];
  readonly composerRef: RefObject<ChatComposerHandle | null>;
}) {
  const { threadRef, requests, projection, messageTarget, approvalOpen, respondingIds } = input;
  const gt = useGT();
  const now = useNowMinute() + "Z";
  const nowMs = Date.parse(now);
  const threadKey = threadRef ? scopedThreadKey(threadRef) : null;
  const { inline, forms } = splitQuestions(requests);
  const awake = inline.filter((request) => !snoozedQuestionUntil(request.questions[0], nowMs));
  const state = useQuestionReplies((replies) =>
    threadKey === null ? NO_QUESTION_REPLY : (replies[threadKey] ?? NO_QUESTION_REPLY),
  );
  const sent = useSentAnswers();
  const sending = new Set([
    ...respondingIds,
    ...[...inline, ...(state.attached ? [state.attached] : [])].flatMap(({ requestId }) =>
      threadRef && sent[userInputDraftKey(threadRef.environmentId, threadRef.threadId, requestId)]
        ? [requestId]
        : [],
    ),
  ]);
  const [reveal, setReveal] = useState<{ readonly id: RuntimeRequestId } | null>(null);

  const holds = () => {
    const { attached } = threadRef ? readQuestionReply(threadRef) : NO_QUESTION_REPLY;
    return {
      reply: Boolean(threadRef && attached && requestHoldsText(threadRef, attached)),
      message: messageHoldsText(messageTarget),
    };
  };
  const send = (event: QuestionReplyEvent) => {
    if (!threadRef || threadKey === null) return NO_QUESTION_REPLY;
    const current = readQuestionReply(threadRef);
    const next = questionReply(current, event);
    if (next !== current) useQuestionReplies.setState({ [threadKey]: next });
    return next;
  };
  const sync = () => {
    const { reply, message } = holds();
    send({
      type: "questions",
      pending: inline,
      awake,
      holds: { reply, message: message || isTypingMessage(messageTarget) },
      composerTaken: approvalOpen || forms.length > 0,
      sending,
    });
  };
  const syncStable = useStableCallback(sync);
  const loaded = projection !== null && projection.thread.id === threadRef?.threadId;
  // Read apart from the projection, whose outline leaves rows out. A draft has no detail to read.
  const detail = useQuietThreadProjection(loaded ? threadRef : null);
  const pendingCards = selectForkPendingCards(detail?.projection ?? null);
  const questionsKey = JSON.stringify([
    threadKey,
    inline.map((request) => [request.requestId, request.questions[0]?.id]),
    awake.map((request) => request.requestId),
    [...sending],
    approvalOpen,
    forms.length > 0,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- questions arrive, change and close on the server, and what is typed at that moment lives in stores this view does not subscribe to
  useLayoutEffect(() => {
    if (loaded) syncStable();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The key is everything the server can change about the open questions.
  }, [loaded, questionsKey, syncStable]);

  const { attached } = state;
  const status = attached
    ? projection?.runtimeRequests.find((request) => request.id === attached.requestId)?.status
    : undefined;
  const mismatch =
    attached && !sending.has(attached.requestId) ? questionReplyConflict(state, inline) : null;
  const conflict: Conflict | null =
    mismatch === "closed"
      ? { kind: status === "resolved" ? "answered" : "closed" }
      : mismatch && { kind: mismatch };

  /** False when the composer holds text for something else, which it never lets go of. */
  const attach = (request: PendingUserInput) =>
    send({ type: "attach", question: request, holds: holds() }).attached?.requestId ===
    request.requestId;
  const explainHeld = () => {
    const current = threadRef ? readQuestionReply(threadRef).attached : null;
    toastManager.add({
      type: "info",
      title: current
        ? gt`Your reply to ${{ topic: forkInboxLabel(current) ?? "" }} is still in the composer`
        : gt`You have a message in the composer`,
      description: gt`Send it or clear it first.`,
      data: { threadRef },
    });
  };
  const focus = () => input.composerRef.current?.focusAtEnd();

  return {
    threadRef,
    now,
    inline,
    awake,
    forms,
    // An open secret or draft already has its own card in the conversation.
    cards: pendingCards.filter(
      (card) => card.type !== "comma_draft" || !snoozedDraftUntil(card, nowMs),
    ),
    attached,
    conflict,
    sending,
    position: questionReplyPosition(state, awake),
    reveal,
    show: useStableCallback((id: RuntimeRequestId) => setReveal({ id })),
    attach: useStableCallback(attach),
    explainHeld: useStableCallback(explainHeld),
    onReply: useStableCallback((request: PendingUserInput) => {
      if (!takesReply(request)) return;
      if (attach(request)) focus();
      else explainHeld();
    }),
    onStep: useStableCallback((by: 1 | -1) => {
      const { at } = send({ type: "step", by, pending: inline, awake, holds: holds() });
      if (at) setReveal({ id: at });
    }),
    onClear: useStableCallback(() => {
      send({ type: "clear", pending: inline, awake });
      focus();
    }),
    holdsReply: () => holds().reply,
    /** Hands the composer back for something only a message can carry, unless a reply is started. */
    release: useStableCallback(() => {
      if (attached && !holds().reply)
        flushSync(() => void send({ type: "clear", pending: inline, awake }));
    }),
    onUseNewVersion: useStableCallback(() => {
      const live = inline.find((request) => request.requestId === attached?.requestId);
      const question = live?.questions[0];
      if (!threadRef || !attached || !live || !question) return;
      carryReply(threadRef, live.requestId, attached.questions[0]!.id, question);
      attach(live);
      focus();
    }),
    onMoveToMessage: useStableCallback((requestId: RuntimeRequestId) => {
      if (!threadRef) return;
      moveReplyToMessage(threadRef, requestId);
      sync();
      focus();
    }),
    /** Emptying a reply that can no longer be sent lets go of it. */
    replyChanges:
      (change: (questionId: string, value: string) => void) =>
      (questionId: string, value: string) => {
        change(questionId, value);
        if (conflict) sync();
      },
  };
}

export type ForkQuestions = ReturnType<typeof useForkQuestions> & {
  readonly cwd: string | undefined;
  readonly canOperate: boolean;
  readonly supportsAttachments: boolean;
  readonly onSelect: (request: PendingUserInput, questionId: string, value: string) => boolean;
  readonly onAnswer: (request: PendingUserInput, task?: ForkTaskClick) => void;
  readonly onDismiss: (requestId: RuntimeRequestId) => unknown;
};

export const ForkQuestionsContext = createContext<ForkQuestions | null>(null);

/** A callback that hands the composer back first, for something only a message can carry. */
export const useReleasingReply = <Args extends ReadonlyArray<unknown>, Result>(
  forkQuestions: Pick<ReturnType<typeof useForkQuestions>, "release">,
  callback: (...args: Args) => Result,
) =>
  useStableCallback((...args: Args) => {
    forkQuestions.release();
    return callback(...args);
  });

interface DraftScope {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
}

/** Answering from a question's own card, with the composer's handlers pointed at that card. */
export function useForkCardAnswers<Scope extends DraftScope>(
  forkQuestions: Pick<ReturnType<typeof useForkQuestions>, "attach" | "explainHeld">,
  draftScope: Scope,
  handlers: {
    readonly select: (
      questionId: string,
      value: string,
      scope: ReturnType<typeof scopeToRequest<Scope>>,
    ) => boolean;
    readonly advance: (
      taskClick: ForkTaskClick | undefined,
      scope: ReturnType<typeof scopeToRequest<Scope>>,
    ) => void;
  },
) {
  const { environmentId, activeThreadId } = draftScope;
  return {
    onSelect: useStableCallback((request: PendingUserInput, questionId: string, value: string) => {
      if (
        !forkQuestions.attach(request) &&
        activeThreadId &&
        requestHoldsText({ environmentId, threadId: activeThreadId }, request)
      ) {
        forkQuestions.explainHeld();
        return false;
      }
      return handlers.select(questionId, value, scopeToRequest(draftScope, request));
    }),
    onAnswer: useStableCallback((request: PendingUserInput, taskClick?: ForkTaskClick) =>
      handlers.advance(taskClick, scopeToRequest(draftScope, request)),
    ),
  };
}
