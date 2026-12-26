import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { forkBotItemDueMs, forkInboxReply } from "@t3tools/contracts/forkBots";
import type { ForkTodayRow } from "@t3tools/contracts/forkToday";

import {
  FORK_DAY_MINUTES,
  forkCalendarLanes,
  forkCalendarNow,
  forkDateOf,
} from "./forkCalendar.ts";
import { forkRangeLabel, forkTimeLabel, type ForkCalendarWords } from "./forkCalendarText.ts";
import type { ForkInboxSubject } from "./forkInboxActions.ts";
import type { ForkInboxView } from "./forkInboxAtoms.ts";
import { type ForkInboxEntry, forkInboxEntryId, forkInboxSection } from "./forkInboxList.ts";

export const TODAY_TABS = ["overview", "people", "projects", "slipping"] as const;
export type TodayTab = (typeof TODAY_TABS)[number];
export const isTodayTab = (value: unknown): value is TodayTab =>
  TODAY_TABS.some((tab) => tab === value);

export type TodaySource = ForkInboxSubject & { readonly botId: string };
export const forkTodayReply = (source: TodaySource, reply: string) =>
  forkInboxReply(source.title, reply);

export interface TodayLine {
  readonly id: string;
  readonly title: string;
  readonly why?: string | undefined;
  readonly project?: string | undefined;
  readonly entries: readonly ForkInboxEntry[];
  readonly done: boolean;
  readonly missing: number;
  readonly thread?:
    | { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }
    | undefined;
  readonly due?: string | undefined;
  readonly kind: "question" | "task" | "date" | "access" | "draft";
}

interface Section {
  readonly title: string;
  readonly kind: "priority" | "focus" | "list";
  readonly lines: readonly TodayLine[];
}

export interface TodayPage {
  readonly state: "ready" | "loading" | "unavailable" | "pending" | "empty";
  readonly date: string;
  readonly nowMinute: number;
  readonly headline: string;
  readonly summary?: string | undefined;
  readonly change?: string | undefined;
  readonly updated?: string | undefined;
  readonly source?: TodaySource | undefined;
  readonly sections: readonly Section[];
  readonly schedule: readonly {
    readonly title: string;
    readonly from: number;
    readonly to: number;
  }[];
  readonly upcoming: readonly {
    readonly weekday: string;
    readonly day: string;
    readonly title: string;
  }[];
}

type Issue = ForkTodayRow & { readonly environmentId: EnvironmentId };
// Today has no calendar IDs. Match each block to its own entry in the key.
const colors = ["#039be5", "#009688", "#9061d5", "#f09300", "#e67c73", "#4285f4"];

