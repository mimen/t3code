import { splitBotThreads } from "@t3tools/client-runtime/state/fork-bots-section";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

/**
 * fork: bots-tab. The Bots tab draws the same Home list as Chats, which reads and writes the
 * `threads` search, so both tabs share one search: writes go to `threads`, and `bots` mirrors it.
 */
export function forkBotsSearchTab<Tab extends string>(tab: Tab) {
  return tab === "bots" ? "threads" : tab;
}

export function forkMirrorBotsSearch<Tabs extends { readonly threads: unknown }>(tabs: Tabs): Tabs {
  return { ...tabs, bots: tabs.threads };
}

export type ForkBotsTabView = "bots" | "chats" | "all";

/**
 * fork: bots-tab. Bots lists bot threads and the threads they own; Chats lists the user's
 * threads and the bots they are chatting with, and its search finds every bot.
 */
export function forkBotsTabThreads<
  Thread extends Pick<EnvironmentThreadShell, "botId" | "botChatAt" | "settledOverride"> & {
    readonly ownerBotThreadId?: unknown;
  },
>(threads: ReadonlyArray<Thread>, view: ForkBotsTabView): ReadonlyArray<Thread> {
  if (view === "all") return threads;
  if (view === "chats") return splitBotThreads(threads).others;
  return threads.filter((thread) => thread.botId != null || thread.ownerBotThreadId != null);
}
