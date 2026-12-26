import {
  activeForkBotLimit,
  forkBotDueNow,
  forkBotOpenAsks,
  forkBotOpenTasks,
  type ForkBotsListResult,
  type ForkBot,
  isForkBotChatting,
} from "@t3tools/contracts/forkBots";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";

import { forkBotMatches } from "./forkBotSearch.ts";
import { msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { scopeThreadRef, scopedThreadKey } from "../environment/index.ts";
export { forkBotSymbol } from "./forkBotSymbol.ts";
import { type BotGrouping, type BotTreeNode, botTreeThreads, buildBotTree } from "./forkBotTree.ts";
export { type BotGrouping, type BotTreeNode, forkBotTeam } from "./forkBotTree.ts";
import type { EnvironmentThreadShell } from "./shell.ts";
import { isThreadWorking } from "./threadInbox.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadActivityTimestamp } from "./threadSort.ts";
import {
  type hasUnseenCompletion,
  needsUserInput,
  resolveThreadRequest,
  type ThreadListStatusInput,
} from "./threadStatus.ts";

export type BotThread = Parameters<typeof hasUnseenCompletion>[0] &
  Parameters<typeof isThreadWorking>[0] &
  Pick<
    EnvironmentThreadShell,
    | "environmentId"
    | "id"
    | "title"
    | "botId"
    | "settledOverride"
    | "botReport"
    | "botReply"
    | "botChatAt"
    | "botLimit"
    | "modelSelection"
    | "latestRunAgentSent"
  >;

/** Said in a bot's own chat while no subscription takes its work, which otherwise looks stuck. */
export function forkBotWaitingLine(
  thread: Parameters<typeof activeForkBotLimit>[0],
  resolve: M,
): string | null {
  const limit = activeForkBotLimit(thread);
  return limit?.on === null ? resolve(msg`Waiting for ${{ provider: limit.homeName }}`) : null;
}

/** The one signal a bot row's status slot shows, strongest first. */
export type BotRowState = "asking" | "replied" | "failed" | "working" | "asks" | "quiet";

/** A bot the user should look at: shown, counted, and docked. */
function botWantsYou(state: BotRowState): boolean {
  return state === "asking" || state === "replied" || state === "failed" || state === "asks";
}

/** What a bot's dot says, colored by the kind of notice rather than by the bot. */
export type BotNotice = "asking" | "replied" | "failed";

export function botNotice(state: BotRowState): BotNotice | null {
  return state === "asking" || state === "replied" || state === "failed" ? state : null;
}

/** The bot answered a run the user started and they have not opened the thread since. */
export function botReplied(
  thread: Pick<BotThread, "botReply" | "settledOverride" | "lastVisitedAt">,
): boolean {
  const reply = thread.botReply;
  if (!reply || thread.settledOverride === "settled") return false;
  if (!thread.lastVisitedAt) return true;
  return Date.parse(reply.completedAt) > Date.parse(thread.lastVisitedAt);
}

/**
 * The asks a bot reported at the end of its last run, less the ones the user snoozed past `nowMs`.
 * A settled helper thread has none.
 */
export function botAsks(thread: Pick<BotThread, "botReport" | "settledOverride">, nowMs: number) {
  if (thread.settledOverride === "settled" || !thread.botReport) return 0;
  return forkBotOpenAsks(thread.botReport, nowMs);
}

/** The messages and acts the bot says are the user's own to do, kept apart from asks. */
export function botOwed(thread: Pick<BotThread, "botReport" | "settledOverride">, nowMs: number) {
  if (thread.settledOverride === "settled") return 0;
  return thread.botReport ? forkBotOpenTasks(thread.botReport, nowMs) : 0;
}

export interface BotInboxCount {
  readonly count: number;
  readonly overdue: boolean;
}

export function countInboxByThread(
  entries: readonly {
    readonly environmentId: EnvironmentId;
    readonly threadId: string;
    readonly due?: number | null;
  }[],
  nowMs: number,
): ReadonlyMap<string, BotInboxCount> {
  const counts = new Map<string, BotInboxCount>();
  for (const entry of entries) {
    const key = scopedThreadKey(scopeThreadRef(entry.environmentId, ThreadId.make(entry.threadId)));
    const previous = counts.get(key);
    counts.set(key, {
      count: (previous?.count ?? 0) + 1,
      overdue: !!previous?.overdue || (entry.due != null && entry.due < nowMs),
    });
  }
  return counts;
}

export function botAsksDue(
  thread: Pick<BotThread, "botReport" | "settledOverride">,
  nowMs: number,
) {
  return (
    botAsks(thread, nowMs) + botOwed(thread, nowMs) > 0 &&
    thread.botReport != null &&
    forkBotDueNow(thread.botReport, nowMs)
  );
}

export function botRowState(thread: BotThread, nowMs: number): BotRowState {
  if (
    thread.hasPendingApprovals ||
    needsUserInput(thread) ||
    thread.pendingSubagentRequest != null ||
    (thread.interactionMode === "plan" &&
      thread.hasActionableProposedPlan &&
      !isThreadWorking(thread))
  ) {
    return "asking";
  }
  if (botReplied(thread)) return "replied";
  // Held work has neither failed nor started; its chat says what it waits for.
  if (activeForkBotLimit(thread)?.on === null) {
    return botAsks(thread, nowMs) + botOwed(thread, nowMs) > 0 ? "asks" : "quiet";
  }
  // A run another bot started is between the two bots, so it lights nothing here.
  const ownRun = thread.latestRunAgentSent !== true;
  if (ownRun && thread.settledOverride !== "settled" && thread.latestRun?.status === "failed") {
    return "failed";
  }
  if (ownRun && isThreadWorking(thread)) return "working";
  return botAsks(thread, nowMs) + botOwed(thread, nowMs) > 0 ? "asks" : "quiet";
}

/** Keep open chats eligible for Needs you and Snoozed before placing them in Bots. */
export function splitBotThreads<
  T extends Pick<EnvironmentThreadShell, "botId" | "botChatAt" | "settledOverride">,
>(threads: readonly T[]) {
  const bots: T[] = [];
  const others: T[] = [];
  for (const thread of threads) {
    if (thread.botId) bots.push(thread);
    if (!thread.botId || isForkBotChatting(thread)) others.push(thread);
  }
  return { bots, others };
}

/** Whether a thread stands in "Needs you": its row already says it waits on the user. */
export const isWaitingOnUser = (thread: ThreadListStatusInput) =>
  resolveThreadRequest(thread) !== null;

/**
 * A phone's one list, with the open threads that wait on the user taken out of it for a section of
 * their own: pinned ones first, then the latest.
 */
export function splitNeedsYou<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  input: { readonly now: string; readonly inScope: (thread: T) => boolean },
) {
  const waiting: T[] = [];
  const rest: T[] = [];
  for (const thread of threads) {
    const lifted =
      thread.archivedAt === null &&
      thread.settledOverride !== "settled" &&
      input.inScope(thread) &&
      isWaitingOnUser(thread) &&
      !effectiveSnoozed(thread, { now: input.now });
    (lifted ? waiting : rest).push(thread);
  }
  const at = (thread: T) =>
    Date.parse(resolveThreadActivityTimestamp(thread) ?? thread.createdAt) || 0;
  waiting.sort(
    (left, right) =>
      Number(right.pinnedAt != null) - Number(left.pinnedAt != null) || at(right) - at(left),
  );
  return { waiting, rest: waiting.length > 0 ? rest : threads };
}

