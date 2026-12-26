import { resolveSnoozePresets } from "@t3tools/client-runtime/state/thread-settled";
import { describe, expect, it } from "vite-plus/test";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";
import {
  forkBotMenuAction,
  type ForkBotMenuState,
  withForkBotItems,
} from "./threadActionMenu.forkBots";

const list = {
  directory: "/bots",
  bots: [
    { id: "needs-you", name: "Needs you", path: "/bots/needs-you.md" },
    { id: "coordinator", name: "Coordinator", path: "/bots/coordinator.md" },
  ],
};
type MenuState = ThreadActionMenuState & { readonly forkBots: ForkBotMenuState };
const state: MenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: resolveSnoozePresets(new Date("2026-11-23T12:00:00Z")),
  forkBots: { current: null, list },
};
const menuItems = ({ forkBots, ...menu }: MenuState) =>
  withForkBotItems(buildThreadActionMenuItems(menu), forkBots, {
    canOperate: menu.canOperate,
    place: "header",
  });
const botItem = (overrides: Partial<MenuState>) =>
  menuItems({ ...state, ...overrides }).find((item) => item.id === "bot");

describe("Bot menu item", () => {
  it("lists collaborators once and keeps making a bot separate", () => {
    const owners = [
      { id: "ads", title: "Ads", owns: true },
      { id: "uw", title: "Umbrella Weekend", owns: false },
    ];
    expect(botItem({ forkBots: { current: null, list, owners } })).toMatchObject({
      label: "Bots",
      children: [
        { id: "bot:collaborators", label: "Collaborators", disabled: true },
        { id: "fork-owner:ads", label: "Ads", checked: true },
        { id: "fork-owner:uw", label: "Umbrella Weekend", checked: false },
        { id: "bot:make", label: "Make this thread a bot…", separatorBefore: true },
      ],
    });
  });

  it("keeps /here on the selected bot and only offers a wider check-in on the lead", () => {
    const grouped = {
      ...list,
      bots: list.bots.map((bot) => ({ ...bot, group: "Ops", lead: bot.id === "coordinator" })),
    };
    const checkIns = (current: string | null, canOperate = true) =>
      menuItems({
        ...state,
        canOperate,
        forkBots: { current, list: grouped },
      }).filter((item) => item.id.startsWith("bot:here"));
    expect(checkIns(null)).toEqual([]);
    expect(checkIns("needs-you").map((item) => item.id)).toEqual(["bot:here"]);
    expect(checkIns("coordinator").map((item) => item.id)).toEqual(["bot:here", "bot:here-group"]);
    expect(checkIns("coordinator", false).every((item) => item.disabled)).toBe(true);
    expect(forkBotMenuAction("bot:here-group", null)).toEqual({ kind: "ignore" });
  });

  it("offers to make the first bot when the directory is empty", () => {
    expect(botItem({ forkBots: { current: null, list: { ...list, bots: [] } } })).toMatchObject({
      children: [{ id: "bot:make", separatorBefore: false }],
    });
  });

  it("on a bot thread, names its bot disabled and offers only No bot, so no click rebinds it", () => {
    expect(botItem({ forkBots: { current: "coordinator", list } })?.children).toEqual([
      { id: "bot:set:coordinator", label: "Coordinator", checked: true, disabled: true },
      { id: "bot:none", label: "No bot", separatorBefore: true },
    ]);
    // A bot whose file is gone still shows by its id.
    expect(botItem({ forkBots: { current: "retired", list } })?.children?.[0]).toMatchObject({
      label: "retired",
      disabled: true,
    });
  });

  it("is disabled with a hint while loading, or without a bots directory or permission", () => {
    expect(botItem({ forkBots: { current: null, list: null } })).toMatchObject({
      disabled: true,
      detail: "Loading bots…",
    });
    expect(
      botItem({ forkBots: { current: null, list: { directory: null, bots: [] } } }),
    ).toMatchObject({ disabled: true, detail: "Set a bots directory in Settings" });
    const readOnly = botItem({ canOperate: false });
    expect(readOnly?.disabled).toBe(true);
    expect(readOnly?.children?.every((child) => child.disabled)).toBe(true);
  });

  it("is absent when the caller supplies no bot state", () => {
    const { forkBots: _, ...withoutBots } = state;
    expect(
      buildThreadActionMenuItems(withoutBots).find((item) => item.id === "bot"),
    ).toBeUndefined();
  });
});

describe("where the entries go", () => {
  const row = buildSidebarThreadMenuItems({ ...state, confirmsDelete: true });

  it("puts them above Copy link in the header menu", () => {
    const ids = menuItems(state).map((item) => item.id);
    expect(ids[ids.indexOf("copy-thread") - 1]).toBe("bot");
  });

  it("ends a sidebar row's editing group with them, without icons", () => {
    const items = withForkBotItems(row, state.forkBots, { canOperate: true, place: "sidebar" });
    const at = items.findIndex((item) => item.id === "bot");
    expect(items.filter((item) => item.id !== "bot")).toEqual(row);
    expect(items[at]).not.toHaveProperty("icon");
    expect(items.slice(0, at).some((item) => item.id === "rename")).toBe(true);
    expect(items[at + 1]).toMatchObject({ id: "copy-thread", separatorBefore: true });
  });
});

describe("forkBotMenuAction", () => {
  it("ignores old bot assignments and still handles detaching and creating bots", () => {
    expect(forkBotMenuAction("bot:set:needs-you", null)).toEqual({ kind: "ignore" });
    expect(forkBotMenuAction("bot:none", "ops-watch")).toEqual({ kind: "set", botId: null });
    expect(forkBotMenuAction("bot:make", null)).toEqual({ kind: "make" });
    expect(forkBotMenuAction("snooze:custom", null)).toBeUndefined();
  });

  it("never moves a bot thread onto another bot, even from a stale or stray pick", () => {
    expect(forkBotMenuAction("bot:set:scheduler", "ops-watch")).toEqual({ kind: "ignore" });
    expect(forkBotMenuAction("bot:set:ops-watch", "ops-watch")).toEqual({ kind: "ignore" });
  });
});

describe("Threads submenu", () => {
  const threadsItem = (overrides: Partial<MenuState>) =>
    menuItems({ ...state, ...overrides }).find((item) => item.id === "bot-threads");

  it("lists a bot thread's open owned threads, each opening its thread", () => {
    const owned = [
      { id: "thread:budget", title: "Close out the budget" },
      { id: "thread:venue", title: "Venue follow-up" },
    ];
    expect(threadsItem({ forkBots: { current: "cfo", list, owned } })?.children).toEqual([
      { id: "bot-thread:thread:budget", label: "Close out the budget" },
      { id: "bot-thread:thread:venue", label: "Venue follow-up" },
    ]);
    expect(forkBotMenuAction("bot-thread:thread:budget", "cfo")).toEqual({
      kind: "open",
      threadId: "thread:budget",
    });
  });

  it("is absent when the bot owns no open threads", () => {
    expect(threadsItem({ forkBots: { current: "cfo", list, owned: [] } })).toBeUndefined();
    expect(threadsItem({ forkBots: { current: "cfo", list } })).toBeUndefined();
  });
});
