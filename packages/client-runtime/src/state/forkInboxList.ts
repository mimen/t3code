import type { EnvironmentId } from "@t3tools/contracts";
import { forkBotItemDueMs } from "@t3tools/contracts/forkBots";
import type {
  ForkInboxHistoryRow,
  ForkInboxRow,
  ForkInboxUpdateRow,
} from "@t3tools/contracts/forkInboxList";
import * as DateTime from "effect/DateTime";

/**
 * Fork: the rules of the Inbox list. Bots state facts and every client puts them in the same order,
 * so no bot can place itself.
 */

export type ForkInboxEntry = ForkInboxRow & { readonly environmentId: EnvironmentId };
export type ForkInboxUpdateEntry = ForkInboxUpdateRow & { readonly environmentId: EnvironmentId };
export type ForkInboxHistoryEntry = ForkInboxHistoryRow & { readonly environmentId: EnvironmentId };

/** Unlike a row's key, unique across machines. */
export const forkInboxEntryId = (entry: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly key: string;
}) => `${entry.environmentId}\n${entry.threadId}\n${entry.key}`;

/** One version of an entry. What was answered or put aside is this, never what replaces it. */
export const forkInboxVersionId = (
  entry: Parameters<typeof forkInboxEntryId>[0] & {
    readonly version?: string | undefined;
  },
) => `${forkInboxEntryId(entry)}\n${entry.version ?? ""}`;

/** The item behind an entry, which stays the same when its bot replaces a draft with another. */
export const forkInboxTalkId = (
  entry: Parameters<typeof forkInboxEntryId>[0] & Pick<ForkInboxRow, "talk">,
) => forkInboxEntryId({ ...entry, key: entry.talk?.id ?? entry.key });

const FORK_INBOX_SECTIONS = ["today", "week", "whenever"] as const;
export type ForkInboxSection = (typeof FORK_INBOX_SECTIONS)[number];
export type ForkInboxGrouping = "priority" | "kind" | "bot";
export type ForkInboxTone = "late" | "soon" | "far";

const WEEK_DAYS = 7;
const SHOWN_PER_BOT = 2;

let lastEnds = { nowMs: Number.NaN, today: 0, week: 0 };
/** Where today and the week end on this device's clock. A list asks this of every row at one time. */
function endsOf(nowMs: number) {
  if (lastEnds.nowMs !== nowMs) {
    const now = DateTime.makeZonedUnsafe(nowMs, { timeZone: DateTime.zoneMakeLocal() });
    const end = (days: number) =>
      DateTime.toEpochMillis(DateTime.endOf(DateTime.add(now, { days }), "day"));
    lastEnds = { nowMs, today: end(0), week: end(WEEK_DAYS) };
  }
  return lastEnds;
}

function sectionOf(atMs: number, nowMs: number): ForkInboxSection {
  const { today, week } = endsOf(nowMs);
  if (atMs <= today) return "today";
  return atMs <= week ? "week" : "whenever";
}

export function forkInboxTone(due: string, nowMs: number): ForkInboxTone {
  return ({ today: "late", week: "soon", whenever: "far" } as const)[
    sectionOf(forkBotItemDueMs(due), nowMs)
  ];
}

const dueMs = (entry: ForkInboxEntry) => (entry.due ? forkBotItemDueMs(entry.due) : Infinity);
/** When the person waiting needs it. Someone who only waits, with no day, sorts after a day. */
const waitingMs = (entry: ForkInboxEntry) =>
  entry.waiting?.by ? forkBotItemDueMs(entry.waiting.by) : Infinity;

export function forkInboxSection(entry: ForkInboxEntry, nowMs: number): ForkInboxSection {
  return sectionOf(Math.min(dueMs(entry), waitingMs(entry)), nowMs);
}

const isDueToday = (entry: ForkInboxEntry, nowMs: number) => dueMs(entry) <= endsOf(nowMs).today;

