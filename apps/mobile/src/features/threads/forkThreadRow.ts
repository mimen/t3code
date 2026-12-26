// fork: no-project-label, bots. What a row shows for a thread without a project, or for a bot.
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  forkNoProjectLayout,
  forkShownProject,
  forkThreadOwnerIds,
  type SidebarRowLayout,
} from "@t3tools/client-runtime/thread-row-layout";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ComponentProps } from "react";

import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

/** The fork's share of a row's content. The row's own type would import this file in a circle. */
interface ForkRowContent {
  readonly botId: string | null | undefined;
  readonly owners: readonly ThreadId[];
  readonly ownersInteractive: boolean;
  readonly project?: EnvironmentProject | null;
}

/** A bot's own icon takes the project's place on a card, so its row never shows two. */
export function forkBotIconInPlace(row: {
  readonly thread: EnvironmentThreadShell;
  readonly rowLayout: SidebarRowLayout;
  readonly project: EnvironmentProject | null;
  readonly selectionMode?: boolean;
  readonly outline?: unknown;
}): boolean {
  const holdsCheckbox = row.selectionMode === true && row.outline === undefined;
  return (
    Boolean(row.thread.botId) &&
    forkShownProject(row.project, holdsCheckbox) !== null &&
    (["top", "middle", "bottom"] as const).some((line) =>
      row.rowLayout[line].some((token) => token.id === "projectIcon"),
    )
  );
}

/** A card without a project's name closes the gap that leaves. */
export const forkRowLayout = (layout: SidebarRowLayout, content: { readonly project: unknown }) =>
  content.project ? layout : forkNoProjectLayout(layout);

/** What a row says beyond upstream's: its bot, its owners, and no name for a missing project. */
export function forkRowContent(
  row: Parameters<typeof forkBotIconInPlace>[0] & { readonly preview?: boolean },
): ForkRowContent {
  const { thread, rowLayout } = row;
  const selecting = row.selectionMode === true;
  return {
    botId: forkBotIconInPlace(row) ? null : thread.botId,
    owners: rowLayout.hidden.some((token) => token.id === "owner")
      ? []
      : forkThreadOwnerIds(thread),
    ownersInteractive: !row.preview && !selecting,
    project: forkShownProject(row.project, selecting && row.outline === undefined),
  };
}

/** A status's words, or nothing for a compact one, which keeps them for screen readers. */
export const ForkWords = AppText;
export const ForkNoWords = (_words: ComponentProps<typeof AppText>) => null;

/** A bot row's title without the bot's icon, which goes beside it and takes some of its width. */
export const forkUnmarkedTitle = <Content extends { readonly titleClassName: string }>(
  content: Content,
) => ({ ...content, botId: null, titleClassName: cn(content.titleClassName, "shrink") });
