import { forkTaskAnswer } from "@t3tools/client-runtime/state/fork-bots";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  onThreadRequestsResolved,
  questionAnswerModel,
  resolvedQuestionDraftKeys,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerConfig } from "@t3tools/contracts/server";
import { msg } from "gt-i18n";
import { m } from "../i18n/messages.ts";
import {
  clearDraftAttachments,
  forkAttachmentDraftsAtom,
  readDraftAttachments,
  uploadAttachmentsForSend,
} from "./composerAttachments.ts";
import { answerDraftKey, answerDraftPrefix } from "./forkAnswerKey.ts";
import { questionReplies } from "./forkQuestionReplies.ts";
import { appAtomRegistry } from "./registry.ts";
import { serverEnvironment } from "./server.ts";
import { currentInput } from "./forkCurrentInput.ts";
import { userInputDraftsAtom, whileResponding } from "./threadRequests.ts";
import {
  composerSettingsAtom,
  environmentThreadDetails,
  reconcileAnswerModel,
  threadEnvironment,
} from "./threads.ts";

export function supportsAnswerFiles(
  capabilities: ServerConfig["environment"]["capabilities"] | undefined,
  request: ThreadPendingUserInput,
) {
  return (
    !!capabilities?.attachmentUploads &&
    request.responseMode === "message" &&
    !!capabilities.questionAttachments
  );
}

onThreadRequestsResolved((event) => {
  for (const key of resolvedQuestionDraftKeys(
    Object.keys(appAtomRegistry.get(forkAttachmentDraftsAtom)),
    answerDraftPrefix(event),
    questionReplies.keepUnsent(event).pendingRequestIds,
  )) {
    clearDraftAttachments(key, event.environmentId);
  }
});

export function answerFiles(ref: ScopedThreadRef, request: ThreadPendingUserInput) {
  const { environmentId, threadId } = ref;
  const question = request.questions[0]!;
  const draftKey = answerDraftKey(ref, request);
  const keyFor = (questionId: string) =>
    answerDraftPrefix(ref) + encodeURIComponent(JSON.stringify([request.requestId, questionId]));
  const key = keyFor(question.id);
  const current = () =>
    currentInput(ref, request) &&
    appAtomRegistry
      .get(environmentThreadDetails.pendingRequestsAtom(ref))
      ?.userInputs.some(
        (row) =>
          row.requestId === request.requestId &&
          row.questions.length === 1 &&
          row.questions[0]?.id === question.id,
      );

  return {
    key,
    keyFor,
    pick: (run: () => Promise<void>) =>
      whileResponding(request.requestId, async () => {
        if (!current()) return;
        await run();
        // A picker can outlive a resolution on another device. Preserve earlier revisions.
        const pending = appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(ref));
        if (pending && !pending.userInputs.some((row) => row.requestId === request.requestId)) {
          clearDraftAttachments(key, environmentId);
        }
      }),
    send: (
      draft: PendingUserInputDraftAnswer | undefined,
      files: ReturnType<typeof readDraftAttachments>,
      action: "reply" | "done",
    ) =>
      whileResponding(request.requestId, async () => {
        const failure = m(msg("Could not send the answer"));
        const stored = appAtomRegistry.get(userInputDraftsAtom)[draftKey];
        const unchanged = () =>
          current() &&
          readDraftAttachments(key) === files &&
          appAtomRegistry.get(userInputDraftsAtom)[draftKey] === stored;
        if (!unchanged() || (stored?.[question.id] && stored[question.id] !== draft))
          return failure;
        const answers = inboxAnswers(question, draft, files.length, action === "done");
        if (!answers) return failure;
        const supported = () =>
          !files.length ||
          supportsAnswerFiles(
            appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment
              .capabilities,
            request,
          );
        if (!supported()) return m(msg("This server does not support file attachments."));
        const uploaded = await uploadAttachmentsForSend(environmentId, files);
        if (uploaded._tag === "Failed") return uploaded.message;
        if (!unchanged() || !supported() || uploaded.references.length !== files.length)
          return failure;
        const { references } = uploaded;
        const thread = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref));
        const selection = questionAnswerModel(
          request,
          thread?.projection.thread.modelSelection,
          appAtomRegistry.get(composerSettingsAtom(ref)).modelSelection,
        );
        const result = await runAtomCommand(appAtomRegistry, threadEnvironment.respondToUserInput, {
          environmentId,
          input: {
            threadId,
            requestId: request.requestId,
            answers,
            ...selection,
            ...(references.length
              ? { attachmentsByQuestionId: { [question.id]: references } }
              : {}),
          },
        });
        if (result._tag !== "Success") return failure;
        if (selection.modelSelection)
          reconcileAnswerModel(ref, selection.modelSelection, result.value.sequence);
        if (files.length && readDraftAttachments(key) === files)
          clearDraftAttachments(key, environmentId);
        return null;
      }),
  };
}

export function inboxAnswers(
  question: ThreadPendingUserInput["questions"][number],
  draft: PendingUserInputDraftAnswer | undefined,
  attachmentCount: number,
  done: boolean,
) {
  return buildPendingUserInputAnswers([question], {
    [question.id]: {
      ...draft,
      attachmentCount,
      ...(done ? { customAnswer: forkTaskAnswer(draft?.customAnswer ?? "", true) } : {}),
    },
  });
}