export function openBotChats<T extends Pick<BotThread, "botChatAt" | "botId" | "settledOverride">>(
  bots: readonly T[],
) {
  return bots
    .filter(isForkBotChatting)
    .sort((a, b) => (b.botChatAt ?? "").localeCompare(a.botChatAt ?? ""));
}

type BotDirectoryThread = Pick<BotThread, "botId" | "environmentId" | "title" | "settledOverride">;

/** Give nested teams their own heading so the directory only indents individual bots. */
export function botDirectoryRows<T extends BotDirectoryThread>(
  members: readonly T[],
  lookup: (thread: T) => ForkBot | null,
) {
  const byId = new Map(members.map((t) => [t.environmentId + "\n" + t.botId, t]));
  const parents = new Map<T, T>();
  for (const member of members) {
    const id = lookup(member)?.parent;
    const parent = id && byId.get(member.environmentId + "\n" + id);
    if (parent) parents.set(member, parent);
  }
  const leads = new Set(parents.values());
  return members
    .filter((member) => leads.has(member) || !parents.has(member))
    .map((thread) => ({
      thread,
      children: members.filter((child) => !leads.has(child) && parents.get(child) === thread),
    }))
    .sort((a, b) => b.children.length - a.children.length);
}

export function botDirectory<T extends BotDirectoryThread>(
  bots: readonly T[],
  lookup: (thread: T) => ForkBot | null,
  query: string,
) {
  const files = new Map(bots.map((t) => [t, lookup(t)]));
  const labels = new Map(
    bots.map((t) => [t.environmentId + "\n" + t.botId, files.get(t)?.name ?? t.title]),
  );
  const term = query.trim().toLowerCase();
  const groups = new Map<string, T[]>();
  for (const t of forkBotSessionTargets(bots)) {
    const file = files.get(t);
    if (
      term &&
      !t.title.toLowerCase().includes(term) &&
      (!file || !forkBotMatches(file, term, labels.get(t.environmentId + "\n" + file.parent)))
    )
      continue;
    const name = file?.group?.trim() ?? "";
    const members = groups.get(name) ?? [];
    members.push(t);
    groups.set(name, members);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, members]) => ({
      name,
      members: members.sort((a, b) => a.title.localeCompare(b.title)),
    }));
}

