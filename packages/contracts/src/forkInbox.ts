import { ForkPreparedAction } from "./forkPreparedAction.ts";
export * from "./forkPreparedAction.ts";
import {
  type ForkBotItem,
  ForkBotItemId,
  ForkBotReportedDue,
  forkBotItemPictures,
  forkBotResolution,
  ForkOptionPreview,
  ForkTaskCommitment,
} from "./forkBots.ts";
import { ForkCalendarField, ForkCalendarInput } from "./forkCalendar.ts";
import { canonicalJsonDigest } from "./canonicalDigest.ts";
import {
  ForkInboxPullRequestField,
  ForkInboxRequestFactFields,
  ForkInboxTaskFactFields,
  ForkUpdateRating,
} from "./forkInboxFacts.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import * as Schema from "effect/Schema";
import {
  CommandId,
  IsoDateTime,
  PositiveInt,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const ForkInboxSnooze = Schema.Struct({
  type: Schema.Literal("thread.user-input.snooze"),
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  commandId: CommandId,
  revision: PositiveInt,
  snoozedUntil: Schema.NullOr(IsoDateTime),
});
export type ForkInboxSnooze = typeof ForkInboxSnooze.Type;

/** What else happens to an Inbox entry besides an answer. The server checks each against its state. */
export const ForkInboxAct = Schema.Struct({
  type: Schema.Literal("fork.inbox.act"),
  threadId: ThreadId,
  commandId: CommandId,
  change: Schema.Union([
    /** The user read these updates, or is done with these briefings. */
    Schema.Struct({
      type: Schema.Literal("acknowledge"),
      updateIds: Schema.Array(TrimmedNonEmptyString).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(100),
      ),
    }),
    /** The user wants more or less like this update, or takes that back with null. */
    Schema.Struct({
      type: Schema.Literal("rate"),
      updateId: TrimmedNonEmptyString,
      rating: Schema.NullOr(ForkUpdateRating),
      /** What they want less of. */
      reason: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
    }),
    /** The user took the request into a thread of their own, or back out of it with null. */
    Schema.Struct({
      type: Schema.Literal("hand_off"),
      requestId: RuntimeRequestId,
      startedThreadId: Schema.NullOr(ThreadId),
    }),
    /** Turns a reported item into the request that `forkInboxItemRequestId` names. */
    Schema.Struct({
      type: Schema.Literal("promote"),
      requestId: RuntimeRequestId,
      /** Finds it after its wording changed. Only a message may go to another version. */
      itemId: Schema.optional(ForkBotItemId),
    }),
    /** The user takes back what they answered or dismissed. The same question is asked anew. */
    Schema.Struct({ type: Schema.Literal("reopen"), requestId: RuntimeRequestId }),
    /** Closes a request whose hard date has passed. */
    Schema.Struct({ type: Schema.Literal("expire"), requestId: RuntimeRequestId }),
    /** The user opened an item its bot sent back. */
    Schema.Struct({ type: Schema.Literal("seen"), requestId: RuntimeRequestId }),
    /** The pull request an approval was for has ended, for the history to say so. */
    Schema.Struct({
      type: Schema.Literal("landed"),
      requestId: RuntimeRequestId,
      endedAs: Schema.Literals(["merged", "closed"]),
    }),
    /** Brings an item back from its bot once the run that had it is over. */
    Schema.Struct({ type: Schema.Literal("return"), requestId: RuntimeRequestId }),
  ]),
});
export type ForkInboxAct = typeof ForkInboxAct.Type;

const label = TrimmedNonEmptyString.check(Schema.isMaxLength(240));
export const ForkInboxQuestion = Schema.Struct({
  task: Schema.optional(Schema.Boolean),
  commitment: Schema.optional(ForkTaskCommitment),
  preparedAction: Schema.optional(ForkPreparedAction),
  manualAuth: Schema.optional(Schema.Boolean),
  reportItemId: Schema.optional(ForkBotItemId),
  signInInstanceId: Schema.optional(ProviderInstanceId),
  header: label,
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
  context: TrimmedNonEmptyString.check(Schema.isMaxLength(8000)),
  options: Schema.Array(
    Schema.Struct({
      label,
      description: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
      preview: ForkOptionPreview,
    }),
  ).check(Schema.isMaxLength(12)),
  multiSelect: Schema.optional(Schema.Boolean),
  due: Schema.optional(ForkBotReportedDue),
  ...ForkInboxRequestFactFields,
  ...ForkInboxTaskFactFields,
  ...ForkInboxPullRequestField,
  calendar: ForkCalendarField,
});