export function forkTodayAgenda({ schedule, nowMinute }: TodayPage, words: ForkCalendarWords) {
  if (!schedule.length) return null;
  const first = Math.max(0, schedule[0]!.from - 30);
  const last = Math.min(FORK_DAY_MINUTES, Math.max(...schedule.map((e) => e.to)) + 30);
  // Leave room for both ends of the scale, even in the narrow desktop rail.
  const step =
    [60, 120, 180, 240].find((span) => Math.ceil(last / span) - Math.floor(first / span) <= 5) ??
    360;
  const start = Math.floor(first / step) * step;
  const end = Math.ceil(last / step) * step;
  const percent = (minutes: number): `${number}%` => `${(100 * minutes) / (end - start)}%`;
  const events = forkCalendarLanes(schedule).map((event, index) => ({
    id: `${event.from}:${index}`,
    title: event.title,
    top: 4 + event.lane * 20,
    color: colors[index % colors.length]!,
    range: forkRangeLabel(event, words),
    current: event.from <= nowMinute && nowMinute < event.to,
    ended: event.to <= nowMinute,
    left: percent(event.from - start),
    width: percent(event.to - event.from),
  }));
  return {
    events,
    ticks: Array.from({ length: (end - start) / step + 1 }, (_, i) => {
      const at = start + i * step;
      return {
        at,
        label: forkTimeLabel(at, words),
        align: at === start ? "flex-start" : at === end ? "flex-end" : "center",
      } as const;
    }),
    now: nowMinute >= start && nowMinute < end ? percent(nowMinute - start) : null,
    height: Math.max(...events.map((event) => event.top)) + 20,
  };
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
function clock(value: number) {
  const hour = Math.floor(value / 60) % 24;
  const minute = value % 60;
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}

const dateLabel = (day: string) =>
  forkDateOf(day).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

function dueLabel(entries: readonly ForkInboxEntry[], day: string, zone: string) {
  const [due] = entries
    .flatMap((entry) => (entry.due ? [entry.due] : []))
    .sort((a, b) => forkBotItemDueMs(a) - forkBotItemDueMs(b));
  if (!due) return undefined;
  if (due.length === 10) return dateLabel(due);
  const local = forkCalendarNow(zone, Date.parse(due));
  return local.day === day ? clock(local.minutes) : dateLabel(local.day);
}

function icon(entry?: ForkInboxEntry): TodayLine["kind"] {
  if (entry?.type === "secret" || entry?.category === "access") return "access";
  if (entry?.type === "draft") return "draft";
  if (entry?.category === "date" || entry?.category === "task") return entry.category;
  return "question";
}

function sectionsFor(
  view: ForkInboxView,
  issue: Issue | undefined,
  tab: TodayTab,
  day: string,
  zone: string,
) {
  const groups = new Map<string, { kind: Section["kind"]; title: string; lines: TodayLine[] }>();
  const add = (title: string, line: TodayLine, kind: Section["kind"] = "list") => {
    const group = groups.get(title) ?? { title, kind, lines: [] };
    group.lines.push(line);
    groups.set(title, group);
  };
  const shown = new Set<ForkInboxEntry>();
  const overdue = (entry: ForkInboxEntry) =>
    !!entry.due && forkBotItemDueMs(entry.due) < view.nowMs;
  if (issue) {
    const { environmentId } = issue;
    const localKey = (threadId: ThreadId, key: string) =>
      forkInboxEntryId({ environmentId, threadId, key });
    const closed = new Set(issue.closed.map(({ threadId, key }) => localKey(threadId, key)));
    const lookup = new Map<string, ForkInboxEntry>();
    for (const entry of [...view.open, ...view.bots, ...view.waiting, ...view.snoozed]) {
      if (entry.environmentId !== environmentId) continue;
      lookup.set(forkInboxEntryId(entry), entry);
      if (entry.itemId) lookup.set(localKey(entry.threadId, entry.itemId), entry);
      if (entry.talk) lookup.set(localKey(entry.threadId, entry.talk.id), entry);
    }
    const asleep = new Set(view.snoozed);
    const order = ["priority", "focus", "clear", "slipping"];
    for (const insight of [...issue.lines].sort(
      (a, b) => order.indexOf(a.section) - order.indexOf(b.section),
    )) {
      const live = new Set<ForkInboxEntry>();
      let missing = 0;
      let hidden = 0;
      for (const link of insight.links) {
        const key = localKey(link.threadId, link.key);
        const entry = lookup.get(key);
        if (entry) {
          if (asleep.has(entry)) hidden++;
          else live.add(entry);
        } else if (!closed.has(key)) missing++;
      }
      if (hidden && !live.size) continue;
      const entries = [...live];
      const done = insight.links.length > 0 && !entries.length && !missing;
      const line: TodayLine = {
        id: insight.id,
        title: insight.title,
        why: insight.why,
        project: insight.project,
        kind: icon(entries[0]),
        entries,
        missing,
        done,
        due: dueLabel(entries, day, zone),
        thread: insight.threadId ? { environmentId, threadId: insight.threadId } : undefined,
      };
      if (tab === "people") {
        if (insight.person && !done) {
          add(insight.person, line);
          for (const entry of entries)
            if (!entry.waiting || entry.waiting.who === insight.person) shown.add(entry);
        }
      } else if (tab === "projects") {
        if (insight.project) add(insight.project, line);
      } else if (tab === "slipping") {
        if (!done && (insight.section === "slipping" || entries.some(overdue))) {
          add("Falling behind", line);
          for (const entry of entries) shown.add(entry);
        }
      } else {
        switch (insight.section) {
          case "priority":
            add("Can't wait", line, "priority");
            break;
          case "focus":
            add("Focus", line, "focus");
            break;
          case "clear":
            add("Get these off your plate", line);
            break;
          case "slipping":
            add("Falling behind", line);
            break;
        }
      }
    }
  }
  // Until a bot writes the day, show only facts the Inbox knows. A project is never guessed.
  for (const entry of view.open) {
    if (shown.has(entry)) continue;
    const title =
      tab === "people"
        ? entry.waiting?.who
        : tab === "slipping" && overdue(entry)
          ? "Falling behind"
          : !issue && tab === "overview" && forkInboxSection(entry, view.nowMs) === "today"
            ? "Due today or overdue"
            : undefined;
    if (title)
      add(title, {
        id: forkInboxEntryId(entry),
        title: entry.title,
        entries: [entry],
        due: dueLabel([entry], day, zone),
        kind: icon(entry),
        done: false,
        missing: 0,
      });
  }
  return [...groups.values()];
}

export function forkToday(view: ForkInboxView, tab: TodayTab): TodayPage {
  const issue = view.issues?.find(
    (item) => forkCalendarNow(item.timeZone, view.nowMs).day === item.day,
  );
  const zone = issue?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = forkCalendarNow(zone, view.nowMs);
  const sections = sectionsFor(view, issue, tab, now.day, zone);
  const date = forkDateOf(now.day).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  return {
    state: issue
      ? "ready"
      : view.reach.pending
        ? "loading"
        : view.reach.unreached.length
          ? "unavailable"
          : sections.length
            ? "pending"
            : "empty",
    date,
    nowMinute: now.minutes,
    headline: issue?.headline ?? "",
    summary: issue?.summary,
    change: issue?.change,
    updated: issue && clock(forkCalendarNow(zone, Date.parse(issue.at)).minutes),
    source: issue && {
      environmentId: issue.environmentId,
      threadId: issue.threadId,
      botId: issue.botId,
      key: `reply:today:${issue.day}`,
      // oxlint-disable-next-line t3code/no-untranslated-copy -- the reply header is sent to the publishing bot
      title: `Today, ${date}`,
    },
    sections,
    schedule: [...(issue?.schedule ?? [])]
      .sort((a, b) => a.start.localeCompare(b.start))
      .map(({ start, end, title }) => ({ title, from: minutes(start), to: minutes(end) })),
    upcoming: [...(issue?.upcoming ?? [])]
      .sort((a, b) => a.day.localeCompare(b.day))
      .map(({ day, title }) => ({
        weekday: forkDateOf(day).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
        day: String(Number(day.slice(-2))),
        title,
      })),
  };
}
