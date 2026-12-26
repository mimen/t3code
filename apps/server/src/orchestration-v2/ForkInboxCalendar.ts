import {
  blocksForkOffer,
  FORK_CALENDAR_DAYS,
  FORK_CALENDAR_STEP,
  type ForkCalendar,
  type ForkCalendarEvent,
  type ForkCalendarInput,
  type ForkOffered,
  type ForkTimeWindow,
  forkWallDay,
  forkWallMinutes,
} from "@t3tools/contracts/forkCalendar";
import type {
  OrchestrationV2Command,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import { MCP_APP_OUTPUT_KEY } from "@t3tools/shared/mcpApp";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

/**
 * Fork: the times a bot suggests for a meeting, on the user's own calendar. The bot passes what it
 * read. This checks it, puts it on one wall clock, and takes the times the user settled on, which
 * offers them to nobody: the bot then writes a message that the user sends.
 */

const TITLE_MAX = 120;
/** About three weeks of a full calendar. The opened item carries all of it to a phone. */
const CALENDAR_BYTES = 64 * 1024;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const DAY_MS = 86_400_000;

/** Near enough: a title and what surrounds it. */
const sizeOf = (events: readonly ForkCalendarEvent[]) =>
  events.reduce((sum, { title }) => sum + 110 + Buffer.byteLength(title), 0);

const isDay = (value: string) =>
  DAY.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  DateTime.formatIsoDateUtc(DateTime.makeUnsafe(value)) === value;
const dayAfter = (day: string) =>
  DateTime.formatIsoDateUtc(DateTime.add(DateTime.makeUnsafe(day), { days: 1 }));

/** The wall time in the calendar's zone. A time without an offset already is one. */
function wallOf(value: string, timeZone: DateTime.TimeZone) {
  const offset = TIME.exec(value);
  if (!offset || !isDay(value.slice(0, 10)) || Number.isNaN(Date.parse(value))) return undefined;
  if (!offset[1]) return value.slice(0, 16);
  return DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(value, { timeZone })).slice(0, 16);
}

/** A day, also from a date-time. One that ends a range at midnight leaves its own day out. */
function dayOf(value: string, timeZone: DateTime.TimeZone, ends = false) {
  if (isDay(value)) return value;
  const wall = wallOf(value, timeZone);
  if (!wall) return undefined;
  return ends && wall.endsWith("T00:00")
    ? DateTime.formatIsoDateUtc(DateTime.add(DateTime.makeUnsafe(forkWallDay(wall)), { days: -1 }))
    : forkWallDay(wall);
}

/** A window that runs to midnight ends at 24:00 of its own day. */
const endOf = (start: string, end: string) =>
  end.endsWith("T00:00") && forkWallDay(end) === dayAfter(forkWallDay(start))
    ? `${forkWallDay(start)}T24:00`
    : end;

const instantOf = (wall: string, timeZone: DateTime.TimeZone) => {
  const midnight = wall.endsWith("T24:00");
  const local = midnight ? `${dayAfter(forkWallDay(wall))}T00:00` : wall;
  return DateTime.makeZonedUnsafe(local, { timeZone, adjustForTimeZone: true });
};

const clock = (minutes: number) => {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  return {
    text: `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""}`,
    half: hour < 12 ? "AM" : "PM",
  };
};
/** "Tue, Dec 29, 2 to 5 PM", for its bot and for apps that only show options. */
export function offerLabel({ start, end }: ForkTimeWindow) {
  const day = DateTime.formatUtc(DateTime.makeUnsafe(forkWallDay(start)), {
    locale: "en-US",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const [from, to] = [clock(forkWallMinutes(start)), clock(forkWallMinutes(end))];
  return `${day}, ${from.text}${from.half === to.half ? "" : ` ${from.half}`} to ${to.text} ${to.half}`;
}

const overlaps = (a: ForkTimeWindow, b: ForkTimeWindow) => a.start < b.end && b.start < a.end;
/** Events can run past midnight. Offers never do, so plain text order compares them. */
const clashes = (window: ForkTimeWindow, events: readonly ForkCalendarEvent[]) =>
  events.find((event) => blocksForkOffer(event) && overlaps(window, event));

const isValidWallTime = (value: string, allowMidnight: boolean) => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match || !isDay(match[1]!)) return false;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  return minute <= 59 && (hour <= 23 || (allowMidnight && hour === 24 && minute === 0));
};

