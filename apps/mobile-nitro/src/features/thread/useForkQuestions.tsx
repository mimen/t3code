import { useAtomValue } from "@effect/atom-react";
import { isForkCommaDraftSnoozed } from "@t3tools/client-runtime/state/fork-bots";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  forkInboxLabel,
  openQuestionsKey,
  openThreadQuestions,
  type PendingThreadRequests,
  snoozedQuestionUntil,
  takesReply,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { createContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { m as mNow, useMessages } from "../../i18n/messages.ts";
import {
  attachmentSendBlockReason,
  readDraftAttachments,
  useAttachmentUploadStatuses,
  useDraftAttachments,
  useDraftImportsPending,
} from "../../state/composerAttachments.ts";
import { answerFiles, inboxAnswers, supportsAnswerFiles } from "../../state/forkAnswerFiles.ts";
import { refreshInbox } from "../../state/forkInbox.ts";
import {
  adoptSavedReply,
  carryReply,
  holdsReply,
  mirrorReply,
  moveReplyToMessage,
  questionReplies,
  replyDraftKey,
  selectReplyOption,
} from "../../state/forkQuestionReplies.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { useThreadListNow } from "../../state/threadList.ts";
import {
  respondingRequestsAtom,
  userInputDrafts,
  userInputDraftsAtom,
} from "../../state/threadRequests.ts";
import { useQueuedRunEdit } from "../../state/threadRun.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { showAlert } from "../../ui/uikit.ts";
import { focusComposer } from "./Composer.tsx";
import { setQuestionSnooze } from "./ForkQuestionSnooze.tsx";

/** The one question to offer a way to, as `place id`, so a scroll only redraws on a change. */
export const questionJumpAtom = Atom.family((_threadKey: string) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive),
);
/** Past the keyboard's opening animation. */
const KEYBOARD_SETTLE_MS = 500;

type Card = OrchestrationV2ProjectedTurnItem;
const noCards: readonly Card[] = [];

