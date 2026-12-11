import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMemo, useSyncExternalStore } from "react";

import type { ThreadListV2ListItem } from "./threadListV2";

/** The Bots section, drawn as one item at the top of the thread list. */
export interface ThreadListV2BotsListItem {
  readonly type: "v2-fork-bots";
  readonly key: "v2-fork-bots";
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}

export function forkBotsListItemsEqual(
  previous: ThreadListV2ListItem,
  item: ThreadListV2BotsListItem,
): boolean {
  return (
    previous.type === "v2-fork-bots" &&
    previous.threads.length === item.threads.length &&
    previous.threads.every((thread, index) => thread === item.threads[index])
  );
}

// ponytail: session-only like the Later shelf; the section opens and its groups close on each launch.
let state = { collapsed: false, openGroups: new Set<string>() as ReadonlySet<string> };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const update = (next: typeof state) => {
  state = next;
  for (const listener of listeners) listener();
};

export const toggleBotsSection = () => update({ ...state, collapsed: !state.collapsed });

export const toggleBotGroup = (name: string) => {
  const openGroups = new Set(state.openGroups);
  if (!openGroups.delete(name)) openGroups.add(name);
  update({ ...state, openGroups });
};

export function useBotsSectionState() {
  return useSyncExternalStore(subscribe, () => state);
}

/**
 * Bot threads leave the list for a Bots section at its top, as on the web sidebar. A search or a
 * project filter lists them in place instead.
 */
export function useForkBotsSection(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly searchQuery: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectFiltered: boolean;
}) {
  const { threads, environmentId } = input;
  const shown = input.searchQuery.trim().length === 0 && !input.projectFiltered;
  return useMemo(() => {
    if (!shown) return { listThreads: threads, item: null };
    const bots = threads.filter(
      (thread) =>
        thread.botId &&
        thread.archivedAt === null &&
        (environmentId === null || thread.environmentId === environmentId),
    );
    if (bots.length === 0) return { listThreads: threads, item: null };
    const item: ThreadListV2BotsListItem = {
      type: "v2-fork-bots",
      key: "v2-fork-bots",
      threads: bots,
    };
    return { listThreads: threads.filter((thread) => !thread.botId), item };
  }, [shown, threads, environmentId]);
}
