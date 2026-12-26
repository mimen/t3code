import { useAtomValue } from "@effect/atom-react";
import { forkTaskAnswer } from "@t3tools/client-runtime/state/fork-bots";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "./atom-registry";

export const userInputDraftsByRequestKeyAtom = Atom.make<
  Record<string, Record<string, PendingUserInputDraftAnswer>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:user-input-drafts"));

// Writes start from the suggested answer the user was looking at.
export function seededDraft(
  drafts: Record<string, PendingUserInputDraftAnswer> | undefined,
  question: ThreadUserInputQuestion,
): PendingUserInputDraftAnswer | undefined {
  return seedUserInputDraftAnswers([question], drafts ?? {})[question.id];
}

export function setUserInputDraftCustomAnswer(
  requestKey: string,
  question: ThreadUserInputQuestion,
  customAnswer: string,
): void {
  const current = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {
    ...current,
    [requestKey]: {
      ...current[requestKey],
      [question.id]: setPendingUserInputCustomAnswer(
        question,
        seededDraft(current[requestKey], question),
        customAnswer,
      ),
    },
  });
}

/** One request's edits, so a keystroke in another question does not redraw this one. */
export function useRequestDrafts(
  thread: { readonly environmentId: EnvironmentId; readonly id: ThreadId } | null,
  request: ThreadPendingUserInput | null,
) {
  const key =
    request && thread
      ? userInputDraftKey(thread.environmentId, thread.id, request.requestId)
      : null;
  return useAtomValue(userInputDraftsByRequestKeyAtom, (drafts) =>
    key === null ? undefined : drafts[key],
  );
}

/** What a send answers: `shown`, or for a task its outcome in the words already typed. */
export function answersFor(
  {
    request,
    drafts,
  }: {
    readonly request: ThreadPendingUserInput | null;
    readonly drafts: Readonly<Record<string, PendingUserInputDraftAnswer>>;
  },
  done: boolean | undefined,
  shown: ReturnType<typeof buildPendingUserInputAnswers>,
) {
  const task = request?.questions[0];
  if (done === undefined || !task?.forkTask || request?.questions.length !== 1) return shown;
  const customAnswer = forkTaskAnswer(drafts[task.id]?.customAnswer ?? "", done);
  return buildPendingUserInputAnswers([task], {
    [task.id]: { ...drafts[task.id], customAnswer },
  });
}
