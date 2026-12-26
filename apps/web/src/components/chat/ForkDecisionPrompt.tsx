import { recommendedOption } from "@t3tools/client-runtime/work-log/thread-feed";
import { ForkPreparedAction } from "./ForkPreparedAction";
import { forkInboxKind } from "@t3tools/client-runtime/state/thread-requests";
import { forkInboxTone } from "@t3tools/client-runtime/state/fork-inbox-list";
import { useNowMinute } from "../../hooks/useNowMinute";
import { ForkRequestIcon, ForkRequestId } from "./ForkRequestIdentity";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { MenuItem } from "../ui/menu";
import { cn } from "../../lib/utils";
import { forkBotItemDueMs } from "@t3tools/contracts/forkBots";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
} from "../ui/dialog";
import { ForkQuestionSnooze } from "./ForkInboxSnooze";
import type { PendingUserInput } from "../../session-logic";
import type { RuntimeRequestId } from "@t3tools/contracts";
import { StarIcon, BanIcon, ExpandIcon } from "lucide-react";
import { useGT } from "gt-react";
import { createContext, use } from "react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import ChatMarkdown from "../ChatMarkdown";

/** False where the page around a card already shows its date, snooze and dismiss. */
export const ForkCardChromeContext = createContext(true);

export function ForkDecisionOption({
  option,
  dense = false,
}: {
  dense?: boolean;
  option: { label: string; description?: string | undefined };
}) {
  const gt = useGT();
  const { label, recommended, description: detail } = recommendedOption(option);
  return (
    <span className={cn("flex min-w-0 flex-1 flex-col", !dense && "gap-0.5")}>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={cn(
            "font-medium text-foreground wrap-anywhere",
            dense ? "text-xs leading-5" : "text-sm",
          )}
        >
          {label}
        </span>
        {recommended && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
            <StarIcon aria-hidden className="size-3 fill-current" />
            {gt`Recommended`}
          </span>
        )}
      </span>
      {detail && (
        <span
          className={cn(
            "text-muted-foreground wrap-anywhere",
            dense ? "text-2xs" : "text-sm leading-5 sm:text-xs sm:leading-5",
          )}
        >
          {detail}
        </span>
      )}
    </span>
  );
}

function ForkDueBadge({ due, short }: { due: string; short: boolean }) {
  const gt = useGT();
  const date = new Date(forkBotItemDueMs(due)).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  const urgent = forkInboxTone(due, Date.parse(useNowMinute() + "Z")) === "late";
  const label = gt`Due ${{ date }}`;
  return (
    <Badge variant={urgent ? "error" : "warning"} size="sm">
      {urgent && <span>{gt`Urgent`}</span>}
      {short || urgent ? <span aria-label={label}>{date}</span> : label}
    </Badge>
  );
}

export function ForkRequestHeader({
  question,
  due,
  prompt,
  inline = false,
  threadRef,
  disabled,
  onDismiss,
}: {
  question: string;
  due?: React.ReactNode;
  prompt: PendingUserInput;
  inline?: boolean;
  threadRef: ScopedThreadRef;
  disabled: boolean;
  onDismiss: (id: RuntimeRequestId) => void;
}) {
  const gt = useGT();
  const phone = useMediaQuery("(max-width: 767px)");
  const chrome = use(ForkCardChromeContext);
  const loggedTask = prompt.requestId.startsWith("bot-task:");
  const reportDue = prompt.questions[0]?.forkReportDue;
  const badge = due ?? (reportDue ? <ForkDueBadge due={reportDue} short={phone} /> : null);
  const logged = loggedTask || prompt.requestId.startsWith("bot-item:");
  const header = (
    <div className="flex items-start gap-1 ps-3 pe-1 pt-1.5 pb-1">
      <span className="pt-1.5 pe-1">
        <ForkRequestIcon kind={forkInboxKind(prompt)} />
      </span>
      <div
        className={cn(
          "flex-1 min-w-0 pt-1 text-sm font-semibold leading-snug wrap-anywhere",
          !inline && "max-h-[18dvh] overflow-y-auto",
        )}
        dir="auto"
      >
        {question}
        {chrome && badge && <span className="ms-2 inline-block align-middle">{badge}</span>}
      </div>
      <div className={cn("flex shrink-0 text-muted-foreground", !chrome && "hidden")}>
        {chrome && !logged && (
          <ForkQuestionSnooze
            compact
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            request={prompt}
          />
        )}
        <ForkRequestId compact id={logged ? prompt.questions[0]!.id : prompt.requestId}>
          {prompt.dismissible && (
            <MenuItem disabled={disabled} onClick={() => onDismiss(prompt.requestId)}>
              <BanIcon />
              {gt`Dismiss`}
            </MenuItem>
          )}
        </ForkRequestId>
        {!phone && prompt.dismissible && (
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={disabled}
            aria-label={gt`Dismiss question without answering`}
            title={gt`Dismiss question without answering`}
            onClick={() => onDismiss(prompt.requestId)}
          >
            <BanIcon />
          </Button>
        )}
      </div>
    </div>
  );
  return (
    <>
      {header}
      {prompt.questions[0]?.forkPreparedAction && (
        <ForkPreparedAction
          threadRef={threadRef}
          requestId={prompt.requestId}
          question={prompt.questions[0]}
          disabled={disabled}
        />
      )}
    </>
  );
}

export function ForkRequestContext({
  text,
  question,
  expandable,
  ...props
}: {
  text: string;
  question: string;
  expandable: boolean;
  className: string;
  threadRef: ScopedThreadRef;
  cwd: string | undefined;
}) {
  const gt = useGT();
  const long =
    expandable && (text.length > 280 || text.split("\n").length > 6 || /!\[|^```/m.test(text));
  if (!long) return <ChatMarkdown {...props} text={text} lineBreaks />;
  const intro = text.split(/\n\s*\n/)[0]?.trim();
  return (
    <>
      {intro && intro.length <= 240 && !/!\[|^```|^\|/m.test(intro) && (
        <ChatMarkdown {...props} text={intro} lineBreaks />
      )}
      <Dialog>
        <DialogTrigger render={<Button size="xs" variant="ghost" />}>
          <ExpandIcon />
          {gt`Read more`}
        </DialogTrigger>
        <DialogPopup className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{question}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <ChatMarkdown {...props} text={text} lineBreaks />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