/** By section, then a date, then someone waiting, then the oldest. The first is the most urgent. */
function orderForkInbox<T extends ForkInboxEntry>(entries: readonly T[], nowMs: number): T[] {
  const compare = (left: number, right: number) => (left === right ? 0 : left - right);
  return entries
    .map((entry) => ({
      entry,
      section: FORK_INBOX_SECTIONS.indexOf(forkInboxSection(entry, nowMs)),
      due: dueMs(entry),
      waits: entry.waiting ? 0 : 1,
      by: waitingMs(entry),
      since: Date.parse(entry.createdAt),
    }))
    .sort(
      (a, b) =>
        a.section - b.section ||
        compare(a.due, b.due) ||
        a.waits - b.waits ||
        compare(a.by, b.by) ||
        a.since - b.since ||
        a.entry.key.localeCompare(b.entry.key),
    )
    .map(({ entry }) => entry);
}

/** The open entries with one more in the place it had before it closed. */
export const withClosedForkInboxEntry = <T extends ForkInboxEntry>(
  open: readonly T[],
  closed: T,
  nowMs: number,
): readonly T[] =>
  open.some((entry) => forkInboxEntryId(entry) === forkInboxEntryId(closed))
    ? open
    : orderForkInbox([...open, closed], nowMs);

/** What this device knows about entries before its server does. */
export interface ForkInboxHeld {
  /** Items with words of the user on their way to the bot, by `forkInboxTalkId`. */
  readonly sending: ReadonlySet<string>;
  /** The item on screen, which keeps its place while its bot has it. */
  readonly staying: string | null;
}
const NOTHING_HELD: ForkInboxHeld = { sending: new Set(), staying: null };

/** What is open now, with a bot, put off, or taken by the user into a thread of their own. */
export function splitForkInbox<T extends ForkInboxEntry>(
  entries: readonly T[],
  nowMs: number,
  held: ForkInboxHeld = NOTHING_HELD,
) {
  const open: T[] = [];
  const bots: T[] = [];
  const snoozed: T[] = [];
  const waiting: T[] = [];
  for (const entry of entries) {
    if (entry.snoozedUntil && Date.parse(entry.snoozedUntil) > nowMs) snoozed.push(entry);
    else if (entry.startedThreadId) waiting.push(entry);
    else if (
      (entry.talk?.waitingSince || held.sending.has(forkInboxTalkId(entry))) &&
      held.staying !== forkInboxTalkId(entry)
    )
      bots.push(entry);
    else open.push(entry);
  }
  return {
    open: orderForkInbox(open, nowMs),
    bots: orderForkInbox(bots, nowMs),
    snoozed: snoozed.sort((a, b) => a.snoozedUntil!.localeCompare(b.snoozedUntil!)),
    waiting: orderForkInbox(waiting, nowMs),
  };
}

