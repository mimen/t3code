import { msg } from "gt-i18n";
import { useMemo } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { questionReplies } from "../../state/forkQuestionReplies.ts";
import { type ForkComposerReply, ForkReplyBar } from "./ForkReplyBar.tsx";
import { type ForkQuestions, sendQuestionAnswer } from "./useForkQuestions.tsx";

/** What the composer edits while a question is attached, or null for the thread's own message. */
export function useForkComposerReply(questions: ForkQuestions): ForkComposerReply | null {
  const m = useMessages();
  return useMemo(() => {
    const { attached, draftKey, ref } = questions;
    if (!attached || draftKey === null) return null;
    return {
      draftKey,
      threadRef: ref,
      request: attached,
      held: questions.conflict !== null || questions.sending.has(attached.requestId),
      bar: <ForkReplyBar questions={questions} attached={attached} />,
      send: async () => {
        // Read now: the question can change on the server between the tap and the last render.
        if (questions.conflict !== null || questionReplies.read(ref).attached !== attached)
          return m(msg("This question changed or closed"));
        return sendQuestionAnswer(ref, attached, "reply");
      },
      onChange: () => {
        // Emptying a reply that can no longer be sent lets go of it.
        if (questions.conflict !== null) questions.sync();
      },
    };
  }, [m, questions]);
}
