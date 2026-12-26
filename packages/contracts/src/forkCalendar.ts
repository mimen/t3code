import * as Schema from "effect/Schema";

import { IsoDateTime, PositiveInt } from "./baseSchemas.ts";

/**
 * Fork: a week of the user's calendar and the times a bot suggests offering, inside one Inbox item.
 * T3 reads no calendar. The bot passes what it read, and the server turns every time into the wall
 * clock of `timeZone`, so no client converts one. Titles are private: the calendar travels only with
 * the opened item, never with a list, a thread, a search index or a log.
 */

/** The most times one message offers, which is also the most options a question has. */
export const FORK_OFFERS_MAX = 12;
export const FORK_CALENDAR_STEP = 15;
/** Weeks past this are not something a person picks from by eye. */
export const FORK_CALENDAR_DAYS = 35;
const EVENTS_MAX = 300;

export const ForkCalendarInput = Schema.Struct({
  minutes: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 720 })),
  timeZone: Schema.String,
  readAt: Schema.String,
  from: Schema.String,
  to: Schema.String,
  events: Schema.Array(
    Schema.Struct({
      title: Schema.String,
      start: Schema.String,
      end: Schema.String,
      color: Schema.optional(Schema.String),
      answered: Schema.optional(Schema.Boolean),
      busy: Schema.optional(Schema.Boolean),
    }),
  ).check(Schema.isMaxLength(EVENTS_MAX)),
  offers: Schema.Array(
    Schema.Struct({
      start: Schema.String,
      end: Schema.String,
      best: Schema.optional(Schema.Boolean),
      gone: Schema.optional(Schema.Boolean),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(FORK_OFFERS_MAX)),
});
export type ForkCalendarInput = typeof ForkCalendarInput.Type;

/** Said once, on asking. A revision takes the same shape. */
export const ForkCalendarField = Schema.optional(ForkCalendarInput).annotate({
  description:
    "Only to offer someone times for a meeting of this many minutes, with options []. The user edits the times on their own week and you get the final ones back to write the message with. events: every event from `from` to `to` (dates, up to 35 days), read just now (readAt), as Google gives them: date-times, or dates if all day, with the hex color. Set answered:false on an invite not answered yet, busy:false if shown as free. offers: 2 or 3 windows, each within a day, best on one. Never over a busy event or an unanswered invite. gone:true crosses out a time already offered that stopped working.",
});

/** `2026-12-29T14:00` in the calendar's own time zone. */
const Wall = Schema.String;

export const ForkCalendarEvent = Schema.Struct({
  title: Schema.String,
  /** A wall time, or a date for an all-day event, whose `end` is the day after its last. */
  start: Wall,
  end: Wall,
  color: Schema.optional(Schema.String),
  answered: Schema.optional(Schema.Boolean),
  busy: Schema.optional(Schema.Boolean),
});
export type ForkCalendarEvent = typeof ForkCalendarEvent.Type;

export const ForkTimeWindow = Schema.Struct({ start: Wall, end: Wall });
export type ForkTimeWindow = typeof ForkTimeWindow.Type;

export const ForkCalendarOffer = Schema.Struct({
  ...ForkTimeWindow.fields,
  best: Schema.optional(Schema.Boolean),
  gone: Schema.optional(Schema.Boolean),
});
export type ForkCalendarOffer = typeof ForkCalendarOffer.Type;

/** As the server keeps it and an opened item carries it. */
export const ForkCalendar = Schema.Struct({
  minutes: PositiveInt,
  timeZone: Schema.String,
  readAt: IsoDateTime,
  /** The first and last day covered. */
  from: Schema.String,
  to: Schema.String,
  events: Schema.Array(ForkCalendarEvent),
  offers: Schema.Array(ForkCalendarOffer),
});
export type ForkCalendar = typeof ForkCalendar.Type;

/** A press of Write message: these times, picked on this version of the item. */
export const ForkOfferTimes = Schema.Struct({
  revision: PositiveInt,
  windows: Schema.Array(ForkTimeWindow).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(FORK_OFFERS_MAX),
  ),
});
export type ForkOfferTimes = typeof ForkOfferTimes.Type;

/** What the server keeps of the times it took. */
export const ForkOffered = Schema.Struct({
  timeZone: Schema.String,
  windows: Schema.Array(ForkTimeWindow),
});
export type ForkOffered = typeof ForkOffered.Type;

/** Minutes since midnight. `24:00` ends a day without naming the next one. */
export const forkWallMinutes = (wall: string) =>
  Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));
export const forkWallDay = (wall: string) => wall.slice(0, 10);
export const isForkAllDay = (event: Pick<ForkCalendarEvent, "start">) => event.start.length === 10;

/** Not to be offered over: busy, or an invite still open. An all-day event only if marked busy. */
export const blocksForkOffer = (event: ForkCalendarEvent) =>
  isForkAllDay(event) ? event.busy === true : event.busy !== false || event.answered === false;
