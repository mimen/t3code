import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { forkThreadOwnerIds } from "@t3tools/client-runtime/thread-row-layout";
import { forkBotWaitingLine } from "@t3tools/client-runtime/state/fork-bots-section";
import { useGT, useMessages } from "gt-react";

import { useRightPanelStore } from "~/rightPanelStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useThreadShell } from "../../state/entities";
import { useForkBot } from "../../state/forkBots";
import { ForkBotIcon } from "../Sidebar.forkBots";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";

export function BotBreadcrumb(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const shell = useThreadShell(props.threadRef);
  const botId = shell?.botId ?? null;
  const bot = useForkBot(props.threadRef.environmentId, botId);
  if (shell === null || botId === null) return null;
  const waitingLine = forkBotWaitingLine(shell, m);
  return (
    <>
      <WorkspaceBreadcrumbItem>
        {bot === null ? (
          <WorkspaceBreadcrumbText>{botId}</WorkspaceBreadcrumbText>
        ) : (
          <button
            type="button"
            aria-label={gt`Open bot file: ${{ bot: bot.name }}`}
            onClick={() => useRightPanelStore.getState().openFile(props.threadRef, bot.path)}
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <ForkBotIcon bot={bot} />
            <WorkspaceBreadcrumbText>{bot.name}</WorkspaceBreadcrumbText>
          </button>
        )}
        {waitingLine === null ? null : (
          <span className="ms-2 min-w-0 truncate text-secondary-label text-xs">{waitingLine}</span>
        )}
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
    </>
  );
}

/**
 * A thread names the bots that own it, each linked to its own thread; several show as icons. A bot
 * thread is skipped: its owner is only whoever launched it, which the sidebar ignores too.
 */
export function OwnerBotBreadcrumb(props: { readonly threadRef: ScopedThreadRef }) {
  const shell = useThreadShell(props.threadRef);
  const ownerIds = shell === null ? [] : forkThreadOwnerIds(shell);
  if (ownerIds.length === 0) return null;
  return (
    <>
      <WorkspaceBreadcrumbItem>
        <span className="inline-flex min-w-0 items-center gap-2">
          {ownerIds.map((ownerId) => (
            <OwnerBotLink
              key={ownerId}
              ownerRef={scopeThreadRef(props.threadRef.environmentId, ownerId)}
              iconOnly={ownerIds.length > 1}
            />
          ))}
        </span>
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
    </>
  );
}

function OwnerBotLink(props: { readonly ownerRef: ScopedThreadRef; readonly iconOnly: boolean }) {
  const gt = useGT();
  const navigate = useNavigate();
  const owner = useThreadShell(props.ownerRef);
  const bot = useForkBot(props.ownerRef.environmentId, owner?.botId ?? null);
  if (owner === null) return null;
  const name = bot?.name ?? owner.title;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={gt`Open the thread for collaborator ${{ bot: name }}`}
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(props.ownerRef),
              })
            }
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <ForkBotIcon bot={bot} />
        {props.iconOnly ? null : <WorkspaceBreadcrumbText>{name}</WorkspaceBreadcrumbText>}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{name}</TooltipPopup>
    </Tooltip>
  );
}
