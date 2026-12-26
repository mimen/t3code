import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ForkBotReportedDue } from "./forkInboxFacts.ts";

const text = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));
const day = ForkBotReportedDue.check(Schema.isMaxLength(10));
const clock = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/));

/** Local to the publishing environment. Report item ids survive a revision and becoming a question. */
const Link = Schema.Struct({ threadId: ThreadId.check(Schema.isMaxLength(256)), key: text(256) });
export type ForkTodayLink = typeof Link.Type;

const Insight = Schema.Struct({
  id: text(48),
  section: Schema.Literals(["priority", "focus", "clear", "slipping"]),
  title: text(120),
  why: text(360),
  project: Schema.optional(text(80)),
  person: Schema.optional(text(80)),
  links: Schema.Array(Link).check(Schema.isMaxLength(32)),
  threadId: Schema.optional(Link.fields.threadId),
});

const Appointment = Schema.Struct({
  title: text(80),
  start: clock,
  end: Schema.String.check(Schema.isPattern(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)),
});

/** Only the short, authored agenda, never a raw calendar, action payload or copy of an answer. */
export const ForkTodayInput = Schema.Struct({
  day,
  timeZone: text(80),
  headline: text(120),
  summary: Schema.optional(text(280)),
  change: Schema.optional(text(240)),
  lines: Schema.Array(Insight).check(Schema.isMaxLength(16)),
  schedule: Schema.optional(Schema.Array(Appointment).check(Schema.isMaxLength(24))),
  upcoming: Schema.optional(
    Schema.Array(Schema.Struct({ day, title: text(80) })).check(Schema.isMaxLength(6)),
  ),
});
export type ForkTodayInput = typeof ForkTodayInput.Type;

export const ForkTodayIssue = Schema.Struct({ ...ForkTodayInput.fields, at: IsoDateTime });
export type ForkTodayIssue = typeof ForkTodayIssue.Type;

export const ForkTodayRow = Schema.Struct({
  ...ForkTodayIssue.fields,
  threadId: ThreadId,
  botId: TrimmedNonEmptyString,
  closed: Schema.Array(Link),
});
export type ForkTodayRow = typeof ForkTodayRow.Type;
