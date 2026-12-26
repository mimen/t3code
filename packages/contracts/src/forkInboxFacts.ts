import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** An ISO date (`2026-12-05`) or date-time. */
export const ForkBotItemDue = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/),
  Schema.makeFilter((value) => !Number.isNaN(Date.parse(value)) || "Not a real date"),
);

/** A due a bot reports now: Date.parse rolls 2026-02-31 to March 3, so the day must exist. */
export const ForkBotReportedDue = ForkBotItemDue.check(
  Schema.makeFilter((value) => {
    const [year, month, day] = value.slice(0, 10).split("-").map(Number) as [
      number,
      number,
      number,
    ];
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    return (days !== undefined && day >= 1 && day <= days) || "Not a real date";
  }),
);

const text = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));

/** What a request is about, when its own shape does not say. */
const FORK_INBOX_CATEGORIES = ["decision", "date", "code", "review"] as const;

/** The user is always the one asked, so naming them says nothing and would lift the request. */
const someoneElse = text(60).check(
  Schema.makeFilter(
    (who) =>
      !/^(?:you|me|user|the user)$/i.test(who.trim()) ||
      "Name the other person who is waiting, or leave waiting out",
  ),
);

export const ForkReplyConversationId = text(64).check(Schema.isPattern(/^[a-z0-9]{16,64}$/));

/** Facts a bot supplies about a request. T3 works out the order from them; none is a priority. */
const requestFacts = {
  replyConversationId: Schema.optional(Schema.NullOr(ForkReplyConversationId)).annotate({
    description:
      "Bot questions a reply could settle: link the exact verified Comma conversation ID for Messages or Slack, even without a draft. Never guess or use a name or channel ID. Null unlinks.",
  }),
  title: Schema.optional(text(80)),
  /** What happens once `due` has passed. With it the date is a hard one and the request expires. */
  afterDue: Schema.optional(text(160)),
  waiting: Schema.optional(
    Schema.Struct({ who: someoneElse, by: Schema.optional(ForkBotReportedDue) }),
  ),
  quick: Schema.optional(Schema.Boolean),
  category: Schema.optional(Schema.Literals(FORK_INBOX_CATEGORIES)),
};

/** What the person needs to do a task, and what to ask for once it is done. */
const taskFacts = {
  facts: Schema.optional(
    Schema.Array(
      Schema.Struct({
        label: text(40),
        value: Schema.Union([text(400), Schema.Array(text(200)).check(Schema.isMaxLength(10))]),
      }),
    ).check(Schema.isMaxLength(10)),
  ),
  outcome: Schema.optional(text(120)),
};

/** The pull request a request asks the user to merge. A client shows it with its own Merge. */
export const ForkInboxPullRequestRef = Schema.Struct({
  repository: text(200).check(Schema.isPattern(/^[^\s/]+(?:\/[^\s/]+)+$/)),
  number: PositiveInt,
  /** Left out for github.com. */
  host: Schema.optional(text(200)),
  /** Its bot has its own way to land it, so the user approves a version and T3 merges nothing. */
  botLands: Schema.optional(Schema.Boolean),
});
export type ForkInboxPullRequestRef = typeof ForkInboxPullRequestRef.Type;

/** A press of Approve to land: this version of this pull request, as this version of the item says. */
export const ForkInboxLand = Schema.Struct({
  repository: ForkInboxPullRequestRef.fields.repository,
  number: PositiveInt,
  host: ForkInboxPullRequestRef.fields.host,
  headSha: Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)),
  revision: PositiveInt,
});
export type ForkInboxLand = typeof ForkInboxLand.Type;

/** What the server keeps of an approval it took. Words never make one. */
export const ForkInboxLanding = Schema.Struct({
  number: PositiveInt,
  headSha: TrimmedNonEmptyString,
  /** `merged` or `closed`, once the pull request ended. Until then it waits to land. */
  endedAs: Schema.optional(TrimmedNonEmptyString),
});
export type ForkInboxLanding = typeof ForkInboxLanding.Type;

export const ForkInboxRequestFactFields = requestFacts;
export const ForkInboxTaskFactFields = taskFacts;
export const ForkInboxPullRequestField = {
  pullRequest: Schema.optional(ForkInboxPullRequestRef).annotate({
    description:
      "Ready PR to merge. T3 shows it with Merge in place of options, so context is 2-3 plain sentences that do not repeat it. Set botLands if you land it yourself, which you do only for the number@head in an [Approved to land · …] message",
  }),
};

