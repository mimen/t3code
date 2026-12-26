import { describe, expect, it } from "vite-plus/test";

import { createSidebarSortingStrategy } from "./Sidebar.drag";
import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "./Sidebar.logic";

describe("bots block while dragging", () => {
  const marker = (name: SidebarListMarker): SidebarListItem => ({ kind: "marker", marker: name });
  const row = (key: string, section: SidebarSection): SidebarListItem => ({
    kind: "thread",
    key,
    section,
  });
  const items = [
    marker("bots-header"),
    row("bot", "bots"),
    marker("bots-end"),
    marker("pinned-header"),
    row("pinned", "pinned"),
    marker("pinned-divider"),
    marker("active-placeholder"),
    row("active", "active"),
    row("other", "active"),
    marker("settled-header"),
    marker("settled-placeholder"),
  ];

  it("takes no drops and keeps bot rows out of the pinned order", () => {
    expect(resolveSidebarDropTarget(items, "active", "bot")).toBeNull();
    expect(resolveSidebarDropTarget(items, "active", "bots-header")).toBeNull();
    expect(resolveSidebarDropTarget(items, "active", "bots-end")).toBeNull();
    expect(resolveSidebarDropTarget(items, "active", "pinned")).toMatchObject({
      section: "pinned",
      pinnedOrder: ["active", "pinned"],
    });
  });

  it("holds the bots block in place while a row moves to Pinned", () => {
    let top = 0;
    const rects = items.map((item) => {
      const height = item.kind === "thread" ? (item.section === "bots" ? 54 : 82) : 32;
      const rect = { top, height, bottom: top + height, left: 0, right: 260, width: 260 };
      top += height + 1;
      return rect;
    });
    const strategy = createSidebarSortingStrategy({
      items,
      settledOrder: [],
      settledExpanded: false,
    });
    const activeIndex = items.findIndex((item) => sidebarListItemId(item) === "active");
    const args = {
      activeIndex,
      overIndex: items.findIndex((item) => sidebarListItemId(item) === "pinned"),
      activeNodeRect: rects[activeIndex]!,
      rects,
    };
    const transform = (id: string) =>
      strategy({ ...args, index: items.findIndex((item) => sidebarListItemId(item) === id) });
    expect(transform(sidebarMarkerId("bots-header"))).toMatchObject({ y: 0, scaleY: 1 });
    expect(transform("bot")).toMatchObject({ y: 0, scaleY: 1 });
    expect(transform(sidebarMarkerId("bots-end"))).toMatchObject({ y: 0, scaleY: 1 });
    expect(transform("pinned")?.y).toBeGreaterThan(0);
  });
});
