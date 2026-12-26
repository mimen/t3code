import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { UserInputAttachments } from "@t3tools/contracts";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import { getMessages, msg } from "gt-react";
import { useShallow } from "zustand/react/shallow";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import {
  clearQuestionAttachmentDraft,
  questionAttachmentDraftId,
  useQuestionAttachmentPreparation,
  usePendingUserInputAnswers,
} from "../../questionAttachments";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
} from "../../lib/attachmentUploadQueue";
import { useEnvironment } from "../../state/environments";
import { composerDraftContentChanged } from "./composerSend.logic";
import { answerContextRecords, projectPendingUserInputAnswer } from "../../pendingUserInput";

function forkAnswerDraftId(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  questionId: string,
) {
  // Runtime request reconciliation prunes question drafts. Reported items resolve separately.
  return requestId.startsWith("bot-item:") || requestId.startsWith("bot-draft:")
    ? DraftId.make(
        environmentId + ":fork-inbox:" + JSON.stringify([threadId, requestId, questionId]),
      )
    : questionAttachmentDraftId(environmentId, threadId, requestId, questionId);
}

export function useForkAnswerFiles(
  ref: ScopedThreadRef,
  requestId: RuntimeRequestId | undefined,
  questionIds: readonly string[],
) {
  const { environmentId, threadId } = ref;
  const keys = requestId
    ? questionIds.map((id) => forkAnswerDraftId(environmentId, threadId, requestId, id))
    : [];
  const drafts = useComposerDraftStore(
    useShallow((state) => keys.map((key) => state.draftsByThreadKey[key] ?? null)),
  );
  const preparing = useQuestionAttachmentPreparation((state) =>
    keys.some((key) => (state.counts[key] ?? 0) > 0),
  );
  const entries = keys.map((key, index) => {
    const draft = drafts[index] ?? null;
    return {
      key,
      id: questionIds[index]!,
      draft,
      files: draft ? [...draft.images, ...draft.files] : [],
    };
  });
  const hasFiles = entries.some(({ files }) => files.length > 0);
  const environment = useEnvironment(hasFiles ? environmentId : null);
  const counts = Object.fromEntries(entries.map(({ id, files }) => [id, files.length]));
  return {
    keys,
    blocked: preparing || (hasFiles && !environment?.serverConfig),
    counts,
    clear() {
      for (const { key, draft } of entries) {
        if (
          !composerDraftContentChanged(
            draft,
            useComposerDraftStore.getState().getComposerDraft(key),
          )
        ) {
          clearQuestionAttachmentDraft(key);
        }
      }
    },
    async prepare(
      draftKey: string,
      stored: Record<string, PendingUserInputDraftAnswer>,
      answers: Record<string, unknown>,
    ) {
      const m = await getMessages();
      const changed = () => {
        const latest = usePendingUserInputAnswers.getState()[draftKey];
        return (
          (latest !== stored && (latest !== undefined || Object.keys(stored).length > 0)) ||
          entries.some(
            ({ key, draft }) =>
              (useQuestionAttachmentPreparation.getState().counts[key] ?? 0) > 0 ||
              composerDraftContentChanged(
                draft,
                useComposerDraftStore.getState().getComposerDraft(key),
              ),
          )
        );
      };
      const review = () => ({
        error: m(msg("Answer changed while preparing attachments. Review it and send again.")),
      });
      if (changed()) return review();
      if (
        entries.reduce((sum, { files }) => sum + files.length, 0) >
        PROVIDER_SEND_TURN_MAX_ATTACHMENTS
      )
        return {
          error: m(
            msg`A message can have at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments.`,
          ),
        };
      const providerAnswers = { ...answers };
      const thread = useComposerDraftStore.getState().getComposerDraft(ref);
      const attachments = new Map<string, UserInputAttachments[string]>();
      for (const { id, key, draft, files } of entries) {
        if (Object.hasOwn(answers, id)) {
          providerAnswers[id] = projectPendingUserInputAnswer(
            answers[id],
            answerContextRecords(draft, thread),
          );
        }
        if (!files.length) continue;
        await refreshExpiredAttachmentUploads({ environmentId, images: files, draftTarget: key });
        if (changed()) return review();
        const uploaded = getUploadedAttachments({ environmentId, images: files });
        if (!uploaded)
          return {
            error: m(msg("Wait for attachments to finish uploading, or remove failed uploads.")),
          };
        attachments.set(id, uploaded as UserInputAttachments[string]);
      }
      return {
        answers: providerAnswers,
        ...(attachments.size ? { attachmentsByQuestionId: Object.fromEntries(attachments) } : {}),
      };
    },
  };
}
