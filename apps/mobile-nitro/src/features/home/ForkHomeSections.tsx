import "../../ui/icons/forkInboxSymbols.ts";
import { useAtomValue } from "@effect/atom-react";
import {
  phoneChatRest,
  phoneBotEntries,
  type PhoneBotEntry,
  changeBotChoice,
} from "@t3tools/client-runtime/state/fork-bots-phone";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";
import { settleThreads } from "./threadListActions.ts";
import {
  botRowState,
  type BotRowState,
  splitBotThreads,
  splitNeedsYou,
} from "@t3tools/client-runtime/state/fork-bots-section";
import { FORK_INBOX_KIND_COLORS } from "@t3tools/client-runtime/state/fork-inbox-phone";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isForkBotChatting, type ForkBot } from "@t3tools/contracts/forkBots";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { buildThreadListRowItems } from "@t3tools/client-runtime/state/thread-list";
import { type DependencyList, useCallback, useMemo, useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { selectSplitDetail, useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes } from "../../routes.ts";
import { useForkBotRanking, useForkBots } from "../../state/forkBots.ts";
import { threadCountsAtom, useForkInboxCount } from "../../state/forkInboxList.ts";
import { useThreadListNow } from "../../state/threadList.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ForkBotIcon } from "./ForkBotIcon.tsx";
import { ForkInboxCount } from "./ForkInboxCount.tsx";

type Shell = EnvironmentThreadShell;
type Entry = PhoneBotEntry<Shell>;

export interface ForkHeaderRow {
  readonly kind: "needs" | "bots";
  readonly count: number | null;
  readonly expanded: boolean;
  readonly working: boolean;
  readonly query?: string;
  readonly onQuery?: (query: string) => void;
  readonly hasDismissed?: boolean;
  readonly sidebarPane: boolean;
  readonly onToggle: () => void;
}

export interface ForkBotRow {
  readonly entry: Entry;
  readonly bot: ForkBot | null;
  readonly inboxCount: number;
  readonly selected: boolean;
  readonly state?: BotRowState;
  readonly time?: string;
  readonly sidebarPane: boolean;
  readonly onOpen: (thread: Shell) => void;
  readonly onToggleGroup: (name: string) => void;
  readonly onToggleSection: (key: string) => void;
}

export interface ForkInboxRow {
  readonly page: "today" | "inbox";
  readonly count: number;
  readonly sidebarPane: boolean;
  readonly onPress: () => void;
}

/** The cells the list gains for these rows. */
export interface ForkHomeRows {
  forkInbox: ForkInboxRow;
  forkHeader: ForkHeaderRow;
  forkBot: ForkBotRow;
}

export type ForkHomeRow =
  | { readonly type: "forkInbox"; readonly key: string; readonly data: ForkInboxRow }
  | { readonly type: "forkHeader"; readonly key: string; readonly data: ForkHeaderRow }
  | { readonly type: "forkBot"; readonly key: string; readonly data: ForkBotRow };

const toggled = (keys: ReadonlySet<string>, key: string) => {
  const next = new Set(keys);
  if (!next.delete(key)) next.add(key);
  return next;
};
const NO_ROWS: readonly ForkHomeRow[] = [];
const NO_THREADS: readonly Shell[] = [];
const NO_ITEMS: ReturnType<typeof buildThreadListRowItems<never>> = [];

/**
 * fork: bots. Chats in three parts, as in the web sidebar: what waits on the user, the bots, and
 * every other thread.
 */
export function useForkHomeSections(input: {
  readonly threads: readonly Shell[];
  /** A search shows what it matches in one list. */
  readonly searching: boolean;
  readonly environmentFilter: EnvironmentId | "all";
  readonly projectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  /** While the list is on screen its order of suggestions stays put. */
  readonly focused: boolean;
  readonly selectedThreadKey: string | null;
  readonly inSidebar: boolean;
}) {
  const { threads, projectRefs, focused, selectedThreadKey, inSidebar: sidebarPane } = input;
  const enabled = !input.searching;
  const environmentId = input.environmentFilter === "all" ? null : input.environmentFilter;
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const splitRole = useSplitRole();
  const inboxCount = useAtomValue(threadCountsAtom);
  const onOpenInbox = useCallback(
    () => selectSplitDetail<DetailRoutes, "ForkInbox">(navigation, splitRole, "ForkInbox"),
    [navigation, splitRole],
  );
  const onOpenToday = useCallback(
    () =>
      selectSplitDetail<DetailRoutes, "ForkToday">(navigation, splitRole, "ForkToday", {
        view: "overview",
      }),
    [navigation, splitRole],
  );
  const onOpen = useCallback(
    (thread: Shell) =>
      selectSplitDetail<DetailRoutes, "Thread">(navigation, splitRole, "Thread", {
        environmentId: thread.environmentId,
        threadId: thread.id,
        title: thread.title,
        subtitle: "",
      }),
    [navigation, splitRole],
  );
  const now = useThreadListNow(threads, focused);
  const [needsOpen, setNeedsOpen] = useState(true);
  const [botsOpen, setBotsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const choices = useAtomValue(preferencesAtom);
  const resolve = useMessages();
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsedSections, setCollapsedSections] = useState<ReadonlySet<string>>(() => new Set());
  const { waiting, listed, bots } = useMemo(() => {
    if (!enabled) return { waiting: NO_THREADS, listed: { threads }, bots: NO_THREADS };
    const split = splitBotThreads(threads);
    const needs = splitNeedsYou(split.others, {
      now,
      inScope: (thread) =>
        (environmentId === null || thread.environmentId === environmentId) &&
        (projectRefs === null ||
          projectRefs.some(
            (ref) =>
              ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
          )),
    });
    return {
      waiting: needs.waiting,
      listed: { threads: phoneChatRest(needs.rest, now, projectRefs !== null) },
      // Bots belong to no project the user filters by.
      bots:
        projectRefs !== null
          ? NO_THREADS
          : split.bots.filter(
              (thread) =>
                thread.archivedAt === null &&
                (environmentId === null || thread.environmentId === environmentId),
            ),
    };
  }, [enabled, threads, environmentId, projectRefs, now]);
  const files = useForkBots(bots);
  const { lists } = useForkBotRanking(bots, focused && !botsOpen);
  const nowMs = Date.parse(now);
  const needsRows = useMemo(
    (): readonly ForkHomeRow[] =>
      waiting.length === 0
        ? NO_ROWS
        : [
            {
              type: "forkHeader",
              key: "fork-needs-you",
              data: {
                kind: "needs",
                count: waiting.length,
                expanded: needsOpen,
                working: false,
                sidebarPane,
                onToggle: () => setNeedsOpen((open) => !open),
              },
            },
          ],
    [waiting.length, needsOpen, sidebarPane],
  );
  const botRows = useMemo((): readonly ForkHomeRow[] => {
    if (!bots.length) return NO_ROWS;
    const entries = phoneBotEntries(bots, {
      directory: botsOpen,
      waitingElsewhere: waiting,
      query,
      teams: openGroups,
      collapsed: collapsedSections,
      choices,
      files,
      lists,
      nowMs,
      resolve,
      routeThreadKey: selectedThreadKey,
      needsAttention: () => false,
    });
    return [
      {
        type: "forkHeader",
        key: "fork-bots",
        data: {
          kind: "bots",
          count: bots.length,
          expanded: botsOpen,
          working: bots.some((thread) => botRowState(thread, nowMs) === "working"),
          query,
          onQuery: setQuery,
          sidebarPane,
          hasDismissed: choices.forkDismissedBots.length > 0,
          onToggle: () => {
            setBotsOpen((open) => !open);
            setQuery("");
          },
        },
      },
      ...entries.map((entry): ForkHomeRow => {
        const thread = entry.kind === "bot" ? entry.thread : null;
        return {
          type: "forkBot",
          key: "fork-bot:" + entry.key,
          data: {
            entry,
            bot: thread ? (files.get(`${thread.environmentId}\n${thread.botId}`) ?? null) : null,
            inboxCount: thread ? inboxCount(thread) : 0,
            ...(thread && { state: botRowState(thread, nowMs) }),
            ...(thread &&
              isForkBotChatting(thread) &&
              thread.botChatAt && {
                time: formatCompactRelativeTime(thread.botChatAt, resolve, nowMs),
              }),
            selected: thread !== null && selectedThreadKey === entry.key,
            sidebarPane,
            onOpen,
            onToggleGroup: (key) => setOpenGroups((open) => toggled(open, key)),
            onToggleSection: (key) => setCollapsedSections((closed) => toggled(closed, key)),
          },
        };
      }),
    ];
  }, [
    bots,
    botsOpen,
    waiting,
    query,
    openGroups,
    collapsedSections,
    choices,
    files,
    lists,
    nowMs,
    resolve,
    selectedThreadKey,
    sidebarPane,
    inboxCount,
    onOpen,
  ]);
  const total = useForkInboxCount();
  const inboxRows = useMemo(
    (): readonly ForkHomeRow[] =>
      enabled
        ? [
            {
              type: "forkInbox",
              key: "fork-today",
              data: { page: "today", count: 0, sidebarPane, onPress: onOpenToday },
            },
            {
              type: "forkInbox",
              key: "fork-inbox",
              data: { page: "inbox", count: total, sidebarPane, onPress: onOpenInbox },
            },
          ]
        : NO_ROWS,
    [enabled, total, sidebarPane, onOpenInbox, onOpenToday],
  );
  const shownWaiting = needsOpen ? waiting : NO_THREADS;
  const snoozeLabelNow = `${now.slice(0, 16)}:00.000Z`;
  const needsItems = useMemo(
    () =>
      shownWaiting.length === 0
        ? NO_ITEMS
        : buildThreadListRowItems<never>({
            items: shownWaiting.map((thread, index) => ({
              thread,
              variant: "card",
              snoozed: false,
              pinned: thread.pinnedAt != null,
              wokeAt: null,
              isLast: index === shownWaiting.length - 1,
            })),
            pendingTasks: [],
            snoozeLabelNow,
            resolve,
          }),
    [shownWaiting, snoozeLabelNow, resolve],
  );
  // Optional so the list can spread it over upstream's `threads`.
  const listThreads: { readonly threads?: readonly Shell[] } = listed;
  return {
    /** Today and the Inbox lead the list. */
    inboxRows,
    /** The list without them. */
    listed: listThreads,
    /** The threads that wait on the user, which lead the list under `needsRows`. */
    needsItems,
    needsRows,
    botRows,
    inboxCount,
  };
}

/** `useMemo` for the list's items, with `needsItems` in front. */
export function useForkListItems<Item>(
  needsItems: ReadonlyArray<NoInfer<Item>>,
  build: () => Item[],
  deps: DependencyList,
): Item[] {
  // oxlint-disable-next-line react/use-memo -- The caller names what `build` reads.
  const rest = useMemo(build, deps);
  return useMemo(
    () => (needsItems.length === 0 ? rest : [...needsItems, ...rest]),
    [needsItems, rest],
  );
}

const sameForkInbox = (
  left: { readonly data: ForkInboxRow },
  right: { readonly data: ForkInboxRow },
) =>
  left.data.page === right.data.page &&
  left.data.count === right.data.count &&
  left.data.sidebarPane === right.data.sidebarPane &&
  left.data.onPress === right.data.onPress;

const sameForkHeader = (
  left: { readonly data: ForkHeaderRow },
  right: { readonly data: ForkHeaderRow },
) =>
  left.data.kind === right.data.kind &&
  left.data.count === right.data.count &&
  left.data.expanded === right.data.expanded &&
  left.data.working === right.data.working &&
  left.data.hasDismissed === right.data.hasDismissed &&
  left.data.query === right.data.query &&
  left.data.sidebarPane === right.data.sidebarPane;

function sameForkBot(left: { readonly data: ForkBotRow }, right: { readonly data: ForkBotRow }) {
  const [a, b] = [left.data, right.data];
  if (
    a.bot !== b.bot ||
    a.inboxCount !== b.inboxCount ||
    a.selected !== b.selected ||
    a.sidebarPane !== b.sidebarPane
  )
    return false;
  const [x, y] = [a.entry, b.entry];
  if (x.kind === "heading")
    return (
      y.kind === "heading" &&
      x.label === y.label &&
      x.count === y.count &&
      x.expanded === y.expanded
    );
  if (x.kind === "team")
    return (
      y.kind === "team" && x.name === y.name && x.count === y.count && x.expanded === y.expanded
    );
  return (
    y.kind === "bot" &&
    x.thread === y.thread &&
    x.subtitle === y.subtitle &&
    x.source === y.source &&
    x.kept === y.kept &&
    x.dismissed === y.dismissed &&
    a.state === b.state &&
    a.time === b.time
  );
}

export const forkHomeContent = {
  forkInbox: sameForkInbox,
  forkHeader: sameForkHeader,
  forkBot: sameForkBot,
};

type Cell<Row> = { readonly item: { readonly data: Row } };
export const forkHomeRenderers = {
  forkInbox: ({ item }: Cell<ForkInboxRow>) => <ForkInboxLink {...item.data} />,
  forkHeader: ({ item }: Cell<ForkHeaderRow>) => <ForkSectionHeader {...item.data} />,
  forkBot: ({ item }: Cell<ForkBotRow>) => <ForkBotListRow {...item.data} />,
};

/** Shortcuts above the bots in Chats. */
function ForkInboxLink(props: ForkInboxRow) {
  const m = useMessages();
  const theme = useTheme();
  const inset = props.sidebarPane ? 12 : 20;
  return (
    <Pressable
      onPress={props.onPress}
      layout={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingLeft: inset,
        paddingRight: inset,
      }}
    >
      <Icon name={props.page === "today" ? "sun.max" : "tray"} size={20} color={theme.icon} />
      <Text
        fontSize={16}
        fontWeight="medium"
        color={props.sidebarPane ? theme.drawerForeground : theme.foreground}
        layout={{ flex: 1 }}
      >
        {props.page === "today" ? m(msg("Today")) : m(msg("Inbox"))}
      </Text>
      {props.count > 0 ? (
        <View
          layout={{
            height: 20,
            minWidth: 20,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 6,
          }}
          style={{ background: FORK_INBOX_KIND_COLORS.decision![0], cornerRadius: 10 }}
        >
          <Text fontSize={12} fontWeight="medium" color="#ffffff">
            {String(props.count)}
          </Text>
        </View>
      ) : null}
      <Icon name="chevron.right" size={12} color={theme.iconMuted} />
    </Pressable>
  );
}

