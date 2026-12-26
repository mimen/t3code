import type { ComponentProps, ReactNode } from "react";

import { BotGroupHeader, BotsEnd, BotsHeader } from "./Sidebar.forkBots";
import { NeedsYouHeader } from "./Sidebar.forkNeedsYou";
import type { SidebarListMarker } from "./Sidebar.logic";

/** The headings of the fork's own sections. Null for a marker upstream draws. */
export function forkSectionMarker(
  marker: SidebarListMarker,
  needsYou: ComponentProps<typeof NeedsYouHeader>["section"],
  { section, onOpenThread }: ComponentProps<typeof BotsHeader>,
): ReactNode {
  if (marker === "needs-header") return <NeedsYouHeader key={marker} section={needsYou} />;
  if (marker === "bots-header")
    return <BotsHeader key={marker} section={section} onOpenThread={onOpenThread} />;
  if (marker === "bots-end")
    return <BotsEnd key={marker} section={section} onOpenThread={onOpenThread} />;
  const group = section.groupHeaders.get(marker);
  if (group === undefined) return null;
  return (
    <BotGroupHeader
      key={marker}
      marker={marker}
      group={group}
      onToggle={section.toggleGroup}
      onToggleReveal={section.toggleReveal}
    />
  );
}
