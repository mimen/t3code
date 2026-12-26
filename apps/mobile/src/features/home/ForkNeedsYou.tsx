import { phoneChatRest } from "@t3tools/client-runtime/state/fork-bots-phone";
import { splitNeedsYou } from "@t3tools/client-runtime/state/fork-bots-section";
import { buildThreadListRowItems } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { FORK_TABS_ELSEWHERE } from "../layout/workspace/forkInboxTabPlatform";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import { useWorkspaceTabsSelector } from "../layout/workspace/WorkspaceTabsContext";
import type { ThreadListRowItem } from "../threads/threadList";
import { useThreadList } from "../threads/useThreadList";

export interface ForkNeedsYouItem {
  readonly type: "list-fork-needs-you";
  readonly key: "list-fork-needs-you";
  readonly count: number;
  readonly expanded: boolean;
}

const NO_ROWS: readonly Extract<ThreadListRowItem, { type: "list-thread" }>[] = [];
const NO_HEADER: readonly ForkNeedsYouItem[] = [];

/** fork: bots. The open threads that wait on the user, lifted above the rest of Chats. */
function useForkNeedsYou(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** Off while the list is a search or the Inbox, which show what they match in one list. */
  readonly enabled: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly now: string;
  readonly queuedThreadKeys: ReadonlySet<string>;
}) {
  const messages = useMessages();
  const botsTab = useWorkspaceTabsSelector((state) => state.selectedTab === "bots") === true;
  const splitBots =
    useEnabledNavigationTabs().includes("bots") || FORK_TABS_ELSEWHERE.includes("bots");
  const [expanded, setExpanded] = useState(true);
  const enabled = input.enabled && !botsTab;
  const { threads, environmentId, projectRefs, now, queuedThreadKeys } = input;
  // Home re-renders while it scrolls, so the split and its rows are kept until a thread changes.
  const { waiting, rest } = useMemo(() => {
    if (!enabled) return { waiting: [], rest: threads };
    const split = splitNeedsYou(threads, {
      now,
      inScope: (thread) =>
        (environmentId === null || thread.environmentId === environmentId) &&
        (projectRefs === null ||
          projectRefs.some(
            (ref) =>
              ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
          )),
    });
    return splitBots
      ? { waiting: split.waiting, rest: phoneChatRest(split.rest, now, projectRefs !== null) }
      : split;
  }, [enabled, threads, environmentId, projectRefs, now, splitBots]);
  const rows = useMemo(
    () =>
      waiting.length === 0
        ? NO_ROWS
        : buildThreadListRowItems({
            items: waiting.map((thread, index) => ({
              thread,
              variant: "card",
              snoozed: false,
              pinned: thread.pinnedAt != null,
              wokeAt: null,
              isLast: index === waiting.length - 1,
            })),
            pendingTasks: [],
            snoozeLabelNow: now,
            queuedThreadKeys,
            resolve: messages,
          }).flatMap((item) => (item.type === "list-thread" ? [item] : [])),
    [waiting, now, queuedThreadKeys, messages],
  );
  const header = useMemo(
    () =>
      waiting.length === 0
        ? NO_HEADER
        : [
            {
              type: "list-fork-needs-you" as const,
              key: "list-fork-needs-you" as const,
              count: waiting.length,
              expanded,
            },
          ],
    [waiting.length, expanded],
  );
  return {
    /** The list without them. */
    rest,
    waiting,
    rows: expanded ? rows : NO_ROWS,
    header,
    toggle: () => setExpanded((open) => !open),
  };
}

/** Upstream's list with the threads that wait on the user first, and what else shows about them. */
export function useForkThreadList(input: Parameters<typeof useThreadList>[0]) {
  const { threads, environmentId, projectRefs = null, now, queuedThreadKeys } = input;
  const enabled = input.searchQuery.trim() === "";
  const needsYou = useForkNeedsYou({
    threads,
    enabled,
    environmentId,
    projectRefs,
    now,
    queuedThreadKeys,
  });
  const list = useThreadList({ ...input, threads: needsYou.rest });
  const items = needsYou.rows.length > 0 ? [...needsYou.rows, ...list.items] : list.items;
  return { ...list, items, needsYou };
}

export function ForkNeedsYouHeader(props: {
  readonly item: ForkNeedsYouItem;
  readonly pane: "screen" | "sidebar";
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { count, expanded } = props.item;
  const label = gt({ context: "sidebar section, threads waiting on the user" })`Needs you`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label + ", " + count}
      accessibilityState={{ expanded }}
      className={cn(
        "min-h-11 flex-row items-center gap-2",
        props.pane === "sidebar" ? "px-3" : "px-5",
      )}
      onPress={props.onToggle}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground-muted">{label}</Text>
      <Text className="text-xs tabular-nums text-foreground-muted">{count}</Text>
      <SymbolView
        name="chevron.down"
        size={12}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
        style={{ transform: [{ rotate: expanded ? "0deg" : "-90deg" }] }}
      />
    </Pressable>
  );
}
