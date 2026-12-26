import { useAtomValue } from "@effect/atom-react";
import { forkAttachmentQuestionId, forkPriorDrafts } from "@t3tools/client-runtime/state/fork-bots";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { currentInput } from "../../state/forkCurrentInput.ts";
import {
  respondingRequestsAtom,
  setUserInputCustomAnswer,
  userInputDrafts,
  userInputDraftsAtom,
} from "../../state/threadRequests.ts";
import { answerFiles } from "../../state/forkAnswerFiles.ts";
import {
  forkAttachmentDraftsAtom,
  readDraftAttachments,
  restoreDraftAttachments,
  takeDraftAttachments,
} from "../../state/composerAttachments.ts";
import { Button } from "../../ui/Button.tsx";
import { useTheme } from "../../ui/theme.ts";

function empty(draft: PendingUserInputDraftAnswer | undefined) {
  return !draft?.customAnswer && !draft?.selectedOptionValues?.length && !draft?.attachmentCount;
}

export function ForkPriorDrafts({
  threadRef,
  request,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly request: ThreadPendingUserInput;
}) {
  const m = useMessages();
  const theme = useTheme();
  const drafts = userInputDrafts(useAtomValue(userInputDraftsAtom), threadRef, request);
  const responding = useAtomValue(respondingRequestsAtom)[request.requestId];
  const attachments = useAtomValue(forkAttachmentDraftsAtom);
  const question = request.questions[0];
  if (!question || question.forkSignInInstanceId) return null;
  const { key, keyFor } = answerFiles(threadRef, request);
  const ids = Object.keys(attachments).flatMap(
    (source) => forkAttachmentQuestionId(source, keyFor) ?? [],
  );
  const revisions = forkPriorDrafts(question.forkRevision, drafts, ids);
  const canRestore =
    !responding &&
    request.responseCapability !== "not_resumable" &&
    question.allowCustomAnswer !== false;
  const canRestoreText = canRestore && empty(drafts[question.id]);
  return (
    <>
      {revisions.map(({ questionId, revision, draft }) => {
        const source = keyFor(questionId);
        const prior = attachments[source]?.attachments;
        const restoreFiles = () => {
          if (
            !prior ||
            !canRestore ||
            !currentInput(threadRef, request) ||
            appAtomRegistry.get(respondingRequestsAtom)[request.requestId] ||
            readDraftAttachments(source) !== prior ||
            readDraftAttachments(key).length
          )
            return;
          const release = takeDraftAttachments(source, threadRef.environmentId, prior);
          try {
            restoreDraftAttachments(key, threadRef.environmentId, prior);
          } finally {
            release();
          }
        };
        const text = draft.customAnswer;
        const restore = () => {
          if (
            !text?.trim() ||
            !canRestoreText ||
            !currentInput(threadRef, request) ||
            appAtomRegistry.get(respondingRequestsAtom)[request.requestId]
          )
            return;
          const latest = userInputDrafts(
            appAtomRegistry.get(userInputDraftsAtom),
            threadRef,
            request,
          );
          if (latest[questionId]?.customAnswer !== text || !empty(latest[question.id])) return;
          setUserInputCustomAnswer(threadRef, request, question, text);
        };
        return (
          <View key={questionId} layout={{ gap: 6 }}>
            <Text fontSize={14} fontWeight="medium" color={theme.secondary}>
              {m(msg("Previous answer draft")) + " · v" + revision}
            </Text>
            {draft.selectedOptionValues?.map((option) => (
              <Text key={option} fontSize={15} color={theme.foreground}>
                {option}
              </Text>
            ))}
            {text?.trim() ? (
              <Text fontSize={15} lineHeight={21} color={theme.foreground}>
                {text}
              </Text>
            ) : null}
            {prior?.map((file) => (
              <Text key={file.id} fontSize={14} color={theme.secondary}>
                {file.name}
              </Text>
            ))}
            {prior && canRestore && !attachments[key] ? (
              <Button
                tone="text"
                compact
                label={m(msg("Restore attachments"))}
                onPress={restoreFiles}
              />
            ) : null}
            {canRestoreText && text?.trim() ? (
              <Button tone="text" compact label={m(msg("Restore text"))} onPress={restore} />
            ) : null}
          </View>
        );
      })}
    </>
  );
}