/** Why a window cannot be offered, or undefined. */
function windowProblem(
  { start, end }: ForkTimeWindow,
  calendar: Pick<ForkCalendar, "from" | "to" | "minutes">,
) {
  if (!isValidWallTime(start, false) || !isValidWallTime(end, true))
    return "starts and ends on a quarter hour";
  const day = forkWallDay(start);
  if (day !== forkWallDay(end)) return "stays inside one day";
  if (day < calendar.from || day > calendar.to) return "falls on a day from `from` to `to`";
  if (forkWallMinutes(start) % FORK_CALENDAR_STEP || forkWallMinutes(end) % FORK_CALENDAR_STEP)
    return "starts and ends on a quarter hour";
  if (
    forkWallMinutes(end) > 24 * 60 ||
    forkWallMinutes(end) - forkWallMinutes(start) < calendar.minutes
  )
    return `is at least the ${calendar.minutes} minutes of the meeting`;
  return undefined;
}

export const readCalendar = Effect.fn("ForkInboxCalendar.read")(function* (
  input: ForkCalendarInput,
  nowMs: number,
) {
  const timeZone = Option.getOrUndefined(DateTime.zoneMakeNamed(input.timeZone));
  if (!timeZone) return yield* Effect.fail("calendar.timeZone is not an IANA time zone.");
  const readMs = Date.parse(input.readAt);
  if (Number.isNaN(readMs) || !/(?:Z|[+-]\d{2}:?\d{2})$/.test(input.readAt))
    return yield* Effect.fail("calendar.readAt is the date-time you read it, with its offset.");
  const { minutes } = input;
  const from = dayOf(input.from, timeZone);
  const to = dayOf(input.to, timeZone, true);
  if (!from || !to || to < from)
    return yield* Effect.fail("calendar.from and calendar.to are dates, like 2026-12-28.");
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS >= FORK_CALENDAR_DAYS)
    return yield* Effect.fail(`A calendar covers at most ${FORK_CALENDAR_DAYS} days.`);

  const events: ForkCalendarEvent[] = [];
  for (const [index, event] of input.events.entries()) {
    const allDay = DAY.test(event.start);
    let start = allDay ? event.start : wallOf(event.start, timeZone);
    let end = allDay ? event.end : wallOf(event.end, timeZone);
    const ordered = allDay
      ? start !== undefined && end !== undefined && end >= start
      : !Number.isNaN(Date.parse(event.start)) &&
        !Number.isNaN(Date.parse(event.end)) &&
        Date.parse(event.end) >= Date.parse(event.start);
    // The message says which one, never what it is called: a refusal can end up in a log.
    if (!start || !end || (allDay && (!isDay(start) || !isDay(end))) || !ordered)
      return yield* Effect.fail(
        `calendar.events[${index}] needs a start and an end, both date-times or both dates.`,
      );
    // A DST fall-back event has end <= start in wall clock; block the full repeated hour.
    if (!allDay && end <= start && Date.parse(event.end) > Date.parse(event.start)) {
      const earlyHour = Math.min(Number(start.slice(11, 13)), Number(end.slice(11, 13)));
      const lateHour = Math.min(
        24,
        Math.max(Number(start.slice(11, 13)), Number(end.slice(11, 13))) + 1,
      );
      const day = forkWallDay(start);
      start = `${day}T${String(earlyHour).padStart(2, "0")}:00`;
      end = `${day}T${String(lateHour).padStart(2, "0")}:00`;
    }
    // An all-day event of one day is sometimes given its own day as its end.
    const until = allDay && end === start ? dayAfter(start) : end;
    if (forkWallDay(start) > to || forkWallDay(until) < from || (allDay && until <= from)) continue;
    const color = event.color?.trim().toLowerCase();
    events.push({
      title: event.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX),
      start,
      end: until,
      ...(color && COLOR.test(color) ? { color } : {}),
      ...(event.answered === false ? { answered: false } : {}),
      ...(event.busy === undefined ? {} : { busy: event.busy }),
    });
  }

  const offers: ForkCalendar["offers"][number][] = [];
  let best = false;
  for (const [index, offer] of input.offers.entries()) {
    const start = wallOf(offer.start, timeZone);
    const wallEnd = wallOf(offer.end, timeZone);
    const name = `calendar.offers[${index}]`;
    if (!start || !wallEnd) return yield* Effect.fail(`${name} needs a start and an end.`);
    const window = { start, end: endOf(start, wallEnd) };
    if (offer.gone) {
      // It is only crossed out, so it may lie over what took it, but still inside a day drawn here.
      if (forkWallDay(window.end) !== forkWallDay(start) || start < from || forkWallDay(start) > to)
        return yield* Effect.fail(`${name} has to fall inside one of the days covered.`);
      offers.push({ ...window, gone: true });
      continue;
    }
    const problem = windowProblem(window, { from, to, minutes });
    if (problem) return yield* Effect.fail(`Every offer ${problem}. ${name} does not.`);
    if (DateTime.toEpochMillis(instantOf(start, timeZone)) <= nowMs)
      return yield* Effect.fail(`${name} has already started. Offer later times.`);
    const clash = clashes(window, events);
    if (clash)
      return yield* Effect.fail(
        `${name} is over calendar.events[${events.indexOf(clash)}], ${clash.start} to ${clash.end}, which is ${clash.answered === false ? "an invite not answered yet" : "busy"}. Offer free time only. The user can add such a time, you cannot.`,
      );
    if (offers.some((other) => !other.gone && overlaps(other, window)))
      return yield* Effect.fail(`${name} overlaps another offer. Join them into one.`);
    offers.push({ ...window, ...(offer.best && !best ? { best: true } : {}) });
    best ||= offer.best === true;
  }
  if (!offers.some(({ gone }) => !gone))
    return yield* Effect.fail("Suggest at least one time that still works.");
  const calendar: ForkCalendar = {
    minutes,
    timeZone: input.timeZone,
    readAt: DateTime.formatIso(DateTime.makeUnsafe(readMs)),
    from,
    to,
    events,
    offers: offers.toSorted((a, b) => a.start.localeCompare(b.start)),
  };
  if (sizeOf(events) > CALENDAR_BYTES)
    return yield* Effect.fail("That is too much calendar. Cover fewer days.");
  return calendar;
});

