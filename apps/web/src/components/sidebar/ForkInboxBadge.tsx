import type { BotInboxCount } from "@t3tools/client-runtime/state/fork-bots-section";
import { useGT } from "gt-react";
import { CircleAlertIcon, InboxIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function BotInboxBadge({ count, overdue }: BotInboxCount) {
  const gt = useGT();
  if (!count) return null;
  const label = overdue ? gt`Inbox · ${{ count }} · Overdue` : gt`Inbox · ${{ count }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            className={cn(
              "inline-flex h-4 min-w-4 shrink-0 items-center justify-center gap-0.5 rounded-full px-1.5 text-2xs font-semibold tabular-nums",
              overdue
                ? "bg-warning/20 text-warning-foreground"
                : "bg-secondary text-secondary-label",
            )}
          />
        }
      >
        {overdue ? (
          <CircleAlertIcon aria-hidden className="size-2.5" />
        ) : (
          <InboxIcon aria-hidden className="size-2.5" />
        )}
        {count}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
