import type { BotInboxCount } from "@t3tools/client-runtime/state/fork-bots-section";
import {
  forkThreadOwnerIds,
  sidebarRowStatusCompact,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@t3tools/client-runtime/thread-row-layout";
import type { ComponentProps, ReactNode } from "react";

import type { SidebarSection } from "../Sidebar.logic";
import { cn } from "../../lib/utils";
import { type ForkBotRowView, forkBotRowItemClassName } from "./forkBotRow";
import { BotInboxBadge } from "./ForkInboxBadge";
import { ForkThreadBotMark, ForkThreadOwners } from "./ForkThreadOwnerMark";

type RowThread = ComponentProps<typeof ForkThreadBotMark>["thread"] &
  Parameters<typeof forkThreadOwnerIds>[0];

/** A bot row shows its own status in the thread's place, unless the bot waits on the user. */
export const hasOwnStatus = (bot: ForkBotRowView | undefined): bot is ForkBotRowView =>
  bot !== undefined && !bot.urgent;

/** What a card's list item sets for the row inside it. */
export const rowClassName = (
  row: { readonly bot?: ForkBotRowView | undefined; readonly layout: SidebarRowLayout },
  statusInSlot: boolean,
) =>
  cn(
    // Icon only keeps a status's words for screen readers.
    sidebarRowStatusCompact(row.layout) && "[&_[data-status-text]]:sr-only",
    row.bot && [forkBotRowItemClassName(row.bot), "[--sidebar-content-inset:--spacing(1)]"],
    // Wide enough for the time and the icon-only Settle, so hover never moves the asks badge
    // beside the name.
    row.bot && statusInSlot && "[&_[class~='group/sidebar-status-slot']]:min-w-10",
  );

/** The name a row draws: a bot's icon or a group lead's name before it, open Inbox items after. */
export const rowTitle = (
  title: ReactNode,
  row: {
    readonly thread: RowThread;
    readonly bot?: ForkBotRowView | undefined;
    readonly inbox?: BotInboxCount | undefined;
  },
  isRenaming: boolean,
) => (
  <>
    {row.bot ? null : <ForkThreadBotMark thread={row.thread} />}
    {(!isRenaming && row.bot?.label) || title}
    {row.inbox && !isRenaming ? <BotInboxBadge {...row.inbox} /> : null}
  </>
);

/** A bot's card is half a rem shorter than a thread's. */
export const cardHeight = (height: string, bot: ForkBotRowView | undefined) =>
  bot ? `${Number.parseFloat(height) - 0.5}rem` : height;

/** A pin draws where the layout puts it, and not at all under a pinned group's heading. */
export const forkShowsPin = (row: {
  readonly variant: string;
  readonly section?: SidebarSection | undefined;
  readonly layout: SidebarRowLayout;
}) =>
  !(row.variant === "outline" && row.section === "pinned") &&
  !row.layout.hidden.some((token) => token.id === "pin");

/** The layout items only the fork has. */
export function forkRowItem(
  token: SidebarRowToken,
  row: {
    readonly thread: RowThread;
    readonly bot: ForkBotRowView | undefined;
    readonly pin: ReactNode;
  },
): ReactNode {
  if (token.id === "pin") return row.pin;
  if (token.id !== "owner") return row.bot?.item(token) ?? null;
  const ownerIds = forkThreadOwnerIds(row.thread);
  return ownerIds.length === 0 ? null : (
    <ForkThreadOwners
      environmentId={row.thread.environmentId}
      ownerIds={ownerIds}
      names={token.form === "wide"}
    />
  );
}
