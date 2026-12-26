import { useAtomValue } from "@effect/atom-react";
import { isForkCommaDraftSnoozed } from "@t3tools/client-runtime/state/fork-bots";
import {
  appendUnsentAnswers,
  forkInboxLabel,
  NO_QUESTION_REPLY,
  openQuestionsKey,
  openThreadQuestions,
  type PendingThreadRequests,
  takesReply,
  type ThreadPendingUserInput,
  unsentCustomAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import {
  type EnvironmentId,
  MessageId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import type { ModelSelection } from "@t3tools/contracts";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { createContext, useEffect, useLayoutEffect, useRef } from "react";
import { type EmitterSubscription, Keyboard } from "react-native";
import * as Dialog from "../components/ui/Dialog";
import type { ForkInboxBarProps } from "../features/threads/forkInboxTypes";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { useThreadListNow } from "../features/threads/use-thread-list-now";
import { voiceInputAtom } from "../features/voice-input/VoiceInputProvider";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useStableCallback } from "../lib/useStableCallback";
import { appAtomRegistry } from "./atom-registry";
import { userInputDraftsByRequestKeyAtom } from "./fork-answer-drafts";
import {
  adoptSavedReply,
  carryReply,
  holdsReply,
  mirrorReply,
  questionReplies,
  replyDraftKey,
  setDictationReader,
} from "./fork-question-replies";
import { useQueuedRunEdit } from "./queued-run-edit";
import { useEnvironmentScope } from "./session";
import { environmentThreadDetails } from "./threads";
import { getComposerDraftSnapshot, setComposerDraftText } from "./use-composer-drafts";
import {
  returnUnsentAttachmentsToThreadDraft,
  useThreadRequestsForInbox,
} from "./use-selected-thread-requests";
import { useQuietThreadStructure } from "./use-thread-detail";

type Thread = {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly modelSelection?: ModelSelection;
};

setDictationReader((draftKey) => {
  const { ownerKey, state } = appAtomRegistry.get(voiceInputAtom).session.getSnapshot();
  return ownerKey === draftKey && voiceInputBlocksSubmission(state);
});

const noCards: readonly OrchestrationV2ProjectedTurnItem[] = [];
const noItemsAtom = Atom.make(noCards);
/** The one question to offer a way to, as `place id`, so a scroll only redraws on a change. */
export const questionJumpAtom = Atom.family((_threadKey: string) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive),
);
/** Answers on their way, whether the card or the composer sent them. */
const respondingAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(Atom.keepAlive);

/** Hands a reply's words and files to the thread's own message. */
function moveReplyToMessage(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
) {
  const threadKey = scopedThreadKey(environmentId, threadId);
  const answers = unsentCustomAnswers(
    appAtomRegistry.get(userInputDraftsByRequestKeyAtom),
    environmentId,
    threadId,
    [requestId],
  );
  if (answers.length > 0)
    setComposerDraftText(
      threadKey,
      appendUnsentAnswers(getComposerDraftSnapshot(threadKey).text, answers),
    );
  returnUnsentAttachmentsToThreadDraft(environmentId, threadId, [requestId]);
}

/** Open secrets and drafts, which have their own cards in the conversation. */
function openCards(rows: readonly OrchestrationV2ProjectedTurnItem[]) {
  const open = rows.filter(
    ({ item, visibility, sourceThreadId }) =>
      visibility === "local" &&
      item.threadId === sourceThreadId &&
      ((item.type === "secret_request" &&
        item.status === "waiting" &&
        item.secretStatus === "pending") ||
        (item.type === "comma_draft" && item.draftStatus === "open")),
  );
  return open.length ? open : noCards;
}