/** Open secrets and drafts, which have their own cards in the conversation. */
function openCards(rows: readonly Card[]) {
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

export function useForkQuestions(input: {
  readonly ref: ScopedThreadRef;
  readonly requests: PendingThreadRequests | null;
}) {
  const { ref, requests } = input;
  const editingQueued = useQueuedRunEdit(ref) !== null;
  const m = useMessages();
  const threadKey = scopedThreadKey(ref);
  const reply = useAtomValue(questionReplies.replyAtom(threadKey));
  const sent = useAtomValue(questionReplies.sentAtom);
  const ready = useAtomValue(questionReplies.readyAtom);
  const responding = useAtomValue(respondingRequestsAtom);
  const canOperate = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const canActOnDrafts = useAtomValue(
    serverEnvironment.actOnCommaDraft.permissionAtom(ref.environmentId),
  );
  const cards = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(ref), openCards);
  const runtimeRequests = useAtomValue(environmentThreadDetails.quietThreadAtom(ref))?.projection
    .runtimeRequests;
  const userInputs = useMemo(() => requests?.userInputs ?? [], [requests]);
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
  const open = useMemo(
    () =>
      openThreadQuestions({
        ref,
        requests: userInputs,
        reply,
        sent,
        responding: (requestId) => responding[requestId] === true,
        composerTaken: (requests?.approvals.length ?? 0) > 0 || editingQueued,
        nowMs,
      }),
    [ref, userInputs, reply, sent, responding, requests, editingQueued, nowMs],
  );
  const { attached } = open;
  const latest = useRef(open);
  useLayoutEffect(() => {
    latest.current = open;
  });

  const [reveal, setReveal] = useState<{ readonly id: string; readonly turn: number } | null>(null);
  const actions = useMemo(() => {
    const showItem = (id: string) =>
      setReveal((current) => ({ id, turn: (current?.turn ?? 0) + 1 }));
    const sync = () => {
      for (const request of latest.current.pending) adoptSavedReply(ref, request);
      questionReplies.sync(ref, latest.current);
    };
    const show = (requestId: RuntimeRequestId) => showItem("item:" + requestId);
    const explainHeld = () => {
      const current = questionReplies.read(ref).attached;
      void showAlert(
        current
          ? m(
              msg`Your reply to ${{ topic: forkInboxLabel(current) ?? "" }} is still in the composer`,
            )
          : m(msg("You have a message in the composer")),
        m(msg("Send it or clear it first.")),
      );
    };
    return {
      sync,
      showItem,
      show,
      explainHeld,
      onReply: (request: ThreadPendingUserInput, focus: boolean) => {
        if (!takesReply(request)) return;
        if (!questionReplies.attach(ref, request)) return explainHeld();
        if (!focus) return;
        focusComposer(ref);
        // The keyboard can cover the question being answered, which only the feed can tell.
        setTimeout(() => {
          if (appAtomRegistry.get(questionJumpAtom(threadKey))) show(request.requestId);
        }, KEYBOARD_SETTLE_MS);
      },
      onStep: (by: 1 | -1) => {
        const at = questionReplies.step(ref, by, latest.current);
        if (at) show(at);
      },
      onClear: () => questionReplies.clear(ref, latest.current),
      /** Hands the composer back for something only a message can carry, unless a reply is started. */
      release: () => {
        if (!questionReplies.holdsReply(ref)) questionReplies.clear(ref, latest.current);
        return questionReplies.read(ref).attached === null;
      },
      onUseNewVersion: () => {
        const from = questionReplies.read(ref).attached;
        const live = latest.current.pending.find(({ requestId }) => requestId === from?.requestId);
        if (!from || !live) return;
        carryReply(ref, from, live);
        questionReplies.attach(ref, live);
      },
      onMoveToMessage: (requestId: RuntimeRequestId) => {
        moveReplyToMessage(ref, requestId);
        sync();
      },
      onDiscard: (requestId: RuntimeRequestId) => {
        questionReplies.discard(ref, requestId);
        sync();
      },
      onSelect: (request: ThreadPendingUserInput, value: string) => {
        const held = { requestId: request.requestId, questionId: request.questions[0]!.id };
        // The composer may hold a message, which stays; a reply to this one it cannot show is kept.
        if (!questionReplies.attach(ref, request) && holdsReply(ref, held)) return explainHeld();
        selectReplyOption(ref, request, value);
      },
    };
  }, [m, ref, threadKey]);

  useLayoutEffect(() => void questionReplies.load(), []);
  const questionsKey = ready && requests ? threadKey + openQuestionsKey(open) : null;
  // What is typed when a question arrives lives in stores this screen does not subscribe to.
  useLayoutEffect(() => {
    if (questionsKey !== null) actions.sync();
  }, [questionsKey, actions]);
  const draftKey =
    attached && !editingQueued
      ? replyDraftKey(ref, { requestId: attached.requestId, questionId: attached.questions[0]!.id })
      : null;
  useLayoutEffect(() => {
    const current = latest.current.attached;
    return draftKey === null || !current ? undefined : mirrorReply(ref, current);
  }, [draftKey, ref]);

  const status =
    open.conflict === "closed" && attached
      ? runtimeRequests?.find(({ id }) => id === attached.requestId)?.status
      : undefined;
  const conflict =
    open.conflict === "closed" && status === "resolved" ? ("answered" as const) : open.conflict;

  return useMemo(() => {
    return {
      ref,
      ...open,
      ...actions,
      conflict,
      nowMs,
      draftKey,
      canOperate,
      reveal,
      cards,
      /** What the pill above the composer can go to, the attached question first. */
      targets: [
        ...open.awake.map((request) => ({
          id: "item:" + request.requestId,
          topic: forkInboxLabel(request) ?? "",
          kind:
            attached?.requestId === request.requestId ? ("attached" as const) : ("open" as const),
        })),
        ...cards.flatMap(({ item }) =>
          item.type === "secret_request"
            ? [{ id: item.id as string, topic: item.label, kind: "waiting" as const }]
            : item.type === "comma_draft" && !isForkCommaDraftSnoozed(item, nowMs)
              ? [{ id: item.id as string, topic: item.recipientName, kind: "waiting" as const }]
              : [],
        ),
      ].sort((a, b) => Number(b.kind === "attached") - Number(a.kind === "attached")),
      wakeActions: [
        ...open.pending
          .filter((request) => snoozedQuestionUntil(request.questions[0], nowMs))
          .map((request) => ({
            id: request.requestId as string,
            title: forkInboxLabel(request) ?? "",
            disabled: !canOperate,
            wake: () => void setQuestionSnooze(ref, request, null),
          })),
        ...cards.flatMap(({ item }) =>
          item.type === "comma_draft" && isForkCommaDraftSnoozed(item, nowMs)
            ? [
                {
                  id: "draft:" + item.id,
                  title: item.subject
                    ? `${item.recipientName} · ${item.subject}`
                    : item.recipientName,
                  disabled: !canActOnDrafts,
                  wake: () =>
                    void runAtomCommand(
                      appAtomRegistry,
                      serverEnvironment.actOnCommaDraft,
                      {
                        environmentId: ref.environmentId,
                        input: {
                          threadId: item.threadId,
                          turnItemId: item.id,
                          expected: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
                          action: { type: "snooze", snoozedUntil: null },
                        },
                      },
                      { reportFailure: false },
                    ).then((result) => {
                      if (result._tag === "Success") refreshInbox(ref.environmentId);
                    }),
                },
              ]
            : [],
        ),
      ],
    };
  }, [
    actions,
    attached,
    canActOnDrafts,
    canOperate,
    cards,
    conflict,
    draftKey,
    nowMs,
    open,
    ref,
    reveal,
  ]);
}