type Recommendation = NonNullable<ForkBotsListResult["recommendations"]>[number];
export interface BotSuggestion<T> {
  readonly thread: T;
  readonly recommendation: Recommendation;
}

export function botSuggestions<T extends BotThread & { readonly snoozedUntil?: string | null }>(
  bots: readonly T[],
  lists: readonly {
    readonly environmentId: EnvironmentId;
    readonly recommendations?: ForkBotsListResult["recommendations"];
  }[],
  input: {
    readonly nowMs: number;
    readonly routeThreadKey?: string | null;
    readonly kept?: readonly string[];
    readonly dismissed?: readonly string[];
  },
): BotSuggestion<T>[] {
  const keyOf = (t: T) => scopedThreadKey(scopeThreadRef(t.environmentId, t.id));
  const candidates = forkBotSessionTargets(bots).filter(
    (t) =>
      t.settledOverride !== "settled" &&
      !isForkBotChatting(t) &&
      !input.dismissed?.includes(keyOf(t)) &&
      !(t.snoozedUntil && Date.parse(t.snoozedUntil) > input.nowMs),
  );
  const byBot = new Map(candidates.map((t) => [t.environmentId + "\n" + t.botId, t]));
  const current = input.routeThreadKey
    ? bots.find(
        (t) => scopedThreadKey(scopeThreadRef(t.environmentId, t.id)) === input.routeThreadKey,
      )
    : undefined;
  const picks = new Map<T, BotSuggestion<T>>();
  for (const { environmentId, recommendations } of lists) {
    for (const recommendation of recommendations ?? []) {
      if (!recommendation.reason.trim()) continue;
      const thread = byBot.get(environmentId + "\n" + recommendation.botId);
      if (!thread || !(Date.parse(recommendation.expiresAt) > input.nowMs)) continue;
      if (
        recommendation.fromBotId &&
        (current?.environmentId !== environmentId || current.botId !== recommendation.fromBotId)
      )
        continue;
      if (!picks.has(thread) || recommendation.fromBotId)
        picks.set(thread, { thread, recommendation });
    }
  }
  const keptOrder = new Map((input.kept ?? []).map((key, index) => [key, index]));
  return [...picks.values()].sort((left, right) => {
    const leftKept = keptOrder.get(keyOf(left.thread));
    const rightKept = keptOrder.get(keyOf(right.thread));
    if (leftKept !== undefined && rightKept !== undefined) return leftKept - rightKept;
    if (leftKept !== undefined) return -1;
    if (rightKept !== undefined) return 1;
    return (
      Number(Boolean(right.recommendation.fromBotId)) -
      Number(Boolean(left.recommendation.fromBotId))
    );
  });
}

