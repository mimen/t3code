import { useAtomValue } from "@effect/atom-react";
import { forkTaskAnswer } from "@t3tools/client-runtime/state/fork-bots";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
  setPendingUserInputCustomAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { appAtomRegistry } from "./atom-registry";

/** One request's answers by question. */
export type ForkDrafts = Record<string, PendingUserInputDraftAnswer>;
const NO_DRAFTS: Readonly<Record<string, ForkDrafts>> = {};

/**
 * Upstream's drafts by request. They live here, not in use-selected-thread-requests.ts, because the
 * reply box writes them too and that file imports the reply box.
 */
export const userInputDraftsByRequestKeyAtom = Atom.make<Record<string, ForkDrafts>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:user-input-drafts"),
);

/** Writes start from the suggested answer the user was looking at. */
export function setUserInputDraftCustomAnswer(
  requestKey: string,
  question: ThreadUserInputQuestion,
  customAnswer: string,
): void {
  appAtomRegistry.update(userInputDraftsByRequestKeyAtom, (all) => {
    const seeded = seedUserInputDraftAnswers([question], all[requestKey] ?? {})[question.id];
    const answer = setPendingUserInputCustomAnswer(question, seeded, customAnswer);
    return { ...all, [requestKey]: { ...all[requestKey], [question.id]: answer } };
  });
}

/** One request's edits by its key, so a keystroke in another question does not redraw this one. */
export function useRequestDrafts(
  thread: { readonly environmentId: EnvironmentId; readonly id: ThreadId } | null,
  request: ThreadPendingUserInput | undefined,
) {
  const key =
    request && thread
      ? userInputDraftKey(thread.environmentId, thread.id, request.requestId)
      : null;
  const drafts = useAtomValue(userInputDraftsByRequestKeyAtom, (all) =>
    key === null ? undefined : all[key],
  );
  return useMemo(() => (key && drafts ? { [key]: drafts } : NO_DRAFTS), [key, drafts]);
}

/** What a send answers: the drafts, or for a task its outcome in the words already typed. */
export function answersFor(
  selection: {
    readonly active: readonly ThreadPendingUserInput[];
    readonly canSubmit: () => boolean;
  },
  drafts: ForkDrafts,
  done: boolean | undefined,
) {
  const request = selection.active[0];
  if (!request || !selection.canSubmit()) return null;
  const task = request.questions[0];
  if (done === undefined || !task?.forkTask || request.questions.length !== 1)
    return buildPendingUserInputAnswers(request.questions, drafts);
  const customAnswer = forkTaskAnswer(drafts[task.id]?.customAnswer ?? "", done);
  return buildPendingUserInputAnswers([task], {
    [task.id]: { ...drafts[task.id], customAnswer },
  });
}