export type ForkQuestions = ReturnType<typeof useForkQuestions>;
export const ForkQuestionsContext = createContext<ForkQuestions | null>(null);

/** Sends the answer as it is now, whichever of its card and the composer asked. */
export async function sendQuestionAnswer(
  ref: ScopedThreadRef,
  request: ThreadPendingUserInput,
  action: "reply" | "done",
): Promise<string | null> {
  const question = request.questions[0]!;
  const files = answerFiles(ref, request);
  const drafts = userInputDrafts(appAtomRegistry.get(userInputDraftsAtom), ref, request);
  const result = await files
    .send(drafts[question.id], readDraftAttachments(files.key), action)
    .catch(() => mNow(msg("Could not send the answer")));
  if (result === null) {
    questionReplies.settleSent(ref, request.requestId);
    questionReplies.discard(ref, request.requestId);
  }
  // An answer already on its way reports nothing.
  return result === undefined ? "" : result;
}

/** One question's answer, for its card and for the composer replying to it. */
export function useForkQuestionAnswer(ref: ScopedThreadRef, request: ThreadPendingUserInput) {
  const m = useMessages();
  const question = request.questions[0]!;
  const draft = userInputDrafts(useAtomValue(userInputDraftsAtom), ref, request)[question.id];
  const key = replyDraftKey(ref, { requestId: request.requestId, questionId: question.id });
  const files = useDraftAttachments(key);
  const importing = useDraftImportsPending(key);
  const capabilities = useAtomValue(serverEnvironment.configValueAtom(ref.environmentId))
    ?.environment.capabilities;
  const blocked =
    attachmentSendBlockReason(ref.environmentId, files, useAttachmentUploadStatuses(), m) ??
    (files.length > 0 && !supportsAnswerFiles(capabilities, request)
      ? m(msg("This server does not support file attachments."))
      : null);
  const hasReply = !!draft?.customAnswer?.trim() || files.length > 0;
  return {
    draft,
    files,
    blocked,
    hasReply,
    ready:
      !blocked &&
      !importing &&
      (question.forkTask ? hasReply : inboxAnswers(question, draft, files.length, false) !== null),
  };
}

const noDrafts = Atom.make<Atom.Type<typeof userInputDraftsAtom>>({});

/** Whether the composer's Send has an answer: typed words, files or a picked option. */
export function useForkReplyReady(
  reply: {
    readonly draftKey: string;
    readonly threadRef: ScopedThreadRef;
    readonly request: ThreadPendingUserInput;
    readonly held: boolean;
  } | null,
): boolean {
  const drafts = useAtomValue(reply ? userInputDraftsAtom : noDrafts);
  const files = useDraftAttachments(reply?.draftKey ?? "");
  if (!reply || reply.held) return false;
  const question = reply.request.questions[0]!;
  const draft = userInputDrafts(drafts, reply.threadRef, reply.request)[question.id];
  return question.forkTask
    ? !!draft?.customAnswer?.trim() || files.length > 0
    : inboxAnswers(question, draft, files.length, false) !== null;
}
