import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import {
  questionAnswerModel,
  takesReply,
  type ThreadPendingUserInput,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import type { ProviderUserInputAnswers, UserInputAttachments } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { useLayoutEffect } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { mirrorReply, replyDraftKey } from "../../state/fork-question-replies";
import { questionAttachmentPreparationAtom } from "../../state/question-attachments";
import { composerDraftsAtom, setComposerDraftText } from "../../state/use-composer-drafts";
import { useThreadRequestsForInbox } from "../../state/use-selected-thread-requests";

/** What the user typed as a task's outcome, by request, until it goes out. */
export const inboxOutcomesAtom = Atom.make<Readonly<Record<string, string>>>({}).pipe(
  Atom.keepAlive,
);

/** The files of a draft as a server knows them, or null while one is not there yet. */
export function uploadedFiles(
  draftKey: string,
  environmentId: EnvironmentId,
): UserInputAttachments[string] | null {
  if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[draftKey] ?? 0) > 0) return null;
  const files = appAtomRegistry.get(composerDraftsAtom)[draftKey]?.attachments ?? [];
  if (
    files.some((file) => !file.uploadedAttachmentId || file.uploadEnvironmentId !== environmentId)
  )
    return null;
  return files.map((file) => ({
    type: file.type,
    id: file.uploadedAttachmentId!,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
  }));
}

/** An Inbox question as the request a thread would show, with what is answered so far. */
export function useInboxAnswer(input: {
  readonly item: ForkInboxQuestionItem;
  readonly detail: ForkInboxItemResult;
  readonly threadRef: ScopedThreadRef;
  readonly thread: EnvironmentThreadShell | null;
  readonly createdAt: string;
  readonly canOperate: boolean;
}) {
  const { item, detail, threadRef, thread } = input;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const request: ThreadPendingUserInput = {
    requestId: item.requestId,
    createdAt: input.createdAt,
    questions: item.questions.map((question) => ({
      ...question,
      multiSelect: question.multiSelect ?? false,
    })),
    ...(item.responseMode ? { responseMode: item.responseMode } : {}),
    responseCapability: detail.responseCapability ?? "message",
    // Dismissing sits with the page's own actions.
    dismissible: false,
  };
  const state = useThreadRequestsForInbox(
    {
      environmentId,
      id: threadId,
      ...(thread ? { modelSelection: thread.modelSelection } : {}),
    },
    { approvals: [], userInputs: [request] },
    true,
  );
  const single = item.questions.length === 1 ? request.questions[0]! : null;
  const draftKey =
    single && takesReply(request)
      ? replyDraftKey(threadRef, { requestId: item.requestId, questionId: single.id })
      : null;
  // The reply box edits a draft, and the card reads the answer, so the two follow each other.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the native editor's draft store and the answer store on the same text while the page is open
  useLayoutEffect(
    () => (draftKey === null ? undefined : mirrorReply(threadRef, request)),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the key names the request and version, and a new object for the same one must not restart the mirror
    [draftKey],
  );
  const drafts = state.activePendingUserInputDrafts;
  const draft = single ? drafts[single.id] : undefined;
  const blocked = request.questions.some(({ id }) => drafts[id]?.attachmentsBlocked);
  const answerable = input.canOperate && request.responseCapability !== "not_resumable";
  return {
    request,
    single,
    draftKey,
    drafts,
    draft,
    answers: state.activePendingUserInputAnswers,
    answerable,
    blocked,
    outcomeKey: userInputDraftKey(environmentId, threadId, item.requestId),
    typed: draft?.customAnswer?.trim() ?? "",
    files: draft?.attachmentCount ?? 0,
    select: (question: ThreadPendingUserInput["questions"][number], value: string) => {
      state.onSelectUserInputOption(item.requestId, question, value);
      if (draftKey) setComposerDraftText(draftKey, "");
    },
    type: (questionId: string, value: string) =>
      state.onChangeUserInputCustomAnswer(item.requestId, questionId, value),
    /** The answer with its files, as data that can be stored and sent later. */
    prepare(answers: ProviderUserInputAnswers) {
      const attachments: Record<string, UserInputAttachments[string]> = {};
      for (const { id } of request.questions) {
        const files = uploadedFiles(
          replyDraftKey(threadRef, { requestId: item.requestId, questionId: id }),
          environmentId,
        );
        if (files === null) {
          Dialog.alert(
            gt`Attachments are not ready`,
            gt`Wait for uploads to finish, or retry failed uploads.`,
          );
          return null;
        }
        if (files.length > 0) attachments[id] = files;
      }
      const pick =
        appAtomRegistry.get(composerDraftsAtom)[scopedThreadKey(environmentId, threadId)]
          ?.modelSelection;
      return {
        answers,
        ...(Object.keys(attachments).length ? { attachmentsByQuestionId: attachments } : {}),
        ...questionAnswerModel(request, thread?.modelSelection, pick),
      };
    },
  };
}

export type InboxAnswer = ReturnType<typeof useInboxAnswer>;
