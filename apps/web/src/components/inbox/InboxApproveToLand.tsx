import { forkInboxLandingControl } from "@t3tools/client-runtime/state/fork-inbox-pull-request";
import { CheckIcon } from "lucide-react";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useInlineActionConfirm } from "../pullRequest/useInlineActionConfirm";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** What Merge becomes where the bot lands the pull request: approving the version on screen. */
export function InboxApproveToLand(props: {
  shown: Parameters<typeof forkInboxLandingControl>[0];
  /** Null where the item may not be answered from here. */
  approve: ((headSha: string) => Promise<boolean>) | null;
  /** A refusal mostly means new commits, so the newest version comes up in its place. */
  showNewest: () => Promise<void>;
}) {
  const m = useMessages();
  const confirm = useInlineActionConfirm(`${props.shown.number}:${props.shown.headSha}`);
  const [approving, setApproving] = useState(false);
  const {
    label,
    confirm: sure,
    busy,
    blocked,
    detail,
    headSha,
  } = forkInboxLandingControl(props.shown, m);
  const { approve } = props;
  const armed = confirm.isArmed("land");
  const says = approving ? busy : armed ? sure : label;
  const press =
    approve && headSha
      ? confirm.props("land", () => {
          setApproving(true);
          void approve(headSha).then((approved) => {
            setApproving(false);
            if (!approved) void props.showNewest();
          });
        })
      : {};
  return (
    <SharedTooltipTrigger
      render={
        <span className="inline-flex shrink-0">
          <Button
            size="xs"
            variant="default"
            disabled={approving || approve === null}
            aria-disabled={blocked !== null || undefined}
            aria-description={blocked ?? detail}
            {...press}
          >
            <CheckIcon aria-hidden className="size-3.5" />
            {says}
          </Button>
        </span>
      }
      label={blocked ?? detail}
    />
  );
}