export const ForkInboxEvidence = Schema.Struct({
  itemId: TurnItemId,
  kind: Schema.Literals(["command_execution", "file_change"]),
  at: IsoDateTime,
});
export const ForkInboxWork = Schema.Struct({
  ...ForkInboxEvidence.fields,
  runId: Schema.optional(RunId),
  summary: label,
  driver: ProviderDriverKind,
});

export const ForkInboxReplacement = Schema.Struct({
  ...ForkInboxQuestion.fields,
  due: Schema.optional(Schema.NullOr(ForkBotReportedDue)),
  calendar: Schema.optional(ForkCalendarInput),
});

export const ForkInboxUpdate = Schema.Struct({
  requestId: RuntimeRequestId,
  revision: PositiveInt,
  work: Schema.optional(Schema.Struct({ itemId: TurnItemId, summary: label })),
  replacement: Schema.optional(ForkInboxReplacement),
  withdrawReason: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1000))),
  settledAs: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  reply: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1000))),
});

export const ForkInboxCommand = Schema.Struct({
  type: Schema.Literal("fork.inbox.record"),
  commandId: CommandId,
  threadId: ThreadId,
  session: TrimmedNonEmptyString,
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("ask"),
      clientRequestId: Schema.optional(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
      ),
      questions: Schema.Array(ForkInboxQuestion).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(8),
      ),
    }),
    Schema.Struct({ type: Schema.Literal("update"), ...ForkInboxUpdate.fields }),
  ]),
});
export type ForkInboxCommand = typeof ForkInboxCommand.Type;

export const forkInboxRequestId = (commandId: CommandId, index: number) =>
  RuntimeRequestId.make(`fork:inbox:${commandId}:${index}`);

const ITEM_REQUEST = "fork:inbox:item:";

/**
 * The request a reported item becomes when the user acts on it. It names the exact version, so an
 * answer to one the bot has since changed finds nothing, and a second answer finds it closed.
 */
export const forkInboxItemRequestId = (threadId: string, item: ForkBotItem) => {
  const pictures = forkBotItemPictures(item);
  return RuntimeRequestId.make(
    `${ITEM_REQUEST}${canonicalJsonDigest([
      threadId,
      item.id,
      forkBotResolution(item).revision,
      // The revision leaves pictures out, as older phones do, but a new one is a new version here.
      ...(pictures.length ? [pictures] : []),
    ])}`,
  );
};

export const isForkInboxItemRequest = (requestId: string) => requestId.startsWith(ITEM_REQUEST);

/** An answer given in the Inbox, which shows no queue, so nobody reviews one held in its thread. */
export const isForkInboxAnswer = (message: { readonly id: string }) =>
  message.id.startsWith("async-answer:fork:inbox:");

export function forkInboxHistory(item: import("./orchestrationV2.ts").OrchestrationV2TurnItem) {
  if (item.type !== "user_input_request") return undefined;
  const q = item.questions[0];
  if (!q?.forkRevision) return undefined;
  const answer = item.questionAnswer?.answers[q.id];
  const text = typeof answer === "string" ? answer : Array.isArray(answer) ? answer.join(", ") : "";
  const topic = forkInboxTopic(item);
  const header = q.header.trim();
  return {
    work: item.forkWork,
    author: q.forkAuthor,
    version: q.forkRevision,
    resolvedBy: item.forkResolvedBy,
    topic: topic === q.question ? undefined : topic,
    detailTitle:
      topic && topic !== q.question
        ? q.question
        : header && header !== q.question && !genericTopic.test(header)
          ? header
          : undefined,
    revisions: (item.forkPriorQuestions ?? []).map((previous) => ({
      id: previous.id,
      version: previous.forkRevision,
      author: previous.forkAuthor,
      lines: [
        previous.question,
        previous.forkContext ?? "",
        ...previous.options.map((o) => o.label + " · " + o.description),
      ],
    })),
    question: q.question,
    context: q.forkContext ?? "",
    options: q.options.map((option) => option.label + " · " + option.description),
    answer: text,
    reason: item.status === "cancelled" ? item.title : null,
  };
}

// Keep a delivery visible when its original question is outside the loaded page.
export function forkInboxAnswerVisibleOnCard(
  runs: ReadonlyMap<string, string | null>,
  id: string,
  runId: string | null,
) {
  const origin = runs.get(id);
  return origin === runId || (origin !== undefined && isForkInboxAnswer({ id }));
}

const genericTopic = /^(question|decision|option|answer)(\s+\d+)?$/i;

export function forkInboxTopic(item: import("./orchestrationV2.ts").OrchestrationV2TurnItem) {
  if (item.type !== "user_input_request") return undefined;
  const q = item.questions[0];
  if (!q?.forkRevision || !item.questionAnswer) return undefined;
  const topic = q.header.trim();
  return topic && !genericTopic.test(topic) && topic.length < q.question.length
    ? topic
    : q.question;
}