export function matchesForkInboxSearch(
  entry: Pick<ForkInboxEntry, "title" | "waiting">,
  botName: string,
  search: string,
) {
  const text = `${entry.title}\n${botName}\n${entry.waiting?.who ?? ""}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export interface ForkInboxGroup<T> {
  /** A section, a category, a bot's key, or `other` for kinds and bots with a single item. */
  readonly key: string;
  readonly entries: readonly T[];
}

export const forkInboxBotKey = (entry: {
  readonly environmentId: string;
  readonly botId: string;
}) => `${entry.environmentId}\n${entry.botId}`;

/** `entries` come ordered, and stay so inside each group. */
export function groupForkInbox<T extends ForkInboxEntry>(
  entries: readonly T[],
  by: ForkInboxGrouping,
  nowMs: number,
): ForkInboxGroup<T>[] {
  const keyOf = (entry: T) =>
    by === "priority"
      ? forkInboxSection(entry, nowMs)
      : by === "kind"
        ? entry.category
        : forkInboxBotKey(entry);
  const byKey = new Map<string, T[]>();
  for (const entry of entries) {
    const key = keyOf(entry);
    const members = byKey.get(key);
    if (members) members.push(entry);
    else byKey.set(key, [entry]);
  }
  const groups = Array.from(byKey, ([key, members]) => ({ key, entries: members }));
  if (by === "priority") return groups;
  const batches = groups
    .filter((group) => group.entries.length > 1)
    .sort((a, b) => b.entries.length - a.entries.length);
  const singles = groups.flatMap((group) => (group.entries.length === 1 ? group.entries : []));
  return singles.length
    ? [...batches, { key: "other", entries: orderForkInbox(singles, nowMs) }]
    : batches;
}

export type ForkInboxLine<T> =
  | { readonly type: "group"; readonly id: string; readonly key: string; readonly count: number }
  | {
      readonly type: "entry";
      readonly id: string;
      readonly entry: T;
      readonly closed?: true | undefined;
    }
  | {
      readonly type: "fold";
      readonly id: string;
      readonly bot: string;
      readonly entry: T;
      readonly count: number;
      readonly open: boolean;
    };

/**
 * The list as lines, so it can be drawn a screen at a time. Past two items from one bot the rest of
 * a group folds under them. What is due today never folds, and leaves the two for the others.
 */
export function forkInboxLines<T extends ForkInboxEntry>(
  groups: readonly ForkInboxGroup<T>[],
  options: {
    readonly nowMs: number;
    /** Ids of the folds the user opened. */
    readonly unfolded: ReadonlySet<string>;
    /** False while searching: a match must not hide. */
    readonly fold: boolean;
    /** Closed while its page stays open. It keeps its place, greyed, and is not counted. */
    readonly closed?: string | undefined;
  },
): ForkInboxLine<T>[] {
  const lines: ForkInboxLine<T>[] = [];
  for (const group of groups) {
    lines.push({
      type: "group",
      id: `group:${group.key}`,
      key: group.key,
      count: group.entries.filter((entry) => forkInboxEntryId(entry) !== options.closed).length,
    });
    const shown = new Map<string, number>();
    const folded = new Map<string, T[]>();
    const kept: T[] = [];
    for (const entry of group.entries) {
      const bot = forkInboxBotKey(entry);
      const count = shown.get(bot) ?? 0;
      const due = isDueToday(entry, options.nowMs) || forkInboxEntryId(entry) === options.closed;
      if (options.fold && count >= SHOWN_PER_BOT && !due) {
        folded.set(bot, [...(folded.get(bot) ?? []), entry]);
        continue;
      }
      if (!due) shown.set(bot, count + 1);
      kept.push(entry);
    }
    const lastOf = new Map(kept.map((entry) => [forkInboxBotKey(entry), entry]));
    const line = (entry: T) => {
      const id = forkInboxEntryId(entry);
      const closed = id === options.closed ? { closed: true as const } : {};
      return { type: "entry" as const, id, entry, ...closed };
    };
    for (const entry of kept) {
      lines.push(line(entry));
      const bot = forkInboxBotKey(entry);
      const rest = lastOf.get(bot) === entry ? folded.get(bot) : undefined;
      if (!rest) continue;
      const id = `fold:${group.key}\n${bot}`;
      const open = options.unfolded.has(id);
      if (open) lines.push(...rest.map(line));
      lines.push({ type: "fold", id, bot, entry: rest[0]!, count: rest.length, open });
    }
  }
  return lines;
}

/**
 * The lines to draw while the pointer rests on the list: the ones already there, in their places. An
 * entry that closed stays as a closed line, and a new one waits, so nothing moves under a click.
 */
export function holdForkInboxLines<T extends ForkInboxEntry>(
  shown: readonly ForkInboxLine<T>[],
  entries: readonly T[],
): ForkInboxLine<T>[] {
  const current = new Map(entries.map((entry) => [forkInboxEntryId(entry), entry]));
  return shown.map((line) => {
    if (line.type !== "entry") return line;
    const entry = current.get(line.id);
    if (entry) return { type: "entry", id: line.id, entry };
    return line.closed ? line : { ...line, closed: true };
  });
}

/** The entries before and after one, in the order the list shows them. What opens after an answer
 * is the next one down: the ones above were passed over on purpose. */
export function forkInboxNeighbors<T extends ForkInboxEntry>(
  order: readonly T[],
  current: ForkInboxEntry,
  /** Where it last was. Once it has left the list, the one below it is there. */
  was = 0,
): { readonly previous: T | undefined; readonly next: T | undefined } {
  const at = order.findIndex((entry) => forkInboxEntryId(entry) === forkInboxEntryId(current));
  if (at < 0) return { previous: order[was - 1], next: order[was] };
  return { previous: order[at - 1], next: order[at + 1] };
}

/** The entry that took the place of one its bot changed or asked anew. */
const forkInboxSuccessor = <T extends ForkInboxEntry>(
  entries: readonly T[],
  previous: ForkInboxEntry,
) =>
  entries.find(
    (entry) =>
      entry.threadId === previous.threadId &&
      entry.environmentId === previous.environmentId &&
      ((previous.itemId !== undefined && entry.itemId === previous.itemId) ||
        (entry.talk !== undefined && entry.talk.id === (previous.talk?.id ?? previous.key))),
  );

/**
 * The entry a page is on, through what its bot does to it. `known` is what the page last held, to be
 * replaced by `remember`: an item can be rewritten under another key and then settled, and the page
 * must still know the last card it had rather than the first.
 */
export function followForkInboxEntry<T extends ForkInboxEntry>(
  entries: readonly T[],
  id: string,
  known: T | null,
) {
  const byId = (wanted: string) => entries.find((entry) => forkInboxEntryId(entry) === wanted);
  const live = byId(id);
  const later = live || !known ? undefined : byId(forkInboxEntryId(known));
  const successor = live || later || !known ? undefined : forkInboxSuccessor(entries, known);
  const entry = live ?? later ?? successor ?? known;
  return {
    entry,
    /** It was asked anew with nothing the user wrote about it, so the page has to say so. */
    replaced: successor !== undefined && !successor.talk,
    remember: successor && !successor.talk ? known : entry,
  };
}

/** Whether a queue entry supports snoozing (reported items, drafts, secrets, and async questions). */
export function canSnoozeForkInboxEntry(entry: ForkInboxEntry): boolean {
  if (entry.reported) return entry.itemId !== undefined;
  if (entry.type === "draft" || entry.type === "secret") return true;
  if (entry.type === "question") return Boolean(entry.version);
  return false;
}

/** Whether a queue entry can be dismissed directly (everything except background waits). */
export function canDismissForkInboxEntry(entry: ForkInboxEntry): boolean {
  return entry.type !== "wait";
}

/** Whether a queue entry can spawn a handed-off user thread from the Inbox. */
export function canStartForkInboxThread(entry: ForkInboxEntry): boolean {
  if (entry.startedThreadId) return false;
  if (entry.type === "draft" || entry.type === "secret") return true;
  if (entry.type === "question") return entry.reported === true || Boolean(entry.version);
  return false;
}

/** Whether every machine was read, and which were not. Only then may the Inbox call itself clear. */
export interface ForkInboxReach {
  readonly pending: boolean;
  readonly unreached: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    /** When it last answered this app, when it has. */
    readonly reachedAt?: number | undefined;
  }[];
}

export function forkInboxReach(
  machines: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly answer: "answered" | "pending" | "failed";
    readonly reachedAt?: number | undefined;
  }[],
): ForkInboxReach {
  return {
    pending: machines.some(({ answer }) => answer === "pending"),
    unreached: machines
      .filter(({ answer }) => answer === "failed")
      .map(({ environmentId, label, reachedAt }) => ({
        environmentId,
        label,
        ...(reachedAt === undefined ? {} : { reachedAt }),
      })),
  };
}