/** A row other bots sit under: a group's, or a bot named as another's `parent`. */
export interface BotGroupView<T> {
  /** What `expandedGroups` and `revealedGroups` hold for it. */
  readonly key: string;
  /** The department's name; null on a bot nested teams sit under. */
  readonly name: string | null;
  /** What the row reads: its bot's name, or the group's when it has no lead. */
  readonly label: string;
  readonly open: boolean;
  /** The lead, or the first member when the group has none. */
  readonly iconThread: T;
  readonly notices: readonly BotNotice[];
  readonly inbox: BotInboxCount;
  readonly working: boolean;
  /** Open, with quiet members the filter hides, so the row offers to show them. */
  readonly canReveal: boolean;
  /** Its quiet members are shown, by its own toggle rather than the section's Show all. */
  readonly revealed: boolean;
}

export interface BotSectionRow<T> {
  readonly thread: T;
  readonly state: BotRowState;
  /** Nothing for the user here. */
  readonly dimmed: boolean;
  /** Set on a bot with others under it, whose row stands for all of them while closed. */
  readonly group?: BotGroupView<T>;
  /** How many rows it sits under. */
  readonly depth: number;
  /** A top-level row with no bots under it keeps a chevron's width when groups show, so its icon lines up with theirs. */
  readonly gutter: boolean;
}

/**
 * The bots block in display order: thread rows, a header for each group with no lead, and, while
 * nesting is on, each bot's owned threads right under its row.
 */
export type BotSectionEntry<T> =
  | { readonly kind: "row"; readonly row: BotSectionRow<T> }
  | { readonly kind: "group-header"; readonly group: BotGroupView<T> }
  | { readonly kind: "owned"; readonly thread: T; readonly depth: number };

/** Open threads each bot thread owns, keyed by the owner's thread key, in the order given. */
export function ownedThreadsByBot<
  T extends Pick<EnvironmentThreadShell, "environmentId" | "ownerBotThreadId">,
>(threads: readonly T[]): Map<string, T[]> {
  const owned = new Map<string, T[]>();
  for (const thread of threads) {
    if (!thread.ownerBotThreadId) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.ownerBotThreadId));
    owned.set(key, [...(owned.get(key) ?? []), thread]);
  }
  return owned;
}

