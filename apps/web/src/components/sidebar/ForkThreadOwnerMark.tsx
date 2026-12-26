import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { forkSampleOwner } from "@t3tools/client-runtime/thread-row-layout";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { useThreadShell } from "../../state/entities";
import { useForkBot } from "../../state/forkBots";
import { ForkBotIcon } from "../Sidebar.forkBots";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

function useOwner(environmentId: EnvironmentId, ownerId: ThreadId) {
  const owner = useThreadShell(scopeThreadRef(environmentId, ownerId));
  const bot = useForkBot(environmentId, owner?.botId ?? null) ?? forkSampleOwner(ownerId);
  const name = bot?.name ?? owner?.title;
  return name === undefined ? null : { bot, name };
}

interface OwnerProps {
  readonly environmentId: EnvironmentId;
  readonly ownerId: ThreadId;
}

function OwnerChip(props: OwnerProps) {
  const gt = useGT();
  const owner = useOwner(props.environmentId, props.ownerId);
  if (owner === null) return null;
  const label = gt`Collaborating with ${{ bot: owner.name }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-foreground/15 bg-background transition-[margin] duration-150 not-first:-ms-1 group-hover/owners:not-first:ms-1 motion-reduce:transition-none"
          />
        }
      >
        <ForkBotIcon bot={owner.bot} className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

function OwnerName(props: OwnerProps) {
  const owner = useOwner(props.environmentId, props.ownerId);
  return owner === null ? null : (
    <span className="not-first:before:content-[',_']">{owner.name}</span>
  );
}

/** fork: owner-item. The bots that own a thread, stacked; hovering spreads the stack. */
export function ForkThreadOwners(props: {
  readonly environmentId: EnvironmentId;
  readonly ownerIds: readonly ThreadId[];
  readonly names: boolean;
}) {
  const { environmentId, ownerIds } = props;
  return (
    <span
      className={cn(
        "group/owners -my-0.5 inline-flex items-center gap-1.5 text-secondary-label text-xs",
        props.names ? "min-w-0" : "shrink-0",
      )}
    >
      <span className="inline-flex shrink-0">
        {ownerIds.map((ownerId) => (
          <OwnerChip key={ownerId} environmentId={environmentId} ownerId={ownerId} />
        ))}
      </span>
      {props.names ? (
        <span aria-hidden className="min-w-0 truncate">
          {ownerIds.map((ownerId) => (
            <OwnerName key={ownerId} environmentId={environmentId} ownerId={ownerId} />
          ))}
        </span>
      ) : null}
    </span>
  );
}

/** fork: bots. A bot listed with the user's threads keeps its own icon there. */
export function ForkThreadBotMark(props: {
  readonly thread: { readonly environmentId: EnvironmentId; readonly botId: string | null };
}) {
  const { environmentId, botId } = props.thread;
  const bot = useForkBot(environmentId, botId);
  return botId === null ? null : <ForkBotIcon bot={bot} />;
}
