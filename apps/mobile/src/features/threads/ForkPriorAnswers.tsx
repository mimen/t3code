import { useAtomValue } from "@effect/atom-react";
import { forkAttachmentQuestionId, forkPriorDrafts } from "@t3tools/client-runtime/state/fork-bots";
import {
  userInputDraftKey,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import type { ComponentProps } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs } from "../../state/entities";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
  questionAttachmentPreparationAtom,
} from "../../state/question-attachments";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import {
  appendComposerDraftAttachments,
  clearComposerDraft,
  questionAttachmentDraftsAtom,
} from "../../state/use-composer-drafts";
import {
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "../../state/fork-answer-drafts";
import { QuestionAttachments } from "./QuestionAttachments";

// Native text inputs own their text. Remount only on explicit restoration, never while typing.
const restored = Atom.family((_key: string) => Atom.make(0));

export function ForkQuestionAttachments(props: ComponentProps<typeof QuestionAttachments>) {
  const key = questionAttachmentDraftKey(
    props.thread.environmentId,
    props.thread.id,
    props.requestId,
    props.question.id,
  );
  const version = useAtomValue(restored(key));
  return <QuestionAttachments key={version} {...props} />;
}

export function ForkPriorAnswers({
  environmentId,
  threadId,
  request,
  disabled,
}: {
  disabled: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  request: ThreadPendingUserInput;
}) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const configs = useServerConfigs();
  const { requestId } = request;
  const question = request.questions[0]!;
  const requestKey = userInputDraftKey(environmentId, threadId, requestId);
  const drafts = useAtomValue(userInputDraftsByRequestKeyAtom)[requestKey] ?? {};
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const files = questionAttachmentDraftsAtom(prefix);
  const attachments = useAtomValue(files);
  const preparing = useAtomValue(questionAttachmentPreparationAtom);
  const key = (id: string) => questionAttachmentDraftKey(environmentId, threadId, requestId, id);
  const target = key(question.id);
  const fileIds = Object.entries(attachments).flatMap(([source, draft]) => {
    if (!draft.attachments.length) return [];
    const id = forkAttachmentQuestionId(source, key);
    return id ? [id] : [];
  });
  const previous = forkPriorDrafts(question.forkRevision, drafts, fileIds);
  if (!previous.length) return null;
  const canRestore =
    !disabled &&
    canOperate &&
    request.responseCapability !== "not_resumable" &&
    question.allowCustomAnswer !== false &&
    !question.forkSignInInstanceId &&
    !drafts[question.id]?.selectedOptionValues?.length &&
    !preparing[target];
  const canType =
    !attachments[target]?.attachments.length &&
    !(drafts[question.id]?.customAnswer ?? question.initialAnswer);
  const canAttach = configs.has(environmentId) && !attachments[target]?.attachments.length;
  const current = () => {
    if (!canRestore || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return false;
    const live = appAtomRegistry
      .get(environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }))
      ?.userInputs.find((entry) => entry.requestId === requestId)?.questions[0];
    return (
      live?.id === question.id &&
      live.forkRevision === question.forkRevision &&
      live.forkSnoozedUntil === question.forkSnoozedUntil &&
      !appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKey]?.[question.id]
        ?.selectedOptionValues?.length &&
      !appAtomRegistry.get(questionAttachmentPreparationAtom)[target]
    );
  };
  return previous.map(({ questionId, revision, draft }) => {
    const source = key(questionId);
    const prior = attachments[source]?.attachments;
    const text = draft.customAnswer;
    return (
      <View key={questionId} className="gap-2 border-t border-border pt-3">
        <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
          {gt`Previous answer draft` + " · v" + revision}
        </AppText>
        {draft.selectedOptionValues?.map((value) => (
          <AppText key={value} selectable textRole="body">
            {value}
          </AppText>
        ))}
        {!!text && (
          <AppText selectable textRole="body">
            {text}
          </AppText>
        )}
        {prior?.map((file) => (
          <AppText key={file.id} textRole="footnote" selectable>
            {file.name}
          </AppText>
        ))}
        {canRestore && (
          <View className="flex-row flex-wrap gap-2">
            {!!text?.trim() && canType && (
              <Button
                size="compact"
                label={gt`Restore text`}
                onPress={() => {
                  const latest = appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKey];
                  if (
                    !current() ||
                    appAtomRegistry.get(files)[target]?.attachments.length ||
                    latest?.[questionId]?.customAnswer !== text ||
                    (latest[question.id]?.customAnswer ?? question.initialAnswer)
                  )
                    return;
                  setUserInputDraftCustomAnswer(requestKey, question, text);
                  appAtomRegistry.update(restored(target), (value) => value + 1);
                }}
              />
            )}
            {!!prior?.length &&
              canAttach &&
              !preparing[source] &&
              prior.every(
                (file) => !file.uploadEnvironmentId || file.uploadEnvironmentId === environmentId,
              ) && (
                <Button
                  size="compact"
                  label={gt`Restore attachments`}
                  onPress={() => {
                    const live = appAtomRegistry.get(files);
                    if (
                      !current() ||
                      appAtomRegistry.get(questionAttachmentPreparationAtom)[source] ||
                      live[source]?.attachments !== prior ||
                      live[target]?.attachments.length
                    )
                      return;
                    if (appendComposerDraftAttachments(target, prior, { allOrNothing: true }) === 0)
                      clearComposerDraft(source);
                  }}
                />
              )}
          </View>
        )}
      </View>
    );
  });
}
