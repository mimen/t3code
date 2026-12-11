import type { SidebarListItem } from "./Sidebar.logic";

/** The drag projection rebuilds from the Pinned header down; the bots block above it stays put. */
export function botsBlock(items: readonly SidebarListItem[]): SidebarListItem[] {
  const pinnedAt = items.findIndex(
    (item) => item.kind === "marker" && item.marker === "pinned-header",
  );
  return pinnedAt === -1 ? [] : items.slice(0, pinnedAt);
}
