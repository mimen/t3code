// oxlint-disable effecttsgo/global-date -- Wall times are named as UTC dates, which no time zone moves.

import {
  type ForkOffered,
  type ForkTimeWindow,
  forkWallDay,
  forkWallMinutes,
} from "@t3tools/contracts/forkCalendar";
import { msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  FORK_DAY_MINUTES,
  forkCalendarNow,
  forkDateOf,
  forkPageOf,
  type ForkWindows,
} from "./forkCalendar.ts";

/** Fork: what the calendar in a request for meeting times says, the same on every client. */

export interface ForkCalendarWords {
  readonly locale: string | undefined;
  readonly hour12: boolean;
  readonly m: M;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
  const key = `${locale ?? ""}${JSON.stringify(options)}`;
  const known = formatters.get(key);
  if (known) return known;
  const made = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  formatters.set(key, made);
  return made;
}

const times = new Map<string, string>();
/** "2 PM", "2:30 PM", "14:30". Hundreds are on screen at once, so each is worked out once. */
export function forkTimeLabel(minutes: number, { locale, hour12 }: ForkCalendarWords): string {
  const at = minutes % FORK_DAY_MINUTES;
  const key = `${locale ?? ""}|${hour12}|${at}`;
  const known = times.get(key);
  if (known) return known;
  const made = formatter(locale, {
    hour: hour12 ? "numeric" : "2-digit",
    ...(hour12 && at % 60 === 0 ? {} : { minute: "2-digit" }),
    ...(hour12 ? { hour12: true } : { hourCycle: "h23" }),
  })
    .format(new Date(at * 60_000))
    .replace(/[\u00a0\u202f]/g, " ");
  times.set(key, made);
  return made;
}

const HALF = / ?[AP]M$/i;
/** "2 to 5:30 PM", "11 AM to 1 PM". */
export function forkRangeLabel(
  { from, to }: { readonly from: number; readonly to: number },
  words: ForkCalendarWords,
) {
  const [start, end] = [forkTimeLabel(from, words), forkTimeLabel(to, words)];
  const same = HALF.exec(start)?.[0] === HALF.exec(end)?.[0];
  return words.m(msg`${{ start: same ? start.replace(HALF, "") : start }} to ${{ end }}`);
}

export const forkWindowRange = (window: ForkTimeWindow, words: ForkCalendarWords) =>
  forkRangeLabel({ from: forkWallMinutes(window.start), to: forkWallMinutes(window.end) }, words);

export const forkWeekdayLabel = (day: string, locale: string | undefined) =>
  formatter(locale, { weekday: "short" }).format(forkDateOf(day));
export const forkDateNumber = (day: string) => Number(day.slice(8));
export const forkLongDay = (day: string, locale: string | undefined) =>
  formatter(locale, { weekday: "long", month: "long", day: "numeric" }).format(forkDateOf(day));

/** "Tuesday, December 29, 2 to 5 PM": a time on its own, as a screen reader says it. */
export const forkWindowLabel = (window: ForkTimeWindow, words: ForkCalendarWords) =>
  `${forkLongDay(forkWallDay(window.start), words.locale)}, ${forkWindowRange(window, words)}`;

/** "December 28 to January 3", "January 4 to 10". */
export function forkDaysLabel(
  days: readonly string[],
  { locale, m }: Pick<ForkCalendarWords, "locale" | "m">,
  month: "long" | "short" = "long",
) {
  const [first, last] = [days[0]!, days.at(-1)!];
  const name = formatter(locale, { month, day: "numeric" });
  const start = name.format(forkDateOf(first));
  // Only where the month comes first can the second one be left out.
  const drops = first.slice(0, 7) === last.slice(0, 7) && !/^\d/.test(start);
  const end = drops ? String(forkDateNumber(last)) : name.format(forkDateOf(last));
  return first === last ? start : m(msg`${{ start }} to ${{ end }}`);
}

export const forkDraftMessageLabel = msg("Draft message");

/** Times on other days than the ones on screen, and the way to the nearest of them. */
export function forkTimesElsewhere(
  pages: readonly (readonly string[])[],
  page: number,
  windows: ForkWindows,
  words: Pick<ForkCalendarWords, "locale" | "m">,
): { readonly page: number; readonly label: string; readonly way: "back" | "on" } | null {
  const shown = new Set(pages[page]);
  const hidden = windows.map(({ start }) => forkWallDay(start)).filter((day) => !shown.has(day));
  if (hidden.length === 0) return null;
  const last = pages[page]?.at(-1) ?? "";
  const day = hidden.find((other) => other > last) ?? hidden.at(-1)!;
  const target = forkPageOf(pages, day);
  const there = hidden.filter((other) => pages[target]!.includes(other));
  const size = pages[page]?.length ?? 7;
  const place =
    size < 7 && new Set(there).size === 1
      ? `${forkWeekdayLabel(day, words.locale)} ${forkDateNumber(day)}`
      : forkDaysLabel(pages[target]!, words, "short");
  const { m } = words;
  return {
    page: target,
    way: target > page ? "on" : "back",
    label:
      size < 7 && new Set(there).size === 1
        ? m(msg`${{ count: there.length }} more on ${{ day: place }}`)
        : m(msg`${{ count: there.length }} more in ${{ days: place }}`),
  };
}

/** The zone to name, when these are not the hours of the device they are read on. */
export function forkForeignZone(timeZone: string, day: string, locale: string | undefined) {
  const at = forkDateOf(day);
  const nameIn = (zone?: string) =>
    new Intl.DateTimeFormat(locale, {
      timeZoneName: "short",
      ...(zone ? { timeZone: zone } : {}),
    })
      .formatToParts(at)
      .find(({ type }) => type === "timeZoneName")?.value;
  try {
    const there = forkCalendarNow(timeZone, at.getTime());
    const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000);
    const here = local.toISOString();
    return there.day === forkWallDay(here) && there.minutes === forkWallMinutes(here)
      ? null
      : (nameIn(timeZone) ?? timeZone);
  } catch {
    return null;
  }
}

/** The times that were offered, for a closed request. */
export const forkOfferedLabels = ({ windows }: ForkOffered, words: ForkCalendarWords) =>
  windows.map((window) => {
    const day = formatter(words.locale, { weekday: "short", month: "short", day: "numeric" });
    return `${day.format(forkDateOf(forkWallDay(window.start)))}, ${forkWindowRange(window, words)}`;
  });
