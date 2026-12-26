import {
  setPendingUserInputCustomAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  keepHeldReplies,
  NO_QUESTION_REPLY,
  type QuestionReply,
  type ThreadRequestsResolved,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { RuntimeRequestId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  type ComposerThreadTarget,
  composerDraftHasUserContent,
  composerTargetKey,
  type DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { createMemoryStorage, resolveStorage } from "../../lib/storage";
import { threadContextsReferencedByAnswer } from "../../pendingUserInput";
import {
  clearQuestionAttachmentDraft,
  countQuestionAttachments,
  hasActiveVoiceInputForQuestionRequest,
  moveDraftAttachments,
  questionAttachmentDraftId,
  questionAttachmentDraftPrefix,
  returnUnsentAnswersToThreadDraft,
  usePendingUserInputAnswers,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import type { PendingUserInput } from "../../session-logic";
import { hasActiveVoiceInput } from "../../speech/voiceInputSession";
import { COMPOSER_TYPING_IDLE_MS } from "./composerTypingGuard";
import { pendingDraftWork } from "./pendingDraftWork";
import { countPreparingComposerImages } from "./preparingComposerImages";

const decodePassed = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.Struct({ passed: Schema.Array(RuntimeRequestId) })),
);

/** What each thread's composer is answering. Only the cleared questions outlive a reload. */
export const useQuestionReplies = create<Record<string, QuestionReply>>()(
  persist((): Record<string, QuestionReply> => ({}), {
    name: "t3code:fork-question-replies:v1",
    storage: createJSONStorage(() =>
      resolveStorage(typeof window !== "undefined" ? window.localStorage : createMemoryStorage()),
    ),
    partialize: (state) =>
      Object.fromEntries(
        Object.entries(state).flatMap(([key, { passed }]) =>
          passed.length ? [[key, { ...NO_QUESTION_REPLY, passed }]] : [],
        ),
      ),
    merge: (stored, current) => {
      const decoded = decodePassed(stored);
      return decoded._tag === "None"
        ? current
        : Object.fromEntries(
            Object.entries(decoded.value).map(([key, { passed }]) => [
              key,
              { ...NO_QUESTION_REPLY, passed },
            ]),
          );
    },
  }),
);

export function readQuestionReply(threadRef: ScopedThreadRef): QuestionReply {
  return useQuestionReplies.getState()[scopedThreadKey(threadRef)] ?? NO_QUESTION_REPLY;
}

function questionHoldsText(
  { environmentId, threadId }: ScopedThreadRef,
  requestId: RuntimeRequestId,
  questionId: string,
): boolean {
  const answers =
    usePendingUserInputAnswers.getState()[userInputDraftKey(environmentId, threadId, requestId)];
  const draft = questionAttachmentDraftId(environmentId, threadId, requestId, questionId);
  return (
    Boolean(answers?.[questionId]?.customAnswer?.trim()) ||
    countQuestionAttachments([draft]) > 0 ||
    pendingDraftWork.has(draft) ||
    hasActiveVoiceInputForQuestionRequest(environmentId, threadId, requestId, [{ id: questionId }])
  );
}

export const requestHoldsText = (threadRef: ScopedThreadRef, request: PendingUserInput) =>
  questionHoldsText(threadRef, request.requestId, request.questions[0]!.id);

const messageTypedAt = new Map<string, number>();

/** Someone who just emptied a message to retype it is still writing to the thread. */
export function noteMessageTyping(target: string, typing: boolean): void {
  if (typing) messageTypedAt.set(target, Date.now());
  else messageTypedAt.delete(target);
}

export const isTypingMessage = (target: ComposerThreadTarget) =>
  Date.now() - (messageTypedAt.get(composerTargetKey(target)) ?? -Infinity) <
  COMPOSER_TYPING_IDLE_MS;

export function messageHoldsText(target: ComposerThreadTarget): boolean {
  const key = composerTargetKey(target);
  return (
    composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(target)) ||
    countPreparingComposerImages(key) > 0 ||
    pendingDraftWork.has(key) ||
    hasActiveVoiceInput(key)
  );
}

/** Answers this client got accepted, until the server reports the request closed. */
export const useSentAnswers = create<Record<string, true>>(() => ({}));
const keptReplies = new Set<string>();

const decodeQuestionKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);
const decodeAnswerKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
);

/** Every question version of the thread that has a stored answer or files. */
function storedQuestions({ environmentId, threadId }: ScopedThreadRef) {
  const questions: { requestId: RuntimeRequestId; questionId: string }[] = [];
  for (const [key, answers] of Object.entries(usePendingUserInputAnswers.getState())) {
    const decoded = decodeAnswerKey(key);
    if (decoded._tag === "None") continue;
    const [environment, thread, requestId] = decoded.value;
    if (environment === environmentId && thread === threadId)
      for (const questionId of Object.keys(answers))
        questions.push({ requestId: RuntimeRequestId.make(requestId), questionId });
  }
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  for (const key of new Set([
    ...Object.keys(useComposerDraftStore.getState().draftsByThreadKey),
    ...Object.keys(useQuestionAttachmentPreparation.getState().counts),
  ])) {
    if (!key.startsWith(prefix)) continue;
    const decoded = decodeQuestionKey(decodeURIComponent(key.slice(prefix.length)));
    if (decoded._tag === "Some")
      questions.push({
        requestId: RuntimeRequestId.make(decoded.value[0]),
        questionId: decoded.value[1],
      });
  }
  return questions;
}