/** What an app without the calendar shows and answers with, and what the bot reads back later. */
export const calendarOptions = ({ offers }: ForkCalendar) =>
  offers
    .filter(({ gone }) => !gone)
    .map((offer) => ({
      label: offerLabel(offer),
      description: offer.best ? "The best of these" : "Free on your calendar",
    }));

const isoOf = (wall: string, timeZone: DateTime.TimeZone) =>
  DateTime.formatIsoOffset(instantOf(wall, timeZone)).replace(/:00\.000/, "");

function offeredLines({ windows, timeZone: name }: ForkOffered) {
  const timeZone = DateTime.zoneMakeNamedUnsafe(name);
  return windows.map(
    (window) =>
      `- ${offerLabel(window)} · ${isoOf(window.start, timeZone)} to ${isoOf(window.end, timeZone)}`,
  );
}

type Respond = Extract<OrchestrationV2Command, { type: "runtime-request.respond" }>;

/** The times an answer carries, checked against the item it answers, or undefined for any other. */
export const readOffer = Effect.fn("ForkInboxCalendar.readOffer")(function* (
  { forkOffer: offer, createdBy, decision }: Respond,
  item: OrchestrationV2TurnItem | null | undefined,
) {
  if (!offer) return undefined;
  if (createdBy !== "user" || decision !== undefined)
    return yield* Effect.fail("Only the user can pick the times to offer.");
  const question = item?.type === "user_input_request" ? item.questions[0] : undefined;
  const calendar = question?.forkCalendar;
  if (!question || !calendar) return yield* Effect.fail("This request does not take times.");
  if (question.forkRevision !== offer.revision)
    return yield* Effect.fail("The times changed. Look at the current ones and send those.");
  const windows = offer.windows.toSorted((a, b) => a.start.localeCompare(b.start));
  for (const [index, window] of windows.entries()) {
    const problem = windowProblem(window, calendar);
    if (problem) return yield* Effect.fail(`Every offered time ${problem}.`);
    if (index > 0 && overlaps(windows[index - 1]!, window))
      return yield* Effect.fail("Two of the offered times overlap.");
  }
  const offered: ForkOffered = { timeZone: calendar.timeZone, windows };
  const over = windows.filter((window) => clashes(window, calendar.events)).map(offerLabel);
  const text = [
    `Offer ${windows.length === 1 ? "this time" : `these ${windows.length} times`} (${calendar.timeZone}, ${calendar.minutes} min):`,
    ...offeredLines(offered),
    ...(over.length ? [`Over something on the calendar, on purpose: ${over.join("; ")}.`] : []),
    `Nothing was sent. Write the message now, with requestId ${item!.type === "user_input_request" ? item!.requestId : ""} on t3_comma_draft so it takes this item's place.`,
  ].join("\n");
  return { offered, answers: { [question.id]: text } };
});

