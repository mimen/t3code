import type { userInputRequestQuestions } from "@t3tools/client-runtime/work-log/user-input";
import type { UserInputAttachmentAnswerPayload } from "@t3tools/contracts";
import type { ComponentType } from "react";

import type { WorkLogEntry } from "../../session-logic";
import { ForkInboxJump } from "./ForkInboxJump";
import { ForkQuestionRow } from "./ForkQuestionCard";
import { answerFilesOnly, isForkQuestionEntry } from "./forkQuestionRows";
import { findRevealRef } from "./markdownFindContext";

/** The row of a question, or of the link its answer leaves. Null for any other work. */
export function forkWorkRow(
  entry: WorkLogEntry,
  AnswerHistory: ComponentType<{
    answer: UserInputAttachmentAnswerPayload;
    questions: ReturnType<typeof userInputRequestQuestions>;
    hidden: boolean;
    revealRef: ReturnType<typeof findRevealRef>;
  }>,
) {
  if (entry.id.startsWith("item:fork:inbox:") && entry.id.endsWith(":delivery"))
    return <ForkInboxJump id={entry.id} topic={entry.label} />;
  const item = entry.projectedItem?.item;
  if (item?.type !== "user_input_request" || !isForkQuestionEntry(entry)) return null;
  return (
    <ForkQuestionRow item={item}>
      {item.questionAnswer && (
        <AnswerHistory
          answer={answerFilesOnly(item.questionAnswer)}
          questions={item.questions}
          hidden={false}
          revealRef={findRevealRef(() => {})}
        />
      )}
    </ForkQuestionRow>
  );
}
