import type {
  ThreadPendingUserInput,
  ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { View } from "nitro-ui-renderer";
import type { ReactNode } from "react";

import { ForkInboxSignIn } from "./ForkInboxSignIn.tsx";
import { ForkPreparedAction } from "./ForkPreparedAction.tsx";
import { MessageMarkdown } from "./MessageMarkdown.tsx";

/**
 * fork: inbox. A form's questions as its card draws them. Context takes the header's place, and a
 * sign-in is done with its own button, so it has no answers.
 */
export function forkFormQuestions(
  questions: ReadonlyArray<ThreadUserInputQuestion>,
): ReadonlyArray<ThreadUserInputQuestion> {
  const signIn = questions[0]?.forkSignInInstanceId !== undefined;
  return questions.map((question) => ({
    ...question,
    ...(question.forkContext ? { header: "" } : {}),
    ...(signIn ? { multiSelect: false, options: [], allowCustomAnswer: false } : {}),
  }));
}

export const forkSignsIn = (request: ThreadPendingUserInput) =>
  request.questions[0]?.forkSignInInstanceId !== undefined;

/** What a question adds under its text: its context, a prepared action, a sign-in. */
export function ForkFormExtras(props: {
  readonly threadRef: ScopedThreadRef;
  readonly request: ThreadPendingUserInput;
  readonly question: ThreadUserInputQuestion;
}) {
  const { threadRef, question } = props;
  const { requestId } = props.request;
  return (
    <>
      {question.forkContext && (
        <MessageMarkdown threadRef={threadRef} text={question.forkContext} />
      )}
      <ForkPreparedAction threadRef={threadRef} requestId={requestId} question={question} />
      {question.forkSignInInstanceId && (
        <ForkInboxSignIn
          threadRef={threadRef}
          requestId={requestId}
          questionId={question.id}
          instanceId={question.forkSignInInstanceId}
        />
      )}
    </>
  );
}

/** The card's options without a box around them, in rows of this size. */
export const ForkPlainSection = (props: { readonly children: ReactNode }) => props.children;
export const FORK_OPTION_ROW: Partial<
  Record<`padding${"Left" | "Right" | "Top" | "Bottom"}` | "minHeight", number>
> = {
  minHeight: 44,
  paddingLeft: 4,
  paddingRight: 4,
  paddingTop: 5,
  paddingBottom: 5,
};

/** Where the card's Submit goes. It stays empty for a sign-in. */
export const ForkFormAction = (props: {
  readonly hidden: boolean;
  readonly children: ReactNode;
}) => <View layout={{ flex: 1 }}>{props.hidden ? null : props.children}</View>;