/** Keeps a reply its question closed on, and forgets answers the server has now confirmed. */
export function keepUnsentReplies(event: ThreadRequestsResolved): ThreadRequestsResolved {
  const { environmentId, threadId } = event;
  const threadRef = { environmentId, threadId };
  const pending = new Set(event.pendingRequestIds);
  const draftKey = (requestId: RuntimeRequestId) =>
    userInputDraftKey(environmentId, threadId, requestId);
  const result = keepHeldReplies(event, {
    attached: readQuestionReply(threadRef).attached,
    stored: storedQuestions(threadRef),
    sent: (requestId) => useSentAnswers.getState()[draftKey(requestId)] === true,
    holds: ({ requestId, questionId }) => questionHoldsText(threadRef, requestId, questionId),
  });
  for (const requestId of result.kept) keptReplies.add(draftKey(requestId));
  useSentAnswers.setState(
    (sent) =>
      Object.fromEntries(
        Object.entries(sent).filter(([key]) => {
          const decoded = decodeAnswerKey(key);
          return (
            decoded._tag === "Some" &&
            (decoded.value[0] !== environmentId ||
              decoded.value[1] !== threadId ||
              pending.has(RuntimeRequestId.make(decoded.value[2])))
          );
        }),
      ),
    true,
  );
  return result.event;
}

/** The question closed while this client's answer was on its way, so the reply is still here. */
export const replyWasKept = (threadRef: ScopedThreadRef, requestId: RuntimeRequestId) =>
  keptReplies.has(userInputDraftKey(threadRef.environmentId, threadRef.threadId, requestId));

export function discardReply(threadRef: ScopedThreadRef, requestId: RuntimeRequestId): void {
  const { environmentId, threadId } = threadRef;
  const key = userInputDraftKey(environmentId, threadId, requestId);
  for (const question of storedQuestions(threadRef))
    if (question.requestId === requestId)
      clearQuestionAttachmentDraft(
        questionAttachmentDraftId(environmentId, threadId, requestId, question.questionId),
      );
  keptReplies.delete(key);
  usePendingUserInputAnswers.setState(({ [key]: _, ...rest }) => rest, true);
}

/** The server can report the request closed before or after it accepts this client's answer. */
export function settleSentAnswer(threadRef: ScopedThreadRef, requestId: RuntimeRequestId): void {
  const key = userInputDraftKey(threadRef.environmentId, threadRef.threadId, requestId);
  if (keptReplies.has(key)) discardReply(threadRef, requestId);
  else useSentAnswers.setState({ [key]: true });
}

export function moveReplyToMessage(threadRef: ScopedThreadRef, requestId: RuntimeRequestId): void {
  returnUnsentAnswersToThreadDraft(threadRef.environmentId, threadRef.threadId, [requestId]);
  discardReply(threadRef, requestId);
}

export function restoreReplyText(
  { environmentId, threadId }: ScopedThreadRef,
  requestId: RuntimeRequestId,
  from: string,
  question: PendingUserInputQuestion,
): void {
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const answers = usePendingUserInputAnswers.getState()[key];
  const text = answers?.[from]?.customAnswer;
  if (!text?.trim() || question.allowCustomAnswer === false) return;
  const draftId = (id: string): DraftId =>
    questionAttachmentDraftId(environmentId, threadId, requestId, id);
  const store = useComposerDraftStore.getState();
  const contexts = threadContextsReferencedByAnswer(
    text,
    store.getComposerDraft(draftId(from))?.threadContexts ?? [],
  );
  if (contexts.length)
    store.addThreadContexts(draftId(question.id), contexts, { appendReference: false });
  const { [from]: _, ...rest } = answers ?? {};
  usePendingUserInputAnswers.setState({
    [key]: { ...rest, [question.id]: setPendingUserInputCustomAnswer(question, undefined, text) },
  });
}

/** Moves a held reply to the question's new version, unless that version already has one. */
export function carryReply(
  threadRef: ScopedThreadRef,
  requestId: RuntimeRequestId,
  from: string,
  question: PendingUserInputQuestion,
): void {
  const { environmentId, threadId } = threadRef;
  if (questionHoldsText(threadRef, requestId, question.id)) return;
  restoreReplyText(threadRef, requestId, from, question);
  moveDraftAttachments(
    questionAttachmentDraftId(environmentId, threadId, requestId, from),
    questionAttachmentDraftId(environmentId, threadId, requestId, question.id),
  );
}

/** What answering reads, pointed at one request: the attached question's, or a card's own. */
export function scopeToRequest<
  Scope extends { readonly environmentId: string; readonly activeThreadId: string | null },
>(scope: Scope, request: PendingUserInput | null) {
  return {
    activePendingUserInput: request,
    activePendingRequestKey: userInputDraftKey(
      scope.environmentId,
      scope.activeThreadId,
      request?.requestId,
    ),
    draftScope: { ...scope, activePendingUserInput: request },
  };
}
