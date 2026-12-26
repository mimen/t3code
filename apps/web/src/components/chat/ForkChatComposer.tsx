import type { ComponentProps } from "react";

import { ChatComposer } from "./ChatComposer";
import { ForkInboxMenu } from "./ForkInboxMenu";
import { ForkReplyBar } from "./ForkReplyBar";
import type { useForkQuestions } from "./useForkQuestions";

/** The composer, naming the question it answers and what else waits on the thread. */
export function ForkChatComposer({
  forkQuestions,
  isServerThread,
  ...props
}: Omit<ComponentProps<typeof ChatComposer>, "forkReply" | "forkReplyBar" | "forkInboxMenu"> & {
  readonly forkQuestions: ReturnType<typeof useForkQuestions>;
  readonly isServerThread: boolean;
}) {
  const { attached, conflict } = forkQuestions;
  return (
    <ChatComposer
      {...props}
      forkReply={attached ? (conflict ? "held" : "open") : null}
      forkReplyBar={<ForkReplyBar questions={forkQuestions} />}
      forkInboxMenu={isServerThread && <ForkInboxMenu questions={forkQuestions} />}
    />
  );
}