export function resolveBotsSection<T extends BotThread>(
  bots: readonly T[],
  input: {
    readonly expanded: boolean;
    readonly showAll: boolean;
    readonly routeThreadKey: string | null;
    /** The clock snoozed asks are read against, so they leave the counts and come back on time. */
    readonly nowMs: number;
    readonly inboxCounts?: ReadonlyMap<string, BotInboxCount>;
    readonly grouping?: (thread: T) => BotGrouping | null;
    readonly expandedGroups?: ReadonlySet<string> | "all";
    /** Groups whose quiet members the user chose to see; the section's Show all overrides it. */
    readonly revealedGroups?: ReadonlySet<string>;
    /** Threads to nest under their owning bot's row, keyed by the owner's thread key. */
    readonly owned?: ReadonlyMap<string, readonly T[]> | undefined;
  },
) {
  const byTitle = (left: { thread: T }, right: { thread: T }) =>
    left.thread.title.localeCompare(right.thread.title);
  const keyOf = (thread: T) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const states = bots
    .map((thread) => {
      const state = botRowState(thread, input.nowMs);
      const working = state === "working";
      const inbox = input.inboxCounts?.get(keyOf(thread));
      return {
        thread,
        inbox,
        state: inbox && state === "quiet" ? ("asks" as const) : state,
        working,
      };
    })
    .sort(byTitle);
  const isRoute = (thread: T) => keyOf(thread) === input.routeThreadKey;
  // A collapsed section lists no owned threads, so they stay in their own sections.
  const ownedBy = (thread: T) => (input.expanded ? (input.owned?.get(keyOf(thread)) ?? []) : []);
  const hostsOwned = (thread: T) => ownedBy(thread).length > 0;
  const withOwned = (row: BotSectionRow<T>): BotSectionEntry<T>[] => [
    { kind: "row", row },
    ...ownedBy(row.thread).map((thread) => ({
      kind: "owned" as const,
      thread,
      depth: row.depth + 1,
    })),
  ];
  const chats = new Set(openBotChats(bots));
  // A stopped bot the Inbox does not list, such as one waiting on an approval, would go unseen.
  const stalled = ({ state, inbox }: (typeof states)[number]) => state === "asking" && !inbox;
  const shown = (entry: (typeof states)[number]) =>
    input.expanded
      ? isRoute(entry.thread) ||
        input.showAll ||
        !!entry.inbox ||
        botWantsYou(entry.state) ||
        hostsOwned(entry.thread)
      : isRoute(entry.thread) || stalled(entry);
  const plain = ({ thread, state }: (typeof states)[number], depth = 0): BotSectionRow<T> => ({
    thread,
    state,
    dimmed: state === "quiet",
    depth,
    gutter: false,
  });

  const stateOf = new Map(states.map((entry) => [entry.thread, entry]));
  const statesIn = (node: BotTreeNode<T>) =>
    botTreeThreads(node).map((thread) => stateOf.get(thread)!);
  const labelOf = ({ thread, group, children }: BotTreeNode<T>) =>
    (thread && (group !== null || children.length > 0) && input.grouping?.(thread)?.name) ||
    (group ?? thread?.title ?? "");
  /** `all` lists quiet bots too: the section's Show all, or a reveal further up. */
  const list = (
    nodes: readonly BotTreeNode<T>[],
    depth: number,
    all: boolean,
  ): BotSectionEntry<T>[] =>
    nodes
      .map((node) => ({
        node,
        name: labelOf(node),
        asking: statesIn(node).some(({ state }) => state === "asking"),
      }))
      .sort(
        (left, right) =>
          Number(right.asking) - Number(left.asking) || left.name.localeCompare(right.name),
      )
      .flatMap(({ node, name }) => {
        const members = statesIn(node);
        if (!all && !members.some(shown)) return [];
        const own = node.thread && stateOf.get(node.thread)!;
        if (own && node.group === null && node.children.length === 0)
          return withOwned(plain(own, depth));
        const open = input.expandedGroups === "all" || !!input.expandedGroups?.has(node.key);
        const revealed = !all && !!input.revealedGroups?.has(node.key);
        const group: BotGroupView<T> = {
          key: node.key,
          name: node.group,
          label: name,
          open,
          iconThread: (own ?? members[0]!).thread,
          notices: members.flatMap(({ state }) => botNotice(state) ?? []),
          inbox: {
            count: members.reduce((sum, { inbox }) => sum + (inbox?.count ?? 0), 0),
            overdue: members.some(({ inbox }) => inbox?.overdue),
          },
          working: members.some(({ state }) => state === "working"),
          canReveal: open && !all && node.children.some((child) => !statesIn(child).some(shown)),
          revealed,
        };
        const quiet = (open && own ? [own] : members).every(({ state }) => state === "quiet");
        return [
          ...(own
            ? withOwned({ ...plain(own, depth), dimmed: quiet, group })
            : [{ kind: "group-header" as const, group }]),
          ...(open ? list(node.children, depth + 1, all || revealed) : []),
        ];
      });
  // Keep conversations outside the team tree so folding a team never hides an open chat.
  const grouping = (input.expanded && input.grouping) || (() => null);
  const sorted = list(
    buildBotTree(
      states.filter(({ thread }) => !chats.has(thread)).map(({ thread }) => thread),
      grouping,
    ),
    0,
    input.expanded && input.showAll,
  );
  const hasGroups = sorted.some(
    (entry) => entry.kind === "group-header" || (entry.kind === "row" && entry.row.group),
  );
  const entries = [
    ...Array.from(chats).flatMap((thread) =>
      withOwned({ ...plain(stateOf.get(thread)!), dimmed: false }),
    ),
    ...sorted.map((entry): BotSectionEntry<T> =>
      entry.kind === "row" && hasGroups && entry.row.depth === 0 && !entry.row.group
        ? { kind: "row", row: { ...entry.row, gutter: true } }
        : entry,
    ),
  ];
  const rows = entries.flatMap((entry) => (entry.kind === "row" ? [entry.row] : []));
  const nested = entries.flatMap((entry) => (entry.kind === "owned" ? [entry.thread] : []));
  const needsYou = states
    .filter(({ state, inbox }) => !!inbox || botWantsYou(state))
    .sort((left, right) => Number(right.state === "asking") - Number(left.state === "asking"))
    .map(({ thread }) => thread);
  return {
    entries,
    rows,
    /** Owned threads listed here, which every other section leaves out. */
    nested,
    /** Every listed thread, bots and nested ones, top to bottom. */
    ordered: entries.flatMap((entry) =>
      entry.kind === "owned" ? [entry.thread] : entry.kind === "row" ? [entry.row.thread] : [],
    ),
    needsYou,
    needsYouCount: needsYou.length,
    working: states.some(({ working }) => working),
  };
}

