import type {
  ThreadPendingUserInput,
  ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { View } from "react-native";

import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ForkInboxSignIn } from "./ForkInboxSignIn";
import { ForkPreparedAction } from "./ForkPreparedAction";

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
    ...(question.forkContext
      ? { header: "", question: `${question.question}\n\n${question.forkContext}` }
      : {}),
    ...(signIn ? { options: [], allowCustomAnswer: false } : {}),
  }));
}

export const forkSignsIn = (request: ThreadPendingUserInput) =>
  request.questions[0]?.forkSignInInstanceId !== undefined;

/** What a question adds under its text: a prepared action or a sign-in. */
export function ForkFormExtras(props: {
  readonly thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
  readonly request: ThreadPendingUserInput;
  readonly question: ThreadUserInputQuestion;
}) {
  const { question } = props;
  const { environmentId, threadId } = props.thread;
  const threadRef = { environmentId, threadId };
  const { requestId } = props.request;
  return (
    <>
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

/** The card's options without a box or lines around them, in rows of this size. */
export const ForkPlainSection = (props: {
  readonly children: ReadonlyArray<ReactElement<{ readonly className?: string | undefined }>>;
}) => <View>{props.children.map((row) => cloneElement(row, { className: undefined }))}</View>;
export const FORK_OPTION_ROW =
  "min-h-[44px] flex-row items-center gap-2 px-1 py-1 active:opacity-60";

/** Where the card's Submit goes. It stays empty for a sign-in. */
export const ForkFormAction = (props: {
  readonly hidden: boolean;
  readonly children: ReactNode;
}) => <View className="min-w-0 flex-1">{props.hidden ? null : props.children}</View>;

/** An answer's rows, with the attach button beside the field and not above the files. */
export function ForkAnswerLayout(props: {
  readonly className: string;
  readonly children: ReactNode;
}) {
  const rows = Children.toArray(props.children);
  const isButton = (row: ReactNode) => isValidElement(row) && row.type === ComposerAttachmentButton;
  const rest = rows.filter((row) => !isButton(row));
  return (
    <View className={props.className}>
      {rest.slice(0, -1)}
      {rows.filter(isButton)}
      {rest.slice(-1)}
    </View>
  );
}