/** The same facts as stored and sent. The category stays open so an older client reads a new one. */
export const ForkInboxFactFields = {
  ...requestFacts,
  /** Server time when this question first started following this conversation. */
  replySince: Schema.optional(NonNegativeInt),
  ...taskFacts,
  pullRequest: Schema.optional(ForkInboxPullRequestRef),
  category: Schema.optional(TrimmedNonEmptyString),
};

export const ForkInboxFacts = Schema.Struct({
  ...ForkInboxFactFields,
  /** When the person agreed to a task. */
  agreedAt: Schema.optional(IsoDateTime),
});
export type ForkInboxFacts = typeof ForkInboxFacts.Type;

type FactInput = { readonly [K in keyof typeof ForkInboxFactFields]?: unknown };

/** Keep the start across edits and promotions. A different conversation starts at the change. */
export function forkReplyLink(
  id: string | null | undefined,
  prior: ForkInboxFacts | undefined,
  now: number,
) {
  const replyConversationId = id === undefined ? prior?.replyConversationId : id;
  if (!replyConversationId) return {};
  return {
    replyConversationId,
    replySince:
      replyConversationId === prior?.replyConversationId ? (prior.replySince ?? now) : now,
  };
}

/** The facts in a tool input or stored item, without the rest of it. */
export function forkInboxFacts(input: FactInput): ForkInboxFacts {
  const { title, afterDue, waiting, quick, category, facts, outcome, pullRequest } = input;
  return Object.fromEntries(
    Object.entries({
      replyConversationId: input.replyConversationId,
      replySince: input.replySince,
      title,
      afterDue,
      waiting,
      quick,
      category,
      facts,
      outcome,
      pullRequest,
    }).filter(([, value]) => value !== undefined && value !== false),
  );
}

/** One line a bot tells the user, with nothing to decide. */
export const ForkBotUpdateInput = Schema.Struct({
  text: text(160),
  url: Schema.optional(text(2000).check(Schema.isPattern(/^https?:\/\/\S+$/i))),
  kinds: Schema.optional(Schema.Array(text(40)).check(Schema.isMaxLength(3))).annotate({
    description:
      'Up to 3 kinds of news it is, 1 to 3 words each, that the user could ask for less of, such as "Refunds".',
  }),
});
export const ForkBotUpdateInputs = Schema.Array(ForkBotUpdateInput).check(Schema.isMaxLength(3));

export const ForkBotUpdate = Schema.Struct({
  id: TrimmedNonEmptyString,
  text: Schema.String,
  url: Schema.optional(Schema.String),
  /** What its bot called it, offered as reasons to want less of it. */
  kinds: Schema.optional(Schema.Array(Schema.String)),
  at: IsoDateTime,
});
export type ForkBotUpdate = typeof ForkBotUpdate.Type;

export const ForkUpdateRating = Schema.Literals(["more", "less"]);
export type ForkUpdateRating = typeof ForkUpdateRating.Type;

/** An update the user rated, with all it takes to put it back unread. */
export const ForkRatedUpdate = Schema.Struct({
  ...ForkBotUpdate.fields,
  botId: TrimmedNonEmptyString,
  rating: ForkUpdateRating,
  reason: Schema.optional(Schema.String),
  ratedAt: IsoDateTime,
});
export type ForkRatedUpdate = typeof ForkRatedUpdate.Type;

const factLines = (facts: ForkInboxFacts["facts"]) =>
  facts?.length
    ? "\n\n" +
      facts
        .map(
          ({ label, value }) =>
            `- **${label}:** ${typeof value === "string" ? value : value.join(", ")}`,
        )
        .join("\n")
    : "";

/** A task's facts also end its context, for the readers that show only that: phones, chat, search. */
export function withForkFacts(
  context: string,
  facts: ForkInboxFacts["facts"],
  maxLength = Infinity,
): string {
  const full = withoutForkFacts(context, facts) + factLines(facts);
  return full.length <= maxLength ? full : context;
}

/** The context alone, for a client that draws the facts itself. */
export function withoutForkFacts(context: string, facts: ForkInboxFacts["facts"]): string {
  const lines = factLines(facts);
  return lines && context.endsWith(lines) ? context.slice(0, -lines.length) : context;
}