/** One thread per bot in each environment for a fleet-wide `/here`: its live thread over a settled helper. */
export function forkBotSessionTargets<
  T extends Pick<BotThread, "environmentId" | "botId" | "settledOverride">,
>(threads: readonly T[]): T[] {
  const byBot = new Map<string, T>();
  for (const thread of threads) {
    if (!thread.botId) continue;
    const key = JSON.stringify([thread.environmentId, thread.botId]);
    const current = byBot.get(key);
    if (
      current === undefined ||
      (current.settledOverride === "settled" && thread.settledOverride !== "settled")
    ) {
      byBot.set(key, thread);
    }
  }
  return [...byBot.values()];
}

/** Where an indented row's guide line stops, so the tree reads like the thread group outline. */
export interface BotRail {
  /** No later sibling under the same parent: the line ends at this row's elbow. */
  readonly last: boolean;
  /** For each level further out, outermost first: that level's line passes by to a later sibling. */
  readonly outer: readonly boolean[];
}

const entryDepth = (entry: BotSectionEntry<unknown>) =>
  entry.kind === "owned" ? entry.depth : entry.kind === "row" ? entry.row.depth : 0;

/** Each entry's rail, by position in `entries`. Depth-0 rows get one too and ignore it. */
export function botRails(entries: readonly BotSectionEntry<unknown>[]): BotRail[] {
  const depths = entries.map(entryDepth);
  // ponytail: rescans the rest of the list per row; the bots block holds tens of rows.
  const nextAt = (from: number, depth: number) => {
    for (let index = from + 1; index < depths.length; index++) {
      if (depths[index]! < depth) return false;
      if (depths[index] === depth) return true;
    }
    return false;
  };
  return depths.map((depth, index) => ({
    last: !nextAt(index, depth),
    outer: Array.from({ length: Math.max(0, depth - 1) }, (_, level) => nextAt(index, level + 1)),
  }));
}
