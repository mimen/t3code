import { forkTaskAnswer } from "@t3tools/client-runtime/state/fork-bots";
import type { PendingUserInputProgress } from "../../pendingUserInput";
import type { PendingUserInput } from "../../session-logic";

export interface ForkTaskClick {
  requestId: string;
  questionId: string;
  done: boolean;
}

type Progress = PendingUserInputProgress<PendingUserInput["questions"][number]>;

function forkThreadTask(
  request: PendingUserInput | null,
  progress: Progress,
  voiceBusy: boolean,
  advance: (click: ForkTaskClick) => void,
) {
  const question = progress.activeQuestion;
  if (!request || !question?.forkTask) return null;
  return {
    reply: !!progress.customAnswer.trim() || !!progress.activeDraft?.attachmentCount,
    blocked: voiceBusy || !!progress.activeDraft?.attachmentsBlocked,
    onSubmit: (done: boolean) =>
      advance({ requestId: request.requestId, questionId: question.id, done }),
  };
}

export type ForkTask = ReturnType<typeof forkThreadTask>;

// A keyboard submission has no click. Only the button for this revision can mark a task done.
export function forkThreadTaskAnswers(
  request: PendingUserInput,
  progress: Progress,
  click?: ForkTaskClick,
) {
  const question = progress.activeQuestion;
  if (!question?.forkTask || progress.activeDraft?.attachmentsBlocked) return null;
  if (click && (click.requestId !== request.requestId || click.questionId !== question.id))
    return null;
  const reply = progress.customAnswer.trim();
  if (!reply && !progress.activeDraft?.attachmentCount && !click?.done) return null;
  return { [question.id]: forkTaskAnswer(reply, click?.done === true) };
}

/** The draft to send for a request. For a task, its answers say whether the user marked it done. */
export function withForkTaskAnswers<
  Draft extends {
    readonly activePendingProgress: Progress | null;
    readonly activePendingResolvedAnswers: unknown;
  },
>(draft: Draft, request: PendingUserInput, click?: ForkTaskClick) {
  const progress = draft.activePendingProgress;
  return progress && (click || progress.activeQuestion?.forkTask)
    ? { ...draft, activePendingResolvedAnswers: forkThreadTaskAnswers(request, progress, click) }
    : draft;
}

/** The send button's state, with what a task needs beside it: its two buttons say whether it is done. */
export function withForkTask<Action extends object>(
  action: Action | null,
  request: PendingUserInput | null,
  progress: Progress | null,
  voiceBusy: boolean,
  advance: ((click: ForkTaskClick) => void) | undefined,
) {
  if (!action) return null;
  const forkTask =
    progress && advance ? forkThreadTask(request, progress, voiceBusy, advance) : null;
  return { ...action, forkTask };
}
