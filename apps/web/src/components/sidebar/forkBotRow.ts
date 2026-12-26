import type { SidebarRowToken } from "@t3tools/client-runtime/thread-row-layout";
import type { ReactNode } from "react";

import type { BotRail } from "@t3tools/client-runtime/state/fork-bots-section";
import { cn } from "../../lib/utils";

/** What a bot row draws beyond an ordinary thread card. */
export interface ForkBotRowView {
  /** A group lead's row reads as its group. */
  readonly label?: ReactNode;
  /** How many rows it sits under: a group's member is 1, a thread that member owns is 2. */
  readonly indent: number;
  /** Where an indented row's guide line stops. */
  readonly rail?: BotRail;
  /** Opens the bots under this one. An indented row draws it on its guide line. */
  readonly toggle?: ReactNode;
  readonly dimmed: boolean;
  /** Waiting on the user: the row shows its own Awaiting Input status, as any thread does. */
  readonly urgent: boolean;
  /** Shown in the time's place; null keeps the time. */
  readonly status: ReactNode;
  /** The bot-only layout items. */
  readonly item: (token: SidebarRowToken) => ReactNode;
  readonly tooltipLine: ReactNode;
  /** A control shown on hover beside the row's own, such as a group's Show all. */
  readonly hoverAction?: ReactNode;
}

// Each level's start lines up with the icon above it. Deeper levels share the last one, so a narrow
// sidebar keeps room for the title.
const INDENT = ["ps-10.5", "ps-17", "ps-23.5", "ps-30"] as const;

/** Bot rows sit on the Bots tray; group members and nested threads indent past a guide line. */
export function forkBotRowItemClassName(bot: Pick<ForkBotRowView, "indent">) {
  const tray = "-mb-px bg-sidebar-control-surface px-0.5 py-0 pb-px";
  if (bot.indent === 0) return tray;
  return cn(tray, "relative", INDENT[bot.indent - 1] ?? INDENT.at(-1));
}
