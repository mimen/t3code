import { FORK_TABS_ELSEWHERE } from "../layout/workspace/forkInboxTabPlatform";
import { useAtomValue } from "@effect/atom-react";
import { changeBotChoice } from "@t3tools/client-runtime/state/fork-bots-phone";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ForkInboxCount } from "./ForkInboxCount";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { botReplied } from "@t3tools/client-runtime/state/fork-bots-section";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  buildThreadListRowItems,
  threadHasUnseenCompletion,
} from "@t3tools/client-runtime/state/thread-list";
import { canSnooze, type SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import { activeForkBotLimit, isForkBotChatting, type ForkBot } from "@t3tools/contracts/forkBots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import { useForkBotRanking, useForkBots } from "../../state/forkBots";
import { useWorkspaceTabsSelector } from "../layout/workspace/WorkspaceTabsContext";
import { ForkBotIcon } from "../threads/forkBotIcon";
import { useThreadRowLayout } from "../threads/thread-row-layout";
import { ThreadRowStatus, threadRowStatusLabel } from "../threads/thread-list-items";
import type { BulkThreadListHandlers } from "../threads/ThreadListSelectionBar";
import type { ThreadListRowItem } from "../threads/threadList";
import {
  type ForkBotsTabEntry,
  forkBotsTabTreeThreads,
  resolveForkBotsTab,
} from "./forkBotsTabTree";

type Shell = EnvironmentThreadShell;

type BotEntry = Extract<ForkBotsTabEntry, { kind: "bot" }>;
export type ForkBotsTabItem = {
  readonly type: "list-fork-bot";
  readonly key: string;
  readonly entry: Exclude<ForkBotsTabEntry, { kind: "owned" }>;
};

const isThreadRow = (item: {
  readonly type: string;
}): item is Extract<ThreadListRowItem, { readonly type: "list-thread" }> =>
  item.type === "list-thread";

export function isForkBotsTabItem(item: { readonly type: string }): item is ForkBotsTabItem {
  return item.type === "list-fork-bot";
}

export function forkBotsTabItemsEqual(
  previous: { readonly type: string },
  item: { readonly type: string },
): boolean {
  if (!isForkBotsTabItem(previous) || !isForkBotsTabItem(item) || previous.key !== item.key)
    return false;
  const { entry } = item;
  const before = previous.entry;
  if (entry.kind === "heading")
    return (
      before.kind === "heading" &&
      entry.label === before.label &&
      entry.count === before.count &&
      entry.expanded === before.expanded
    );
  if (entry.kind === "team")
    return (
      before.kind === "team" &&
      entry.name === before.name &&
      entry.count === before.count &&
      entry.expanded === before.expanded
    );
  return (
    before.kind === "bot" &&
    entry.thread === before.thread &&
    entry.state === before.state &&
    entry.kept === before.kept &&
    entry.dismissed === before.dismissed &&
    entry.subtitle === before.subtitle &&
    entry.source === before.source &&
    entry.expanded === before.expanded &&
    entry.hiddenOwned === before.hiddenOwned &&
    entry.owned.length === before.owned.length &&
    entry.owned.every((thread, index) => thread === before.owned[index]) &&
    entry.inboxCount === before.inboxCount &&
    entry.due === before.due
  );
}

// ponytail: session-only like the Later shelf; bots start collapsed on each launch.
let tabState = {
  open: new Set<string>() as ReadonlySet<string>,
  teams: new Set<string>() as ReadonlySet<string>,
  collapsed: new Set<string>() as ReadonlySet<string>,
  directory: false,
  query: "",
};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const update = (next: Partial<typeof tabState>) => {
  tabState = { ...tabState, ...next };
  for (const listener of listeners) listener();
};
const toggled = (keys: ReadonlySet<string>, key: string) => {
  const next = new Set(keys);
  if (!next.delete(key)) next.add(key);
  return next;
};
const toggleOpen = (key: string) => update({ open: toggled(tabState.open, key) });
const toggleTeam = (key: string) => update({ teams: toggled(tabState.teams, key) });
const toggleSection = (key: string) => update({ collapsed: toggled(tabState.collapsed, key) });

const DEPTH_SUFFIX = ":depth:";
const keyOf = (thread: Pick<Shell, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;

export function useForkBotsTab(input: {
  readonly inboxCount: (thread: Shell) => number;
  readonly threads: ReadonlyArray<Shell>;
  readonly environmentId: EnvironmentId | null;
  readonly searching: boolean;
  readonly routeThreadKey: string | null;
  readonly waitingElsewhere: readonly Shell[];
  readonly projectFiltered: boolean;
  readonly now: string;
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly resolvedSnoozePresets: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>>;
  readonly pane: "screen" | "sidebar";
  readonly onSelectThread: (thread: Shell) => void;
  readonly onPinThread: (thread: Shell) => Promise<boolean>;
  readonly onUnpinThread: (thread: Shell) => Promise<boolean>;
  readonly bulkActions: BulkThreadListHandlers;
}) {
  const tab = useWorkspaceTabsSelector((state) => state.selectedTab === "bots") === true;
  const inline =
    !tab && FORK_TABS_ELSEWHERE.includes("bots") && !input.projectFiltered && !input.searching;
  const active = tab || inline;
  const state = useSyncExternalStore(subscribe, () => tabState);
  const files = useForkBots(active ? input.threads : []);
  const lookup = (thread: Shell) => files.get(`${thread.environmentId}\n${thread.botId}`) ?? null;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const choices = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const messages = useMessages();
  const rowLayout = useThreadRowLayout();
  // A bot's status line shows only while Thread rows puts something under the title.
  const showStatus = [...rowLayout.middle, ...rowLayout.bottom].some(
    (token) => token.id !== "spacer",
  );
  const { lists } = useForkBotRanking(active ? input.threads : [], active && !state.directory);
  const nowMs = Date.parse(input.now);
  // Home re-renders while scrolling. Keep the list stable across scroll frames.
  const threads = useMemo(() => {
    if (!active) return [];
    const rows = forkBotsTabTreeThreads(input.threads, input.now, input.environmentId);
    return inline ? rows.filter((thread) => thread.botId != null) : rows;
  }, [active, inline, input.threads, input.now, input.environmentId]);
  const { inboxCount } = input;
  const tree = useMemo(
    () =>
      resolveForkBotsTab(threads, {
        files,
        ...(choices && { choices }),
        lists,
        resolve: messages,
        routeThreadKey: input.routeThreadKey,
        waitingElsewhere: input.waitingElsewhere,
        inboxCount,
        open: state.open,
        teams: state.teams,
        collapsed: state.collapsed,
        directory: state.directory,
        query: state.query,
        nowMs,
      }),
    [
      threads,
      files,
      choices,
      lists,
      messages,
      input.routeThreadKey,
      input.waitingElsewhere,
      state,
      nowMs,
      inboxCount,
    ],
  );
  const searching = input.searching;
  const { queuedThreadKeys } = input;
  const items = useMemo(() => {
    if (!active || searching) return null;
    const ownedEntries = tree.entries.flatMap((entry) => (entry.kind === "owned" ? [entry] : []));
    const ownedItems = new Map(
      buildThreadListRowItems({
        items: ownedEntries.map((entry, index) => ({
          thread: entry.thread,
          variant: "card",
          snoozed: false,
          pinned: entry.thread.pinnedAt != null,
          wokeAt: null,
          isLast: index === ownedEntries.length - 1,
        })),
        pendingTasks: [],
        snoozeLabelNow: input.now,
        queuedThreadKeys,
        resolve: messages,
      }).map((item) => [item.key, item]),
    );
    return tree.entries.flatMap((entry): (ThreadListRowItem | ForkBotsTabItem)[] => {
      if (entry.kind !== "owned")
        return [{ type: "list-fork-bot", key: `list-fork-bot:${entry.key}`, entry }];
      const item = ownedItems.get(`list-thread:${entry.key}`);
      // The depth rides on the key, so a row that moves level is a new cell.
      return item?.type === "list-thread"
        ? [{ ...item, key: `${item.key}${DEPTH_SUFFIX}${entry.depth}` }]
        : [];
    });
  }, [active, searching, tree, input.now, queuedThreadKeys, messages]);

  const botByKey = new Map(
    threads.flatMap((thread) => (thread.botId ? [[keyOf(thread), thread]] : [])),
  );
  const ownerOf = (thread: Shell) =>
    thread.botId
      ? thread
      : thread.ownerBotThreadId
        ? botByKey.get(`${thread.environmentId}:${thread.ownerBotThreadId}`)
        : undefined;

  const header =
    active && !input.searching && tree.count > 0 ? (
      <ForkBotsHeader
        inline={inline}
        count={tree.count}
        hasDismissed={Boolean(choices?.forkDismissedBots?.length)}
        working={tree.working}
        pane={input.pane}
        directory={state.directory}
        query={state.query}
      />
    ) : null;

  const renderItem = (item: ForkBotsTabItem) =>
    item.entry.kind === "bot" ? (
      <ForkBotRow
        entry={item.entry}
        bot={lookup(item.entry.thread)}
        nowMs={nowMs}
        now={input.now}
        pane={input.pane}
        showStatus={showStatus}
        snoozePresets={input.resolvedSnoozePresets.get(item.entry.thread.environmentId) ?? []}
        onSelectThread={input.onSelectThread}
        onPinThread={input.onPinThread}
        onUnpinThread={input.onUnpinThread}
        bulkActions={input.bulkActions}
      />
    ) : (
      <ForkBotsLabel entry={item.entry} pane={input.pane} />
    );

  const frame = (item: { readonly type: string }, node: ReactNode) => {
    if (!active || !isThreadRow(item)) return node;
    if (input.searching) {
      const owner = ownerOf(item.item.thread);
      return (
        <View className="flex-row items-center">
          <View className={input.pane === "sidebar" ? "pl-3" : "pl-5"}>
            <ForkBotIcon bot={owner ? lookup(owner) : null} size={18} />
          </View>
          <View className="min-w-0 flex-1">{node}</View>
        </View>
      );
    }
    const depth = Number(item.key.split(DEPTH_SUFFIX)[1] ?? 0);
    if (depth === 0) return node;
    return (
      <View className="flex-row">
        {Array.from({ length: depth }, (_, level) => (
          <View key={level} className="w-6 items-center">
            <View className="w-px flex-1 bg-subtle-strong" />
          </View>
        ))}
        <View className="min-w-0 flex-1">{node}</View>
      </View>
    );
  };

  return {
    items: tab ? items : null,
    inlineItems: inline && tree.count > 0 ? items : null,
    header,
    renderItem,
    frame,
    /** Rows read these through closures, so a change must reach recycled cells. */
    extraData: active ? { files, searching: input.searching } : null,
  };
}

function ForkBotsHeader(props: {
  readonly count: number;
  readonly inline: boolean;
  readonly hasDismissed: boolean;
  readonly working: boolean;
  readonly directory: boolean;
  readonly query: string;
  readonly pane: "screen" | "sidebar";
}) {
  const gt = useGT();
  const save = useAtomCommand(saveMobilePreferences);
  const gutter = props.pane === "sidebar" ? "px-3" : "px-5";
  return (
    <View className={gutter}>
      <View className="min-h-11 flex-row items-center gap-2">
        {props.inline && !props.directory ? (
          <View className="flex-row items-center gap-1.5">
            <ForkBotIcon bot={null} size={15} />
            <Text className="font-t3-medium text-foreground">{gt`Bots`}</Text>
          </View>
        ) : null}
        {props.working ? (
          <View accessible accessibilityLabel={gt`A bot is working`}>
            <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
          </View>
        ) : null}
        {!props.directory ? <View className="flex-1" /> : null}
        <Pressable
          accessibilityRole="button"
          onPress={() => update({ directory: !props.directory, query: "" })}
          className="min-h-11 flex-row items-center gap-2 active:opacity-60"
        >
          {props.directory ? (
            <SymbolView name="chevron.left" size={13} tintColorClassName="accent-primary" />
          ) : null}
          <Text className="font-t3-medium text-primary">
            {props.directory ? gt`Back to bots` : gt`All bots`}
          </Text>
          {!props.directory ? (
            <SymbolView name="chevron.right" size={13} tintColorClassName="accent-primary" />
          ) : null}
        </Pressable>
      </View>
      {props.directory && props.hasDismissed ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center active:opacity-60"
          onPress={() => void save({ forkDismissedBots: [] })}
        >
          <Text className="text-sm text-primary">{gt`Restore dismissed suggestions`}</Text>
        </Pressable>
      ) : null}
      {props.directory ? (
        <View className="flex-row items-center gap-2 rounded-xl bg-subtle px-3">
          <SymbolView
            name="magnifyingglass"
            size={15}
            tintColorClassName="accent-foreground-muted"
          />
          <TextInput
            accessibilityLabel={gt`Search bots`}
            className="min-h-11 min-w-0 flex-1 text-base text-foreground"
            placeholder={gt`Search ${{ count: props.count }} bots`}
            value={props.query}
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            onChangeText={(query) => update({ query })}
          />
        </View>
      ) : null}
    </View>
  );
}

function ForkBotsLabel(props: {
  readonly entry: Exclude<ForkBotsTabItem["entry"], { kind: "bot" }>;
  readonly pane: "screen" | "sidebar";
}) {
  const { entry } = props;
  const gutter = props.pane === "sidebar" ? "px-3" : "px-5";
  if (entry.kind === "heading") {
    if (entry.expanded !== undefined) {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: entry.expanded }}
          onPress={() => toggleSection(entry.key)}
          className={cn("min-h-10 flex-row items-center gap-2 pb-1 pt-4 active:opacity-60", gutter)}
        >
          <Text className="min-w-0 flex-1 text-sm font-t3-medium text-foreground-muted">
            {entry.label}
          </Text>
          {entry.count !== undefined ? (
            <Text className="text-xs tabular-nums text-foreground-muted">{entry.count}</Text>
          ) : null}
          <Chevron open={entry.expanded} />
        </Pressable>
      );
    }
    return (
      <Text
        accessibilityRole="header"
        className={cn("pb-1 pt-4 text-sm font-t3-medium text-foreground-muted", gutter)}
      >
        {entry.label}
      </Text>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: entry.expanded }}
      onPress={() => toggleTeam(entry.key)}
      className={cn(
        "min-h-12 flex-row items-center gap-3 border-b border-subtle active:opacity-60",
        gutter,
      )}
    >
      <Text className="min-w-0 flex-1 text-base text-foreground">{entry.name}</Text>
      <Text className="text-sm text-foreground-muted">{entry.count}</Text>
      <Chevron open={entry.expanded} />
    </Pressable>
  );
}

