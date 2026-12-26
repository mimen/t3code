import { useAtomValue } from "@effect/atom-react";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  questionAnswerModel,
  takesReply,
  type ThreadPendingUserInput,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import type { ProviderUserInputAnswers } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import { useLayoutEffect } from "react";

import {
  attachmentSendBlockReason,
  useAttachmentUploadStatuses,
  useDraftAttachments,
  useDraftImportsPending,
} from "../../state/composerAttachments.ts";
import { mirrorReply, replyDraftKey, selectReplyOption } from "../../state/forkQuestionReplies.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  selectUserInputOption,
  setUserInputCustomAnswer,
  userInputDrafts,
  userInputDraftsAtom,
} from "../../state/threadRequests.ts";
import { composerSettingsAtom } from "../../state/threads.ts";
import { inboxReplyFiles } from "./InboxReplyBox.tsx";

/** What the user typed as a task's outcome, by request, until it goes out. */
export const inboxOutcomesAtom = Atom.make<Readonly<Record<string, string>>>({}).pipe(
  Atom.keepAlive,
);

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
  const single = item.questions.length === 1 ? request.questions[0]! : null;
  const draftKey =
    single && takesReply(request)
      ? replyDraftKey(threadRef, { requestId: item.requestId, questionId: single.id })
      : null;
  // The reply box edits a draft, and the card reads the answer, so the two follow each other.
  useLayoutEffect(
    () => (draftKey === null ? undefined : mirrorReply(threadRef, request)),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the key names the request and version, and a new object for the same one must not restart the mirror
    [draftKey],
  );
  const saved = userInputDrafts(useAtomValue(userInputDraftsAtom), threadRef, request);
  const files = useDraftAttachments(draftKey ?? "");
  const importing = useDraftImportsPending(draftKey ?? "");
  const drafts =
    single && files.length
      ? { ...saved, [single.id]: { ...saved[single.id], attachmentCount: files.length } }
      : saved;
  const draft = single ? drafts[single.id] : undefined;
  const statuses = useAttachmentUploadStatuses();
  const blocked = importing || attachmentSendBlockReason(environmentId, files, statuses) !== null;
  return {
    request,
    single,
    draftKey,
    drafts,
    draft,
    answers: buildPendingUserInputAnswers(request.questions, drafts),
    answerable: input.canOperate && request.responseCapability !== "not_resumable",
    blocked,
    outcomeKey: userInputDraftKey(environmentId, threadId, item.requestId),
    typed: draft?.customAnswer?.trim() ?? "",
    select: (question: ThreadPendingUserInput["questions"][number], value: string) =>
      draftKey
        ? selectReplyOption(threadRef, request, value)
        : selectUserInputOption(threadRef, request, question, value),
    type: (question: ThreadPendingUserInput["questions"][number], value: string) =>
      setUserInputCustomAnswer(threadRef, request, question, value),
    /** The answer with its files, as data that can be stored and sent later. */
    async prepare(answers: ProviderUserInputAnswers) {
      const references = draftKey ? await inboxReplyFiles(draftKey, environmentId) : [];
      if (references === null) return null;
      return {
        answers,
        ...(single && references.length
          ? { attachmentsByQuestionId: { [single.id]: references } }
          : {}),
        ...questionAnswerModel(
          request,
          thread?.modelSelection,
          appAtomRegistry.get(composerSettingsAtom(threadRef)).modelSelection,
        ),
      };
    },
  };
}