/** The times as the user changed them, for a bot that is about to rewrite them. */
export function changedTimes(
  question: OrchestrationV2UserInputQuestion | undefined,
  windows: readonly ForkTimeWindow[] | undefined,
) {
  const calendar = question?.forkCalendar;
  if (!calendar || !windows) return "";
  const kept = windows.filter((window) => !windowProblem(window, calendar));
  return `\n\n[T3 Code: the user changed the times on the calendar. Start from these:]\n${
    kept.length ? kept.map(offerLabel).join("\n") : "None. They removed every one."
  }`;
}

/** An older wording stays readable. The calendar it was asked on is of no use any more. */
export function withoutCalendar<Q extends OrchestrationV2UserInputQuestion>(question: Q): Q {
  if (!question.forkCalendar) return question;
  const { forkCalendar: _calendar, ...rest } = question;
  return rest as Q;
}

/** Threads carry the wording and the options. Only the opened Inbox item carries the calendar. */
export function withoutItemCalendar(item: OrchestrationV2TurnItem): OrchestrationV2TurnItem {
  return item.type === "user_input_request" && item.questions.some((q) => q.forkCalendar)
    ? { ...item, questions: item.questions.map(withoutCalendar) }
    : item;
}

const HIDDEN = "[calendar left out]";
const JSON_CALL = /^(?=[\s\S]*"calendar")(?=[\s\S]*"offers")/;
const CODE_CALL =
  /^(?=[\s\S]*t3_(?:ask_user|update_request))(?=[\s\S]*\bcalendar\b)(?=[\s\S]*\boffers\b)/;
/**
 * A tool call or provider event without the calendar in it. Its events are the user's private
 * plans, and neither the thread's record of the call nor a log has any use for them.
 */
export function withoutCalendarInput(value: unknown, depth = 0): unknown {
  if (depth > 16) return value;
  if (typeof value === "string")
    // Arguments can also arrive as text, whole or cut off: as JSON, or in the code that calls the tool.
    return JSON_CALL.test(value) || CODE_CALL.test(value) ? HIDDEN : value;
  if (Array.isArray(value)) {
    const next = value.map((entry) => withoutCalendarInput(entry, depth + 1));
    return next.some((entry, index) => entry !== value[index]) ? next : value;
  }
  if (!Predicate.isObject(value)) return value;
  let changed = false;
  const entries = Object.entries(value).map(([key, entry]) => {
    const next =
      key === "calendar" && Predicate.isObject(entry) && "events" in entry && "offers" in entry
        ? { ...entry, events: HIDDEN }
        : withoutCalendarInput(entry, depth + 1);
    changed ||= next !== entry;
    return [key, next] as const;
  });
  return changed ? Object.fromEntries(entries) : value;
}

/** A turn item as the thread stores it. An MCP app's frame receives its call's exact arguments. */
export function withoutStoredCalendar(item: OrchestrationV2TurnItem): OrchestrationV2TurnItem {
  if (item.type !== "dynamic_tool" || Predicate.hasProperty(item.output, MCP_APP_OUTPUT_KEY))
    return item;
  const input = withoutCalendarInput(item.input);
  return input === item.input ? item : { ...item, input };
}
