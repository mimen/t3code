import type { SidebarListItem } from "./Sidebar.logic";

export { splitBotThreads } from "@t3tools/client-runtime/state/fork-bots-section";

/** The drag projection rebuilds from the Pinned header down; Needs you and Bots above it stay put. */
export function botsBlock(items: readonly SidebarListItem[]): SidebarListItem[] {
  const pinnedAt = items.findIndex(
    (item) => item.kind === "marker" && item.marker === "pinned-header",
  );
  return pinnedAt === -1 ? [] : items.slice(0, pinnedAt);
}

/** The list a drag works on: nothing above the Pinned header takes a drop. */
export const belowBotsBlock = (items: readonly SidebarListItem[]) =>
  items.slice(botsBlock(items).length);

/**
 * Whether a row dropped on that item would land among Needs you and Bots. The list's first heading
 * is not among them: a drop there goes to the top of Pinned.
 */
export function dropsAboveThreads(
  items: readonly SidebarListItem[],
  isOver: (item: SidebarListItem) => boolean,
): boolean {
  const pinnedAt = botsBlock(items).length;
  return pinnedAt > 0 && items.slice(1, pinnedAt + 1).some(isOver);
}
