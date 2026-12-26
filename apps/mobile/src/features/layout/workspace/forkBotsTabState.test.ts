import { describe, expect, it } from "vite-plus/test";

import {
  initialWorkspaceTabsState,
  workspaceTabOf,
  workspaceTabsReducer,
} from "./workspace-tabs-state";
import { forkBotsTabThreads } from "./forkBotsTabState";

describe("fork bots tab", () => {
  const quiet = { botChatAt: null, settledOverride: null };
  const bot = { botId: "cos", ...quiet };
  const chatting = { botId: "finance", ...quiet, botChatAt: "2026-12-22T10:00:00.000Z" };
  const owned = { botId: null, ...quiet, ownerBotThreadId: "bot-thread" };
  const plain = { botId: null, ...quiet };
  const threads = [bot, chatting, owned, plain];

  it("lists in both tabs the threads a bot owns and the bots the user is chatting with", () => {
    expect(forkBotsTabThreads(threads, "bots")).toEqual([bot, chatting, owned]);
    expect(forkBotsTabThreads(threads, "chats")).toEqual([chatting, owned, plain]);
    expect(forkBotsTabThreads(threads, "all")).toBe(threads);
  });

  it("shares one search between Chats and Bots", () => {
    const state = workspaceTabsReducer(
      workspaceTabsReducer(initialWorkspaceTabsState("bots"), { type: "search" }),
      { type: "query", query: "cfo" },
    );
    expect(state.tabs.threads.query).toBe("cfo");
    expect(state.tabs.bots).toBe(state.tabs.threads);
  });

  it("keeps a question on the Inbox tab, with the place it was scrolled to", () => {
    expect(workspaceTabOf("ForkInboxItem")).toBe("inbox");
    let state = initialWorkspaceTabsState("inbox");
    state = workspaceTabsReducer(state, { type: "scroll", tab: "inbox", offset: 320 });
    state = workspaceTabsReducer(state, { type: "select", tab: "threads" });
    state = workspaceTabsReducer(state, { type: "select", tab: "inbox" });
    expect(state).toMatchObject({
      selectedTab: "inbox",
      tabs: { inbox: { scrollOffset: 320 }, threads: { scrollOffset: 0 } },
    });
  });
});