export function useForkQuestions(
  thread: Thread | null,
  requests: PendingThreadRequests | null | undefined,
  inbox: { readonly wakeActions: ForkInboxBarProps["wakeActions"] },
) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(
    thread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const ref = thread ? { environmentId: thread.environmentId, threadId: thread.id } : null;
  const threadKey = ref ? scopedThreadKey(ref.environmentId, ref.threadId) : "";
  const reply = useAtomValue(questionReplies.replyAtom(threadKey));
  const sent = useAtomValue(questionReplies.sentAtom);
  const ready = useAtomValue(questionReplies.readyAtom);
  const responding = useAtomValue(respondingAtom);
  const structure = useQuietThreadStructure(ref);
  const editingQueued = useQueuedRunEdit(threadKey) !== null;
  const cards = useAtomValue(
    ref ? environmentThreadDetails.timelineVisibleTurnItemsAtom(ref) : noItemsAtom,
    openCards,
  );
  const userInputs = requests?.userInputs ?? [];
  const nowMs = Date.parse(
    useThreadListNow([
      ...userInputs.map((request) => ({
        snoozedUntil: request.questions[0]?.forkSnoozedUntil ?? null,
      })),
      ...cards.map(({ item }) => ({
        snoozedUntil: item.type === "comma_draft" ? (item.forkSnoozedUntil ?? null) : null,
      })),
    ]),
  );
  const open = openThreadQuestions({
    ref: ref ?? { environmentId: "" as EnvironmentId, threadId: "" as ThreadId },
    requests: userInputs,
    reply: ref ? reply : NO_QUESTION_REPLY,
    sent,
    responding: (requestId) =>
      ref !== null && responding.has(userInputDraftKey(ref.environmentId, ref.threadId, requestId)),
    composerTaken: (requests?.approvals.length ?? 0) > 0 || editingQueued,
    nowMs,
  });
  const { attached, awake } = open;

  const sync = useStableCallback(() => {
    if (!ref) return;
    for (const request of open.pending) adoptSavedReply(ref, request);
    questionReplies.sync(ref, open);
  });
  // Read once: the composer waits for it before a question may take the draft's place.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the cleared questions from native storage
  useLayoutEffect(() => void questionReplies.load(), []);
  const keyboardShownRef = useRef<EmitterSubscription | null>(null);
  const keyboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearKeyboardReveal = () => {
    keyboardShownRef.current?.remove();
    keyboardShownRef.current = null;
    if (keyboardTimerRef.current !== null) {
      clearTimeout(keyboardTimerRef.current);
      keyboardTimerRef.current = null;
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cleans up pending keyboard listener and jump timer on unmount
  useEffect(
    () => () => {
      keyboardShownRef.current?.remove();
      keyboardShownRef.current = null;
      if (keyboardTimerRef.current !== null) {
        clearTimeout(keyboardTimerRef.current);
        keyboardTimerRef.current = null;
      }
    },
    [],
  );
  const questionsKey = ready && requests ? threadKey + openQuestionsKey(open) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- questions arrive, change and close on the server, and what is typed at that moment lives in stores this screen does not subscribe to
  useLayoutEffect(() => {
    if (questionsKey !== null) sync();
  }, [questionsKey, sync]);
  const draftKey =
    ref && attached && !editingQueued
      ? replyDraftKey(ref, { requestId: attached.requestId, questionId: attached.questions[0]!.id })
      : null;
  const mirror = useStableCallback(() =>
    ref && attached ? mirrorReply(ref, attached) : undefined,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the composer's native draft store and the answer store on the same text while a reply is open
  useLayoutEffect(() => (draftKey === null ? undefined : mirror()), [draftKey, mirror]);

  const composerRef = useRef<{ readonly focus: () => void } | null>(null);
  const itemId = (requestId: RuntimeRequestId) =>
    structure?.projection.turnItems.findLast(
      (item) => item.type === "user_input_request" && item.requestId === requestId,
    )?.id ?? "item:" + requestId;
  const showItem = useStableCallback((id: string) =>
    requestThreadMessageJump(threadKey, MessageId.make(id)),
  );
  const attach = useStableCallback((request: ThreadPendingUserInput) =>
    ref ? questionReplies.attach(ref, request) : false,
  );
  const explainHeld = useStableCallback(() => {
    const current = ref ? questionReplies.read(ref).attached : null;
    Dialog.alert(
      current
        ? gt`Your reply to ${{ topic: forkInboxLabel(current) ?? "" }} is still in the composer`
        : gt`You have a message in the composer`,
      gt`Send it or clear it first.`,
    );
  });
  const status =
    open.conflict === "closed" && attached
      ? structure?.projection.runtimeRequests.find(({ id }) => id === attached.requestId)?.status
      : undefined;

  return {
    thread,
    ref,
    canOperate,
    ...inbox,
    ...open,
    nowMs,
    draftKey,
    conflict:
      open.conflict === "closed" && status === "resolved" ? ("answered" as const) : open.conflict,
    cards: cards.filter(
      ({ item }) => item.type !== "comma_draft" || !isForkCommaDraftSnoozed(item, nowMs),
    ),
    /** What the pill above the composer can go to, the attached question first. */
    targets: [
      ...awake.map((request) => ({
        id: itemId(request.requestId),
        topic: forkInboxLabel(request) ?? "",
        kind: attached?.requestId === request.requestId ? ("attached" as const) : ("open" as const),
      })),
      ...cards.flatMap(({ item }) =>
        item.type === "secret_request"
          ? [{ id: item.id as string, topic: item.label, kind: "waiting" as const }]
          : item.type === "comma_draft" && !isForkCommaDraftSnoozed(item, nowMs)
            ? [{ id: item.id as string, topic: item.recipientName, kind: "waiting" as const }]
            : [],
      ),
    ].sort((a, b) => Number(b.kind === "attached") - Number(a.kind === "attached")),
    setComposer: useStableCallback((composer: { readonly focus: () => void } | null) => {
      composerRef.current = composer;
    }),
    showItem,
    show: useStableCallback((requestId: RuntimeRequestId) => showItem(itemId(requestId))),
    attach,
    explainHeld,
    onReply: useStableCallback((request: ThreadPendingUserInput, focus: boolean) => {
      if (!takesReply(request)) return;
      if (!attach(request)) return explainHeld();
      if (!focus) return;
      clearKeyboardReveal();
      if (!Keyboard.isVisible()) {
        // The keyboard can cover the question being answered, which only the feed can tell.
        keyboardShownRef.current = Keyboard.addListener("keyboardDidShow", () => {
          keyboardShownRef.current?.remove();
          keyboardShownRef.current = null;
          keyboardTimerRef.current = setTimeout(() => {
            keyboardTimerRef.current = null;
            if (appAtomRegistry.get(questionJumpAtom(threadKey)))
              showItem(itemId(request.requestId));
          }, 100);
        });
      }
      // Attaching changes the composer's draft, which can replace its editor on the next render.
      requestAnimationFrame(() => composerRef.current?.focus());
    }),
    onStep: useStableCallback((by: 1 | -1) => {
      const at = ref ? questionReplies.step(ref, by, open) : null;
      if (at) showItem(itemId(at));
    }),
    onClear: useStableCallback(() => {
      if (ref) questionReplies.clear(ref, open);
    }),
    /** Hands the composer back for something only a message can carry, unless a reply is started. */
    release: useStableCallback(() => {
      if (ref && attached && !questionReplies.holdsReply(ref)) questionReplies.clear(ref, open);
    }),
    onUseNewVersion: useStableCallback(() => {
      const live = open.pending.find((request) => request.requestId === attached?.requestId);
      if (!ref || !attached || !live) return;
      carryReply(ref, attached, live);
      questionReplies.attach(ref, live);
    }),
    onMoveToMessage: useStableCallback((requestId: RuntimeRequestId) => {
      if (!ref) return;
      moveReplyToMessage(ref.environmentId, ref.threadId, requestId);
      questionReplies.discard(ref, requestId);
      sync();
    }),
    onDiscard: useStableCallback((requestId: RuntimeRequestId) => {
      if (!ref) return;
      questionReplies.discard(ref, requestId);
      sync();
    }),
    /** Emptying a reply that can no longer be sent lets go of it. */
    onReplyChange: useStableCallback(() => {
      if (open.conflict) sync();
    }),
  };
}

export type ForkQuestions = ReturnType<typeof useForkQuestions>;
export const ForkQuestionsContext = createContext<ForkQuestions | null>(null);

/** One question's answer, for its card and for the composer replying to it. */
export function useForkQuestionAnswer(
  questions: ForkQuestions | null,
  request: ThreadPendingUserInput | null,
) {
  const thread = questions?.thread ?? null;
  const state = useThreadRequestsForInbox(
    thread,
    request && { approvals: [], userInputs: [request] },
    true,
  );
  const question = request?.questions[0];
  const draft = question ? state.activePendingUserInputDrafts[question.id] : undefined;
  return {
    draft,
    drafts: state.activePendingUserInputDrafts,
    ready: state.activePendingUserInputAnswers !== null && !draft?.attachmentsBlocked,
    snoozing: request !== null && state.respondingUserInputId === request.requestId,
    snooze: state.inboxBar.onLater,
    dismiss: state.onDismissUserInput,
    select: (value: string) => {
      if (!questions?.ref || !request || !question) return;
      const reply = { requestId: request.requestId, questionId: question.id };
      // The composer may hold a message, which stays; a reply to this one it cannot show is kept too.
      if (!questions.attach(request) && holdsReply(questions.ref, reply)) {
        questions.explainHeld();
        return;
      }
      state.onSelectUserInputOption(request.requestId, question, value);
      setComposerDraftText(replyDraftKey(questions.ref, reply), "");
    },
    submit: async (taskDone?: boolean) => {
      if (!questions?.ref || !request) return false;
      const { ref } = questions;
      const key = userInputDraftKey(ref.environmentId, ref.threadId, request.requestId);
      if (appAtomRegistry.get(respondingAtom).has(key)) return false;
      appAtomRegistry.update(respondingAtom, (keys) => new Set(keys).add(key));
      const result = await state
        .onSubmitUserInput(taskDone)
        .then((answered) => {
          if (answered?._tag === "Success") questionReplies.settleSent(ref, request.requestId);
          return answered;
        })
        .finally(() =>
          appAtomRegistry.update(
            respondingAtom,
            (keys) => new Set([...keys].filter((other) => other !== key)),
          ),
        );
      return result?._tag === "Success";
    },
  };
}