function Chevron(props: { readonly open: boolean }) {
  return (
    <SymbolView
      name="chevron.down"
      size={12}
      tintColorClassName="accent-foreground-muted"
      type="monochrome"
      style={{ transform: [{ rotate: props.open ? "0deg" : "-90deg" }] }}
    />
  );
}

function ForkBotRow(props: {
  readonly entry: BotEntry;
  readonly bot: ForkBot | null;
  readonly nowMs: number;
  readonly now: string;
  readonly pane: "screen" | "sidebar";
  readonly showStatus: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePreset>;
  readonly onSelectThread: (thread: Shell) => void;
  readonly onPinThread: (thread: Shell) => Promise<boolean>;
  readonly onUnpinThread: (thread: Shell) => Promise<boolean>;
  readonly bulkActions: BulkThreadListHandlers;
}) {
  const gt = useGT();
  const m = useMessages();
  const { entry } = props;
  const { thread } = entry;
  const save = useAtomCommand(saveMobilePreferences);
  const status = resolveThreadListRowStatus(thread);
  const label =
    activeForkBotLimit(thread)?.on === null
      ? undefined
      : threadRowStatusLabel(status, {
          goalActive: thread.goal?.status === "active",
          unread: status === "ready" && (threadHasUnseenCompletion(thread) || botReplied(thread)),
        });
  const timestamp = thread.botChatAt ?? resolveThreadActivityTimestamp(thread) ?? thread.createdAt;
  const snoozable = entry.owned.filter((each) => canSnooze(each, { now: props.now }));
  const finished = entry.owned.filter((each) => resolveThreadListRowStatus(each) === "ready");
  const pinned = thread.pinnedAt != null;
  const sidebarPane = props.pane === "sidebar";
  const subtitle = entry.subtitle ?? (props.showStatus ? thread.botReport?.status : undefined);
  const actions = [
    { id: "open", title: gt({ context: "verb, open a thread" })`Open`, image: "arrow.up.right" },
    ...(isForkBotChatting(thread)
      ? [{ id: "settle-chat", title: gt`Settle chat`, image: "checkmark" }]
      : []),
    entry.kept
      ? { id: "unkeep", title: gt`Stop keeping at the top`, image: "pin.slash" }
      : { id: "keep", title: gt`Keep at the top`, image: "pin" },
    entry.dismissed
      ? { id: "restore", title: gt`Restore suggestion`, image: "arrow.uturn.backward" }
      : { id: "dismiss", title: gt`Dismiss suggestion`, image: "xmark" },
    pinned
      ? { id: "unpin", title: gt({ context: "verb, thread action" })`Unpin`, image: "pin.slash" }
      : { id: "pin", title: gt({ context: "verb, thread action" })`Pin`, image: "pin" },
    ...(snoozable.length > 0 && props.snoozePresets.length > 0
      ? [
          {
            id: "snooze",
            title: gt`${plural(
              { count: snoozable.length },
              {
                one: part`Snooze ${{ count: snoozable.length }} thread`,
                other: part`Snooze ${{ count: snoozable.length }} threads`,
              },
            )}`,
            image: "moon",
            subactions: props.snoozePresets.map((preset) => ({
              id: `snooze:${preset.id}`,
              title: preset.label,
              subtitle: preset.whenLabel,
            })),
          },
        ]
      : []),
    ...(finished.length > 0
      ? [
          {
            id: "settle",
            title: gt`${plural(
              { count: finished.length },
              {
                one: part`Settle ${{ count: finished.length }} done`,
                other: part`Settle ${{ count: finished.length }} done`,
              },
            )}`,
            image: "checkmark",
          },
        ]
      : []),
  ];
  const handleAction = (id: string) => {
    if (id === "open") props.onSelectThread(thread);
    else if (["keep", "unkeep", "restore", "dismiss"].includes(id))
      void save({ transform: (current) => changeBotChoice(current, entry.key, id) });
    else if (id === "settle-chat") void props.bulkActions.settleThreads([thread]);
    else if (id === "pin") void props.onPinThread(thread);
    else if (id === "unpin") void props.onUnpinThread(thread);
    else if (id === "settle") void props.bulkActions.settleThreads(finished);
    else if (id.startsWith("snooze:")) {
      const preset = props.snoozePresets.find((each) => `snooze:${each.id}` === id);
      if (preset) void props.bulkActions.snoozeThreads(snoozable, preset.snoozedUntil);
    }
  };
  return (
    <View>
      <Menu
        shouldOpenOnLongPress
        actions={actions}
        onPressAction={({ nativeEvent }) => handleAction(nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            props.bot?.name ?? thread.title,
            subtitle,
            entry.source,
            entry.inboxCount > 0 ? gt`Inbox` + " " + entry.inboxCount : undefined,
            label?.label ? m(label.label) : undefined,
          ]
            .filter(Boolean)
            .join(", ")}
          // The chevron sits inside this button, so screen readers reach it as an action instead.
          {...(entry.owned.length > 0
            ? {
                accessibilityState: { expanded: entry.expanded },
                accessibilityActions: [
                  entry.expanded
                    ? { name: "collapse", label: gt`Collapse` }
                    : { name: "expand", label: gt`Expand` },
                ],
                onAccessibilityAction: () => toggleOpen(entry.key),
              }
            : {})}
          className={cn(
            "min-h-12 flex-row items-center gap-2.5 py-2",
            sidebarPane ? "pr-3" : "pr-5",
          )}
          onPress={() => props.onSelectThread(thread)}
          style={({ pressed }) => ({
            opacity: pressed ? 0.6 : 1,
            paddingLeft: sidebarPane ? 12 : 20,
          })}
        >
          {entry.owned.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={entry.expanded ? gt`Collapse` : gt`Expand`}
              accessibilityState={{ expanded: entry.expanded }}
              className="w-5 items-center"
              hitSlop={12}
              onPress={() => toggleOpen(entry.key)}
            >
              <Chevron open={entry.expanded} />
            </Pressable>
          ) : null}
          <ForkBotIcon bot={props.bot} size={20} />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-base font-t3-medium text-foreground" numberOfLines={1}>
              {thread.title}
            </Text>
            {subtitle ? (
              <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
          </View>
          {entry.inboxCount > 0 ? (
            <ForkInboxCount count={entry.inboxCount} due={entry.due} />
          ) : null}
          {label ? (
            <ThreadRowStatus
              environmentId={thread.environmentId}
              selected={false}
              value={{ kind: "run", label, timerStartedAt: null }}
            />
          ) : entry.source ? (
            <Text className="max-w-[40%] text-xs text-foreground-muted" numberOfLines={1}>
              {entry.source}
            </Text>
          ) : entry.hiddenOwned > 0 ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="bubble.left"
                size={13}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
              <Text className="text-xs tabular-nums text-foreground-muted">
                {entry.hiddenOwned}
              </Text>
            </View>
          ) : isForkBotChatting(thread) ? (
            <Text className="text-xs text-foreground-muted">
              {formatCompactRelativeTime(timestamp, m, props.nowMs)}
            </Text>
          ) : null}
        </Pressable>
      </Menu>
    </View>
  );
}
