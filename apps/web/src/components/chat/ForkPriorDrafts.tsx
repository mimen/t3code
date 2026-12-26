import { forkAttachmentQuestionId, forkPriorDrafts } from "@t3tools/client-runtime/state/fork-bots";
import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import type { PendingUserInputQuestion } from "@t3tools/client-runtime/state/pending-user-input";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { RuntimeRequestId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useShallow } from "zustand/react/shallow";
import { useComposerDraftStore } from "../../composerDraftStore";
import {
  countQuestionAttachments,
  moveDraftAttachments,
  questionAttachmentDraftId,
  questionAttachmentDraftPrefix,
  usePendingUserInputAnswers,
} from "../../questionAttachments";
import { Button } from "../ui/button";
import { discardReply, restoreReplyText } from "./forkQuestionDrafts";

type Props = {
  threadRef: ScopedThreadRef;
  requestId: RuntimeRequestId;
  question: PendingUserInputQuestion & {
    forkRevision?: number | undefined;
    forkSignInInstanceId?: string | undefined;
  };
  inThread?: boolean;
};

export function ForkPriorDrafts(props: Props) {
  const { question } = props;
  if (!question.forkRevision || question.forkSignInInstanceId) return null;
  return <PriorDraftList {...props} />;
}

function PriorDraftList({ threadRef, requestId, question, inThread }: Props) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const stored = usePendingUserInputAnswers((state) => state[key]);
  const attachmentKey = (id: string) =>
    questionAttachmentDraftId(environmentId, threadId, requestId, id);
  const target = attachmentKey(question.id);
  const files = useComposerDraftStore(
    useShallow((state) => {
      const entries: Record<string, (typeof state.draftsByThreadKey)[string]> = {};
      for (const [id, draft] of Object.entries(state.draftsByThreadKey)) {
        if (!draft || (!draft.images.length && !draft.files.length)) continue;
        const qid = forkAttachmentQuestionId(id, attachmentKey);
        if (qid) entries[qid] = draft;
      }
      return entries;
    }),
  );

  const prior = forkPriorDrafts(question.forkRevision, stored ?? {}, Object.keys(files));
  const empty = (draft: typeof stored) =>
    !draft?.[question.id]?.customAnswer &&
    !draft?.[question.id]?.selectedOptionValues?.length &&
    !question.initialAnswer;
  const current = files[question.id];
  if (!prior.length && (inThread || !current)) return null;
  return (
    <div className="mt-3 flex flex-col gap-3">
      {!inThread && current && (
        <p className="text-sm wrap-anywhere">
          {[...current.images, ...current.files].map((file) => file.name).join(", ")}
        </p>
      )}
      {prior.map(({ questionId, revision, draft }) => {
        const source = attachmentKey(questionId);
        const text = draft.customAnswer;
        const sourceDraft = files[questionId];
        const attachments =
          sourceDraft && [...sourceDraft.images, ...sourceDraft.files].map((file) => file.name);
        const restore = () => {
          const latest = usePendingUserInputAnswers.getState()[key];
          if (empty(latest) && latest?.[questionId] === draft)
            restoreReplyText(threadRef, requestId, questionId, question);
        };
        return (
          <section key={questionId} className="flex flex-col gap-1.5 border-s-2 ps-3 text-sm">
            <div className="text-xs font-medium text-muted-foreground">
              {gt`Previous answer draft`} · v{revision}
            </div>
            {draft.selectedOptionValues?.length ? (
              <p>{draft.selectedOptionValues.join(", ")}</p>
            ) : null}
            {text?.trim() && <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>}
            {attachments && <p className="text-xs wrap-anywhere">{attachments.join(", ")}</p>}
            <div className="flex flex-wrap gap-2">
              {text?.trim() && empty(stored) && question.allowCustomAnswer !== false && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={restore}
                >{gt`Restore text`}</Button>
              )}
              {attachments && !files[question.id] && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (
                      useComposerDraftStore.getState().getComposerDraft(source) === sourceDraft &&
                      !countQuestionAttachments([target])
                    )
                      moveDraftAttachments(source, target);
                  }}
                >{gt`Restore attachments`}</Button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** A reply that was still unsent when its question closed somewhere else. */
export function ForkUnsentReply({
  threadRef,
  requestId,
  onMove,
}: {
  threadRef: ScopedThreadRef;
  requestId: RuntimeRequestId;
  onMove: (requestId: RuntimeRequestId) => void;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const text = usePendingUserInputAnswers((state) =>
    Object.values(state[userInputDraftKey(environmentId, threadId, requestId)] ?? {})
      .map((draft) => draft.customAnswer?.trim() ?? "")
      .filter(Boolean)
      .join("\n\n"),
  );
  const prefix =
    questionAttachmentDraftPrefix(environmentId, threadId) +
    encodeURIComponent(JSON.stringify([requestId]).slice(0, -1) + ",");
  const files = useComposerDraftStore((state) =>
    Object.entries(state.draftsByThreadKey)
      .flatMap(([key, draft]) =>
        draft && key.startsWith(prefix) ? [...draft.images, ...draft.files] : [],
      )
      .map((file) => file.name)
      .join(", "),
  );
  if (!text && !files) return null;
  return (
    <section className="my-1.5 flex flex-col gap-1.5 border-s-2 ps-3 text-sm">
      <div className="text-xs font-medium text-muted-foreground">{gt`Your reply was not sent`}</div>
      {text && <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>}
      {files && <p className="text-xs wrap-anywhere">{files}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="xs" variant="outline" onClick={() => onMove(requestId)}>
          {gt`Move to message`}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={() => discardReply(threadRef, requestId)}
        >
          {gt`Discard`}
        </Button>
      </div>
    </section>
  );
}
