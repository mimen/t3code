import type { ComponentProps } from "react";

import type { ThreadTimeline } from "./ThreadTimeline";
import { type ForkQuestions, ForkQuestionsContext, useReleasingReply } from "./useForkQuestions";

type TimelineProps = ComponentProps<typeof ThreadTimeline>;
type ReplyToResponse = NonNullable<TimelineProps["onReplyToResponse"]>;

const ignoreReply: ReplyToResponse = () => false;

/** The conversation with its question cards. `timeline` is upstream's, so its import stays as is. */
export function ForkThreadTimeline({
  timeline: Timeline,
  questions,
  cwd,
  supportsQuestionAttachments,
  onDismissQuestion,
  onReplyToResponse,
  ...props
}: TimelineProps & {
  readonly timeline: typeof ThreadTimeline;
  readonly questions: Omit<
    ForkQuestions,
    "cwd" | "canOperate" | "supportsAttachments" | "onDismiss"
  >;
  readonly cwd: string | undefined;
  readonly supportsQuestionAttachments: boolean;
  readonly onDismissQuestion: ForkQuestions["onDismiss"];
}) {
  const replyToResponse = useReleasingReply(questions, onReplyToResponse ?? ignoreReply);
  return (
    <ForkQuestionsContext
      value={{
        ...questions,
        cwd,
        canOperate: props.canOperateThread === true,
        supportsAttachments: supportsQuestionAttachments,
        onDismiss: onDismissQuestion,
      }}
    >
      <Timeline {...props} {...(onReplyToResponse ? { onReplyToResponse: replyToResponse } : {})} />
    </ForkQuestionsContext>
  );
}
