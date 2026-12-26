import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  FORK_BOT_DEFAULT_STORED_LAYOUT,
  MOBILE_DEFAULT_STORED_LAYOUT,
  type SidebarRowLayout,
  forkBotStoredLayout,
  moveSidebarRowToken,
  resolveSidebarRowLayout,
  storedSidebarRowLayout,
} from "./threadRowLayout.ts";

const ids = (layout: SidebarRowLayout) => ({
  top: layout.top.map((token) => token.id),
  middle: layout.middle.map((token) => token.id),
  bottom: layout.bottom.map((token) => token.id),
  hidden: layout.hidden.map((token) => token.id),
});

describe("bot row layout", () => {
  it("shows compact owners on desktop and phone and honors an explicit choice to hide them", () => {
    for (const defaults of [undefined, MOBILE_DEFAULT_STORED_LAYOUT]) {
      const current = resolveSidebarRowLayout({}, defaults);
      expect(current.bottom[0]).toMatchObject({ id: "owner", form: "compact" });
      const hidden = moveSidebarRowToken(current, "owner", "hidden", 0);
      const saved = storedSidebarRowLayout(hidden, defaults);
      const restored = ids(resolveSidebarRowLayout(saved, defaults));
      expect(restored.hidden).toContain("owner");
      expect([...restored.top, ...restored.middle, ...restored.bottom]).not.toContain("owner");
    }
  });

  it("defaults to one line, with the Inbox count right after the name", () => {
    expect(ids(resolveSidebarRowLayout({}, FORK_BOT_DEFAULT_STORED_LAYOUT))).toEqual({
      top: ["botIcon", "title", "botAsks", "spacer", "pin", "time"],
      middle: [],
      bottom: [],
      hidden: [
        "botStatus",
        "botNextRun",
        "botGroup",
        "agents",
        "projectName",
        "branch",
        "pullRequest",
        "botHubReport",
      ],
    });
  });

  it("saves an edit and reads it back, and saves the default as nothing", () => {
    const layout = resolveSidebarRowLayout({}, FORK_BOT_DEFAULT_STORED_LAYOUT);
    expect(storedSidebarRowLayout(layout, FORK_BOT_DEFAULT_STORED_LAYOUT)).toEqual({});
    const compact = moveSidebarRowToken(
      moveSidebarRowToken(layout, "botStatus", "middle", 0),
      "botNextRun",
      "bottom",
      0,
    );
    const saved = storedSidebarRowLayout(compact, FORK_BOT_DEFAULT_STORED_LAYOUT);
    expect(resolveSidebarRowLayout(saved, FORK_BOT_DEFAULT_STORED_LAYOUT)).toEqual(compact);
  });

  it("keeps one Inbox badge in the visible slot and honors hidden layouts", () => {
    const saved = { top: ["title", "botAsks", "time"], bottom: ["botOwed"] };
    expect(forkBotStoredLayout(saved)).toEqual({ top: saved.top, bottom: [] });
    expect(forkBotStoredLayout({ top: ["title", "botOwed"], hidden: ["botAsks"] })).toEqual({
      top: ["title", "botAsks"],
      hidden: [],
    });
    const hidden = { top: ["title"], hidden: ["botOwed", "botAsks"] };
    const layout = ids(
      resolveSidebarRowLayout(forkBotStoredLayout(hidden), FORK_BOT_DEFAULT_STORED_LAYOUT),
    );
    expect(layout.hidden).toContain("botAsks");
    expect(layout.top).not.toContain("botAsks");
    const single = { top: ["title"], hidden: ["botAsks"] };
    expect(forkBotStoredLayout(single)).toBe(single);
  });

  it("keeps the pin where it was drawn in a layout saved before it could move", () => {
    const thread = { top: ["projectIcon", "title", "time"], hidden: ["projectName"] };
    expect(ids(resolveSidebarRowLayout(thread)).top).toEqual([
      "projectIcon",
      "pin",
      "title",
      "time",
    ]);
    const hidden = { top: ["title"], hidden: ["pin"] };
    expect(ids(resolveSidebarRowLayout(hidden)).hidden).toContain("pin");
    expect(ids(resolveSidebarRowLayout({})).top.slice(0, 2)).toEqual(["projectIcon", "pin"]);
  });

  it("leaves the thread rows' layout without bot items", () => {
    const all = Object.values(ids(DEFAULT_SIDEBAR_ROW_LAYOUT)).flat();
    expect(all.filter((id) => id.startsWith("bot"))).toEqual([]);
  });
});
