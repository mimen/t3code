// oxlint-disable effecttsgo/global-date -- Wall times are named and stepped as UTC dates, which no time zone moves.

import {
  blocksForkOffer,
  FORK_CALENDAR_STEP,
  FORK_OFFERS_MAX,
  type ForkCalendar,
  type ForkCalendarEvent,
  type ForkTimeWindow,
  forkWallDay,
  forkWallMinutes,
  isForkAllDay,
} from "@t3tools/contracts/forkCalendar";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

/**
 * Fork: the calendar in a request for meeting times. What lies where on it, and what the user can do
 * to the times. Every client draws this and decides nothing itself.
 */

export const FORK_DAY_MINUTES = 24 * 60;
const DAY_MS = 86_400_000;

export const forkDateOf = (day: string) => new Date(`${day}T00:00:00Z`);
export const forkDayPlus = (day: string, days: number) =>
  new Date(forkDateOf(day).getTime() + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((forkDateOf(to).getTime() - forkDateOf(from).getTime()) / DAY_MS);
const wallOf = (day: string, minutes: number) =>
  `${day}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export const isForkWeekend = (day: string) => forkDateOf(day).getUTCDay() % 6 === 0;
export const isForkDayCovered = (calendar: Pick<ForkCalendar, "from" | "to">, day: string) =>
  day >= calendar.from && day <= calendar.to;

/** Where the days a screen can show begin. A week starts on Monday, fewer days on the first one read. */
export function forkCalendarPages(
  calendar: Pick<ForkCalendar, "from" | "to">,
  size: number,
): readonly (readonly string[])[] {
  const first =
    size === 7
      ? forkDayPlus(calendar.from, -((forkDateOf(calendar.from).getUTCDay() + 6) % 7))
      : calendar.from;
  const count = Math.max(1, Math.ceil((daysBetween(first, calendar.to) + 1) / size));
  return Array.from({ length: count }, (_, page) => {
    const start = forkDayPlus(first, page * size);
    // The last days fill their page with the ones before them, rather than with days never read.
    const held =
      size !== 7 && page === count - 1 && page > 0 ? forkDayPlus(calendar.to, 1 - size) : start;
    return Array.from({ length: size }, (_, index) => forkDayPlus(held, index));
  });
}

/** The page a day begins, or else the one it is on: the last page repeats days of the one before. */
export const forkPageOf = (pages: readonly (readonly string[])[], day: string) => {
  const begun = pages.findIndex(([first]) => first === day);
  return begun >= 0
    ? begun
    : Math.max(
        0,
        pages.findIndex((days) => days.includes(day)),
      );
};

/** The day to open on: the one with the best time, or else the first time. */
export function forkFirstDay(calendar: Pick<ForkCalendar, "offers" | "from">) {
  const open = calendar.offers.filter(({ gone }) => !gone);
  const shown = open.find(({ best }) => best) ?? open[0];
  return shown ? forkWallDay(shown.start) : calendar.from;
}

export interface ForkPlaced {
  readonly from: number;
  readonly to: number;
  /** Side by side with what overlaps it: its place, out of how many. */
  readonly lane: number;
  readonly lanes: number;
}
export interface ForkPlacedEvent extends ForkPlaced {
  readonly type: "event";
  readonly event: ForkCalendarEvent;
}
export interface ForkPlacedOffer extends ForkPlaced {
  readonly type: "offer";
  readonly window: ForkTimeWindow;
}

/** A whole day or longer, which goes above the hours as Google does it. */
const isLong = (event: ForkCalendarEvent) =>
  isForkAllDay(event) ||
  daysBetween(forkWallDay(event.start), forkWallDay(event.end)) * FORK_DAY_MINUTES +
    forkWallMinutes(event.end) -
    forkWallMinutes(event.start) >=
    FORK_DAY_MINUTES;

/** The least height a thing keeps when working out what overlaps, so two short ones do not touch. */
const LEAST = 15;

/** One day's events and offered times, with what overlaps set side by side. */
export function forkCalendarDay(
  day: string,
  events: readonly ForkCalendarEvent[],
  windows: readonly ForkTimeWindow[],
): readonly (ForkPlacedEvent | ForkPlacedOffer)[] {
  const next = forkDayPlus(day, 1);
  const things = [
    ...events.flatMap((event) =>
      !isLong(event) && event.start < next && (event.end > day + "T00:00" || event.start >= day)
        ? [
            {
              type: "event" as const,
              event,
              from: forkWallDay(event.start) < day ? 0 : forkWallMinutes(event.start),
              to: forkWallDay(event.end) > day ? FORK_DAY_MINUTES : forkWallMinutes(event.end),
            },
          ]
        : [],
    ),
    ...windows.flatMap((window) =>
      forkWallDay(window.start) === day
        ? [
            {
              type: "offer" as const,
              window,
              from: forkWallMinutes(window.start),
              to: forkWallMinutes(window.end),
            },
          ]
        : [],
    ),
  ].sort((a, b) => a.from - b.from || b.to - a.to || a.type.localeCompare(b.type));
  return forkCalendarLanes(things);
}

/** Pack spans in start order. The week uses columns and Today's time strip uses rows. */
export function forkCalendarLanes<T extends { from: number; to: number }>(things: readonly T[]) {
  const placed: (T & ForkPlaced)[] = [];
  let cluster: { thing: T; lane: number }[] = [];
  let ends: number[] = [];
  const close = () => {
    const lanes = ends.length;
    for (const { thing, lane } of cluster) placed.push({ ...thing, lane, lanes });
    cluster = [];
    ends = [];
  };
  for (const thing of things) {
    if (cluster.length > 0 && ends.every((end) => end <= thing.from)) close();
    const free = ends.findIndex((end) => end <= thing.from);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = Math.max(thing.to, thing.from + LEAST);
    cluster.push({ thing, lane });
  }
  close();
  return placed;
}

export interface ForkAllDay {
  readonly event: ForkCalendarEvent;
  /** Columns, from 0, both included. */
  readonly from: number;
  readonly to: number;
  readonly row: number;
  /** It began before these days, or runs on after them. */
  readonly before: boolean;
  readonly after: boolean;
}

export function forkAllDay(
  days: readonly string[],
  events: readonly ForkCalendarEvent[],
): readonly ForkAllDay[] {
  const [first, last] = [days[0]!, days.at(-1)!];
  const rows: number[] = [];
  return events
    .filter(isLong)
    .map((event) => ({
      event,
      start: forkWallDay(event.start),
      // An end at midnight, as every all-day one is, leaves its day out.
      end:
        isForkAllDay(event) || forkWallMinutes(event.end) === 0
          ? forkDayPlus(forkWallDay(event.end), -1)
          : forkWallDay(event.end),
    }))
    .filter(({ start, end }) => start <= last && end >= first)
    .sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end))
    .map(({ event, start, end }) => {
      const from = Math.max(0, daysBetween(first, start));
      const to = Math.min(days.length - 1, daysBetween(first, end));
      const free = rows.findIndex((until) => until < from);
      const row = free < 0 ? rows.length : free;
      rows[row] = to;
      return { event, from, to, row, before: start < first, after: end > last };
    });
}

/** The times someone can pick inside a window: one for each meeting that fits. */
export function forkSlots(
  { from, to }: Pick<ForkPlaced, "from" | "to">,
  minutes: number,
  /** The least a tile can be tall, in minutes. A 15 minute meeting names every other start. */
  least = 0,
): readonly { readonly from: number; readonly to: number }[] {
  const step = minutes * Math.max(1, Math.ceil(least / minutes));
  const slots: { from: number; to: number }[] = [];
  for (let at = from; at + minutes <= to; at += step)
    slots.push({ from: at, to: Math.min(at + step, to) });
  return slots;
}

export type ForkWindows = readonly ForkTimeWindow[];

export const forkOfferedWindows = (calendar: Pick<ForkCalendar, "offers">): ForkWindows =>
  calendar.offers.filter(({ gone }) => !gone).map(({ start, end }) => ({ start, end }));

export const sameForkWindow = (a: ForkTimeWindow, b: ForkTimeWindow) =>
  a.start === b.start && a.end === b.end;
export const sameForkWindows = (a: ForkWindows, b: ForkWindows) =>
  a.length === b.length && a.every((window, index) => sameForkWindow(window, b[index]!));

const overlap = (a: ForkTimeWindow, b: ForkTimeWindow) => a.start < b.end && b.start < a.end;

const forkSnap = (minutes: number) => Math.round(minutes / FORK_CALENDAR_STEP) * FORK_CALENDAR_STEP;
const least = (minutes: number) => Math.ceil(minutes / FORK_CALENDAR_STEP) * FORK_CALENDAR_STEP;

/**
 * A window drawn from one point to another, either way, or moved with `hold: "length"`. It snaps to
 * quarter hours, stays in its day and is never shorter than the meeting.
 */
export function forkWindow(
  day: string,
  a: number,
  b: number,
  minutes: number,
  hold: "start" | "end" | "length" = "start",
): ForkTimeWindow {
  let [from, to] = [forkSnap(Math.min(a, b)), forkSnap(Math.max(a, b))];
  if (hold === "length") {
    const length = Math.min(Math.max(to - from, least(minutes)), FORK_DAY_MINUTES);
    from = Math.min(Math.max(0, from), FORK_DAY_MINUTES - length);
    return { start: wallOf(day, from), end: wallOf(day, from + length) };
  }
  from = Math.max(0, from);
  to = Math.min(FORK_DAY_MINUTES, to);
  if (to - from < least(minutes)) {
    if (hold === "end") from = Math.max(0, to - least(minutes));
    to = Math.min(FORK_DAY_MINUTES, from + least(minutes));
    from = Math.min(from, to - least(minutes));
  }
  return { start: wallOf(day, from), end: wallOf(day, to) };
}

/** Puts a window in place of another, or adds or removes one. Two that overlap become one. */
export function placeForkWindow(
  windows: ForkWindows,
  previous: ForkTimeWindow | null,
  next: ForkTimeWindow | null,
): ForkWindows {
  const others = windows.filter((window) => !previous || !sameForkWindow(window, previous));
  if (!next) return others;
  let joined = next;
  const apart = others.filter((window) => {
    if (!overlap(window, joined)) return true;
    joined = {
      start: window.start < joined.start ? window.start : joined.start,
      end: window.end > joined.end ? window.end : joined.end,
    };
    return false;
  });
  // Joining one can reach another that was already passed over.
  if (apart.some((window) => overlap(window, joined))) return placeForkWindow(apart, null, joined);
  if (apart.length >= FORK_OFFERS_MAX) return windows;
  return [...apart, joined].sort((a, b) => a.start.localeCompare(b.start));
}

/** Another day for a window, inside the days that were read. */
function moveForkWindow(
  calendar: Pick<ForkCalendar, "from" | "to">,
  window: ForkTimeWindow,
  days: number,
): ForkTimeWindow {
  const day = forkDayPlus(forkWallDay(window.start), days);
  return isForkDayCovered(calendar, day)
    ? { start: day + window.start.slice(10), end: day + window.end.slice(10) }
    : window;
}

/** The steps a key or a screen reader takes. */
export function nudgeForkWindow(
  calendar: Pick<ForkCalendar, "from" | "to" | "minutes">,
  window: ForkTimeWindow,
  step: "earlier" | "later" | "longer" | "shorter" | "previousDay" | "nextDay",
): ForkTimeWindow {
  if (step === "previousDay") return moveForkWindow(calendar, window, -1);
  if (step === "nextDay") return moveForkWindow(calendar, window, 1);
  const day = forkWallDay(window.start);
  const [from, to] = [forkWallMinutes(window.start), forkWallMinutes(window.end)];
  const by = step === "earlier" || step === "shorter" ? -FORK_CALENDAR_STEP : FORK_CALENDAR_STEP;
  return step === "earlier" || step === "later"
    ? forkWindow(day, from + by, to + by, calendar.minutes, "length")
    : forkWindow(day, from, Math.max(from, to + by), calendar.minutes);
}

/** What a time lies over, for the mark on it. Only the user puts one there. */
export const forkWindowClash = (window: ForkTimeWindow, events: readonly ForkCalendarEvent[]) =>
  events.find((event) => blocksForkOffer(event) && overlap(window, event));

/** The first free time for a meeting on these days, for someone who adds one without pointing. */
export function forkFreeWindow(
  calendar: ForkCalendar,
  windows: ForkWindows,
  days: readonly string[],
  now: { readonly day: string; readonly minutes: number },
): ForkTimeWindow | null {
  const length = Math.max(60, least(calendar.minutes));
  for (const day of days) {
    if (!isForkDayCovered(calendar, day) || day < now.day) continue;
    for (let at = 9 * 60; at + length <= 21 * 60; at += 30) {
      if (day === now.day && at <= now.minutes) continue;
      const window = forkWindow(day, at, at + length, calendar.minutes);
      if (
        !windows.some((other) => overlap(other, window)) &&
        !forkWindowClash(window, calendar.events)
      )
        return window;
    }
  }
  return null;
}

/** The window the bot thinks is best, wherever the user moved its edges to. */
export function forkBestWindow(calendar: Pick<ForkCalendar, "offers">, windows: ForkWindows) {
  const best = calendar.offers.find((offer) => offer.best && !offer.gone);
  return best && windows.find((window) => overlap(window, best));
}

export function forkCalendarNow(timeZone: string, nowMs: number) {
  const zone = Option.getOrElse(DateTime.zoneMakeNamed(timeZone), DateTime.zoneMakeLocal);
  const wall = DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(nowMs, { timeZone: zone }));
  return { day: forkWallDay(wall), minutes: forkWallMinutes(wall) };
}

const OLD_MS = 6 * 60 * 60 * 1_000;
/** Something may have landed on the calendar since, so the page says when it was read. */
export const isForkCalendarOld = (calendar: Pick<ForkCalendar, "readAt">, nowMs: number) =>
  nowMs - Date.parse(calendar.readAt) > OLD_MS;

/**
 * The hour to scroll to: a morning, unless a time is offered before it, or so late that the first
 * one would start out of sight.
 */
export function forkFirstHour(days: readonly string[], windows: ForkWindows, visible: number) {
  const [first] = windows
    .filter(({ start }) => days.includes(forkWallDay(start)))
    .map(({ start, end }) => ({
      from: forkWallMinutes(start) / 60,
      to: forkWallMinutes(end) / 60,
    }))
    .sort((a, b) => a.from - b.from);
  if (!first) return 8.75;
  const above = Math.floor(first.from) - 1.25;
  return Math.max(0, Math.min(above, Math.max(8.75, first.to + 0.25 - visible)));
}
