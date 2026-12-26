import type { SidebarRowLayout } from "./threadRowLayout.ts";

/** The layout shows a thread's status as its icon alone. */
export function sidebarRowStatusCompact(layout: SidebarRowLayout) {
  return [...layout.top, ...layout.middle, ...layout.bottom, ...layout.hidden].some(
    (token) => token.id === "time" && token.form === "compact",
  );
}
