import { canonicalJsonDigest } from "./canonicalDigest.ts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Fork: a briefing is one issue of a recurring page a bot writes for the user to read. The app calls
 * it a Report; `ForkBotReport` is a bot's end-of-run status and something else.
 */

/** Issues kept of each series: seven months of one sent twice a week. */
export const FORK_BRIEFINGS_KEPT = 60;

const text = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));

/** Questions one issue can carry. */
const FORK_BRIEFING_REQUESTS = 3;

/** What a bot passes. Everything else about the page comes from the render itself. */
export const ForkBriefingInputs = Schema.Array(
  Schema.Struct({
    report: text(80).annotate({ description: "A name from your brief's `reports`" }),
    takeaway: text(200).annotate({ description: "What it says, in one sentence" }),
    attachmentId: text(256).annotate({ description: "From html_render in this thread" }),
    requests: Schema.optional(
      Schema.Array(text(256)).check(Schema.isMaxLength(FORK_BRIEFING_REQUESTS)),
    ).annotate({
      description:
        "Questions the page leads to, answered under it: `decide` ids or t3_ask_user requestIds",
    }),
  }),
).check(Schema.isMaxLength(3));
export type ForkBriefingInput = (typeof ForkBriefingInputs.Type)[number];

/** A render's height, as `html_render` measured it. */
const HeightFields = {
  height: Schema.Number,
  heights: Schema.optional(Schema.Array(Schema.Tuple([Schema.Int, Schema.Number]))),
};

/** One issue whose name and page the server has checked. */
export const ForkBriefingIssue = Schema.Struct({
  /** Its title, and the key of its series. */
  report: TrimmedNonEmptyString,
  takeaway: Schema.String,
  attachmentId: TrimmedNonEmptyString,
  ...HeightFields,
  /**
   * The bot's own questions that belong to it: a `decide` by the bot's id, which outlives every
   * wording and being asked, or else the request's id. The question does not know its briefing.
   */
  requests: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type ForkBriefingIssue = typeof ForkBriefingIssue.Type;

export const ForkBriefing = Schema.Struct({
  id: TrimmedNonEmptyString,
  ...ForkBriefingIssue.fields,
  at: IsoDateTime,
  /** When the user was done with it. */
  doneAt: Schema.optional(IsoDateTime),
});
export type ForkBriefing = typeof ForkBriefing.Type;

type Briefings = readonly ForkBriefing[];

/** Whether a briefing names this question, by either id it goes by. */
export const forkBriefingNames = (
  briefing: Pick<ForkBriefing, "requests">,
  question: { readonly key: string; readonly itemId?: string | undefined },
) => briefing.requests?.some((id) => id === question.itemId || id === question.key) ?? false;

const withRequests = (
  { requests: _previous, ...briefing }: ForkBriefing,
  requests: readonly string[],
): ForkBriefing => (requests.length ? { ...briefing, requests } : briefing);

/**
 * Adds what is new, oldest first. The page names the issue, so sending it again changes only its
 * questions: to the ones passed, or not at all when none are.
 */
export function addForkBriefings(
  kept: Briefings,
  sent: readonly ForkBriefingIssue[],
  now: DateTime.Utc,
): Briefings {
  const briefings = [...kept];
  for (const issue of sent) {
    const id = canonicalJsonDigest([issue.report, issue.attachmentId]);
    const known = briefings.findIndex((briefing) => briefing.id === id);
    if (known >= 0) {
      if (issue.requests) briefings[known] = withRequests(briefings[known]!, issue.requests);
      continue;
    }
    const series = briefings.filter(({ report }) => report === issue.report);
    if (series.length >= FORK_BRIEFINGS_KEPT) briefings.splice(briefings.indexOf(series[0]!), 1);
    briefings.push(
      withRequests({ id, ...issue, at: DateTime.formatIso(now) }, issue.requests ?? []),
    );
  }
  return briefings;
}

/** The newest issue of each series, newest first. */
export const latestForkBriefings = (briefings: Briefings | undefined): Briefings =>
  [...new Map((briefings ?? []).map((briefing) => [briefing.report, briefing])).values()].sort(
    (left, right) => right.at.localeCompare(left.at),
  );

/** Only the newest issue of a series is ever unread. */
export const unreadForkBriefings = (briefings: Briefings | undefined): Briefings =>
  latestForkBriefings(briefings).filter(({ doneAt }) => doneAt === undefined);

/** Every issue but the unread ones, newest first. */
export function pastForkBriefings(briefings: Briefings | undefined): Briefings {
  const unread = new Set(unreadForkBriefings(briefings));
  return (briefings ?? []).filter((briefing) => !unread.has(briefing)).reverse();
}

/** Marks the unread ones among `ids`, or returns the same list when there are none. */
export function finishForkBriefings(
  briefings: Briefings | undefined,
  ids: ReadonlySet<string>,
  now: DateTime.Utc,
): Briefings | undefined {
  const finished = new Set(unreadForkBriefings(briefings).filter(({ id }) => ids.has(id)));
  return finished.size
    ? briefings!.map((briefing) =>
        finished.has(briefing) ? { ...briefing, doneAt: DateTime.formatIso(now) } : briefing,
      )
    : briefings;
}

/** Follows a question that was closed and asked anew under another id. */
export const moveForkBriefingRequest = (
  briefings: Briefings | undefined,
  from: string,
  to: string,
): Briefings | undefined =>
  briefings?.some(({ requests }) => requests?.includes(from))
    ? briefings.map((briefing) =>
        briefing.requests?.includes(from)
          ? { ...briefing, requests: briefing.requests.map((id) => (id === from ? to : id)) }
          : briefing,
      )
    : briefings;
