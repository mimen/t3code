import { forkInboxLabel } from "@t3tools/client-runtime/state/thread-requests";
import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, CornerDownRightIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { useForkInputColor } from "./forkInputColor";
import type { useForkQuestions } from "./useForkQuestions";

/** The question a reply goes to, and the way out of replying to it. */
export function ForkReplyTarget(props: {
  topic: string;
  onShow: () => void;
  onClear: () => void;
  children?: ReactNode;
}) {
  const gt = useGT();
  const color = useForkInputColor();
  return (
    <div className="flex min-w-0 items-center gap-1 ps-4 pe-2 text-sm">
      <button
        type="button"
        className={cn(
          "flex min-w-0 items-center gap-1.5 rounded py-1 font-medium focus-visible:outline-2 focus-visible:outline-ring",
          color,
        )}
        onClick={props.onShow}
      >
        <CornerDownRightIcon aria-hidden className="size-4 shrink-0" />
        <span className="truncate">{gt`Reply to ${{ topic: props.topic }}`}</span>
      </button>
      <div className="min-w-0 flex-1" />
      {props.children}
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Stop replying to this question`}
        title={gt`Stop replying to this question`}
        onClick={props.onClear}
      >
        <XIcon />
      </Button>
    </div>
  );
}

/** Names the question the composer is answering. Without it, the composer sends to the thread. */
export function ForkReplyBar({ questions }: { questions: ReturnType<typeof useForkQuestions> }) {
  const gt = useGT();
  const { attached, conflict, position } = questions;
  if (!attached) return null;
  const topic = forkInboxLabel(attached) ?? "";
  const notice =
    conflict &&
    {
      revised: gt`This question changed while you were writing`,
      answered: gt`Already answered somewhere else. Your reply was not sent`,
      closed: gt`This question was closed. Your reply was not sent`,
    }[conflict.kind];
  return (
    <div data-fork-reply-bar={conflict?.kind ?? "open"} className="flex flex-col pt-1.5">
      <ForkReplyTarget
        topic={topic}
        onShow={() => questions.show(attached.requestId)}
        onClear={questions.onClear}
      >
        {position.total > 1 && (!conflict || conflict.kind === "revised") && (
          <div className="flex shrink-0 items-center text-xs text-muted-foreground">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Previous question`}
              onClick={() => questions.onStep(-1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span aria-live="polite" className="px-1 tabular-nums">
              {gt`${{ index: position.index + 1 }} of ${{ total: position.total }}`}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Next question`}
              onClick={() => questions.onStep(1)}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        )}
      </ForkReplyTarget>
      {notice && (
        <div
          role="status"
          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 ps-4 pe-3 text-xs text-warning-foreground"
        >
          <span className="min-w-0">{notice}</span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              conflict?.kind === "revised"
                ? questions.onUseNewVersion()
                : questions.onMoveToMessage(attached.requestId)
            }
          >
            {conflict?.kind === "revised" ? gt`Reply to the new version` : gt`Move to message`}
          </Button>
        </div>
      )}
    </div>
  );
}