function ForkSectionHeader(props: ForkHeaderRow) {
  const m = useMessages();
  const theme = useTheme();
  const color = props.sidebarPane ? theme.drawerForegroundMuted : theme.muted;
  const inset = props.sidebarPane ? 12 : 20;
  const bots = props.kind === "bots";
  const directory = bots && props.expanded;
  return (
    <View layout={{ paddingHorizontal: inset }}>
      <Pressable
        onPress={props.onToggle}
        layout={{ flexDirection: "row", alignItems: "center", minHeight: 44, gap: 8 }}
      >
        {directory ? (
          <Icon name="chevron.left" size={12} color={color} />
        ) : bots ? (
          <ForkBotIcon bot={null} size={14} />
        ) : null}
        <Text fontSize={13} fontWeight="medium" color={color}>
          {bots
            ? directory
              ? m(msg("Back to bots"))
              : m(msg("Bots"))
            : m(msg({ context: "sidebar section, threads waiting on the user" })`Needs you`)}
        </Text>
        {props.working ? <ActivityIndicator layout={{ width: 12, height: 12 }} /> : null}
        <View layout={{ flex: 1 }} />
        {bots ? (
          !directory ? (
            <Text fontSize={14} color={theme.primary}>
              {m(msg("All bots"))}
            </Text>
          ) : null
        ) : (
          <Text fontSize={13} color={color}>
            {String(props.count)}
          </Text>
        )}
        {directory ? null : (
          <Icon name={props.expanded ? "chevron.down" : "chevron.right"} size={12} color={color} />
        )}
      </Pressable>
      {directory ? (
        <View
          layout={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10 }}
          style={{ background: theme.subtle, cornerRadius: 10 }}
        >
          <Icon name="magnifyingglass" size={15} color={theme.muted} />
          <TextInput
            defaultValue={props.query ?? ""}
            placeholder={m(msg`Search ${{ count: props.count ?? 0 }} bots`)}
            onTextChanged={(change) => props.onQuery?.(change.text)}
            layout={{ flex: 1, height: 40 }}
          />
        </View>
      ) : null}
      {directory && props.hasDismissed ? (
        <Pressable
          onPress={() => void savePreferences({ forkDismissedBots: [] })}
          layout={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text fontSize={14} color={theme.primary}>
            {m(msg("Restore dismissed suggestions"))}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ForkBotListRow(props: ForkBotRow) {
  const theme = useTheme();
  const m = useMessages();
  const { entry } = props;
  const foreground = props.sidebarPane ? theme.drawerForeground : theme.foreground;
  const muted = props.sidebarPane ? theme.drawerForegroundMuted : theme.muted;
  const inset = props.sidebarPane ? 12 : 20;
  if (entry.kind === "heading") {
    if (entry.expanded !== undefined) {
      return (
        <Pressable
          onPress={() => props.onToggleSection(entry.key)}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: inset,
            paddingTop: 12,
            paddingBottom: 6,
            gap: 6,
          }}
        >
          <Text fontSize={13} fontWeight="medium" color={muted} layout={{ flex: 1 }}>
            {entry.label}
          </Text>
          {entry.count !== undefined ? (
            <Text fontSize={12} color={muted}>
              {String(entry.count)}
            </Text>
          ) : null}
          <Icon name={entry.expanded ? "chevron.down" : "chevron.right"} size={11} color={muted} />
        </Pressable>
      );
    }
    return (
      <View layout={{ paddingHorizontal: inset, paddingTop: 12, paddingBottom: 6 }}>
        <Text fontSize={13} fontWeight="medium" color={muted}>
          {entry.label}
        </Text>
      </View>
    );
  }
  if (entry.kind === "team")
    return (
      <Pressable
        onPress={() => props.onToggleGroup(entry.key)}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: inset,
          minHeight: 48,
          gap: 10,
        }}
      >
        <Text fontSize={16} color={foreground} layout={{ flex: 1 }}>
          {entry.name}
        </Text>
        <Text fontSize={14} color={muted}>
          {String(entry.count)}
        </Text>
        <Icon name={entry.expanded ? "chevron.down" : "chevron.right"} size={12} color={muted} />
      </Pressable>
    );
  const notice = props.state;
  const dot =
    notice === "failed"
      ? theme.danger
      : notice === "asking"
        ? theme.input
        : notice === "replied"
          ? theme.working
          : null;
  const { thread } = entry;
  const subtitle = entry.subtitle ?? thread.botReport?.status;
  const trailing = entry.source ?? props.time;
  const actions = [
    ...(isForkBotChatting(thread)
      ? [{ id: "settle", title: m(msg("Settle chat")), systemImage: "checkmark" }]
      : []),
    {
      id: entry.kept ? "unkeep" : "keep",
      title: entry.kept ? m(msg("Stop keeping at the top")) : m(msg("Keep at the top")),
      systemImage: entry.kept ? "pin.slash" : "pin",
    },
    {
      id: entry.dismissed ? "restore" : "dismiss",
      title: entry.dismissed ? m(msg("Restore suggestion")) : m(msg("Dismiss suggestion")),
      systemImage: entry.dismissed ? "arrow.uturn.backward" : "xmark",
    },
  ];
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: inset,
        paddingVertical: 8,
        minHeight: 48,
        gap: 10,
      }}
      style={props.selected ? { background: theme.subtle, cornerRadius: 12 } : undefined}
    >
      <ForkBotIcon bot={props.bot} size={20} />
      <View layout={{ flex: 1, gap: 2 }}>
        <Text fontSize={16} fontWeight="medium" color={foreground} numberOfLines={1}>
          {thread.title}
        </Text>
        {subtitle ? (
          <Text fontSize={14} color={muted} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <ForkInboxCount count={props.inboxCount} color={muted} />
      {dot ? (
        <View layout={{ width: 8, height: 8 }} style={{ background: dot, cornerRadius: 4 }} />
      ) : notice === "working" ? (
        <ActivityIndicator layout={{ width: 12, height: 12 }} />
      ) : trailing ? (
        <Text color={muted} fontSize={13} numberOfLines={1} layout={{ maxWidth: 120 }}>
          {trailing}
        </Text>
      ) : null}
      <MenuOverlay
        items={actions.map((action) => ({ ...action, group: "", on: false }))}
        accessibilityTitle={[thread.title, subtitle, entry.source].filter(Boolean).join(", ")}
        onPress={() => props.onOpen(thread)}
        onSelect={(id) => {
          if (id === "settle") void settleThreads([thread]);
          else void savePreferences(changeBotChoice(readPreferences(), entry.key, id));
        }}
      />
    </View>
  );
}
