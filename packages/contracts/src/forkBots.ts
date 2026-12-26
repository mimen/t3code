import { canonicalJsonDigest } from "./canonicalDigest.ts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import {
  addForkBriefings,
  finishForkBriefings,
  ForkBriefing,
  forkBriefingNames,
  type ForkBriefingIssue,
  unreadForkBriefings,
} from "./forkBriefings.ts";
import {
  ForkBotItemDue,
  ForkBotReportedDue,
  ForkBotUpdate,
  type ForkBotUpdateInput,
  ForkRatedUpdate,
  type ForkUpdateRating,
  ForkInboxFactFields,
  ForkInboxPullRequestField,
  ForkInboxRequestFactFields,
  ForkInboxTaskFactFields,
  forkReplyLink,
} from "./forkInboxFacts.ts";
import { ForkTodayIssue, type ForkTodayInput } from "./forkToday.ts";
import { ModelSelection } from "./modelSelection.ts";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
} from "./orchestrationV2.ts";

export const isForkHereCommand = (text: string) => /^\s*[/$]here(?:\s|$)/i.test(text);

export function forkHerePrompt(
  message: Pick<
    OrchestrationV2ConversationMessage,
    "createdBy" | "senderThreadId" | "linkedSender"
  >,
  text: string,
  note: string | undefined,
) {
  if (
    note === undefined &&
    message.createdBy === "user" &&
    !message.senderThreadId &&
    !message.linkedSender
  )
    return text;
  return `${note ?? "[T3 Code: this automated message is not a user check-in.]"}\n\n${text}`;
}

/** Check-ins and compaction, however a provider spells a command: they run the bot, not a chat. */
const FORK_BOT_COMMAND = /^\s*[/$](?:here|q|compact)(?:\s|$)/i;
/** `ADS-3: Ship it` or `AR-1204-2: Hold`, the line a client sends to answer a reported item. */
const FORK_BOT_ITEM_ANSWER = /^\s*[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+: /;
/** What a client sends when the user comments on a draft instead of sending it. */
const FORK_BOT_DRAFT_NOTE = /^Draft to .* — do not send yet: /;

/** What a client sends when the user replies to an Inbox entry that is not itself a question. */
const FORK_INBOX_REPLY = /^\[Inbox reply · /;
export const forkInboxReply = (subject: string, reply: string) =>
  `[Inbox reply · ${subject.replace(/\s+/g, " ").trim()}]\n${reply.trim()}`;

/**
 * Whether a person typed this message to a bot, as opposed to a schedule, a wake, another agent,
 * an answer to a request, or a check-in. Reads a stored message or the command that sends one.
 */
export function isForkBotChatMessage(
  message: Pick<
    OrchestrationV2ConversationMessage,
    "id" | "text" | "createdBy" | "scheduledTaskId" | "senderThreadId" | "linkedSender"
  > &
    Partial<
      Record<
        | "notification"
        | "delegatedCompletion"
        | "idleCompaction"
        | "guestMessageId"
        | "forkBotResolutions"
        | "restartContinuationOfRunId"
        | "usageLimitContinuationOfRunId"
        | "manualContinuationOfRunId"
        | "steerFollowUpOfRunId",
        unknown
      >
    >,
): boolean {
  return (
    message.createdBy === "user" &&
    message.scheduledTaskId === undefined &&
    message.senderThreadId === undefined &&
    message.linkedSender === undefined &&
    message.notification === undefined &&
    message.delegatedCompletion === undefined &&
    message.idleCompaction === undefined &&
    message.guestMessageId === undefined &&
    message.forkBotResolutions === undefined &&
    message.restartContinuationOfRunId === undefined &&
    message.usageLimitContinuationOfRunId === undefined &&
    message.manualContinuationOfRunId === undefined &&
    message.steerFollowUpOfRunId === undefined &&
    // The ids the server gives the reply it records for an answered question or approval.
    !/^(?:async-answer|approval-feedback):/.test(message.id) &&
    !FORK_BOT_COMMAND.test(message.text) &&
    !FORK_BOT_ITEM_ANSWER.test(message.text) &&
    !FORK_BOT_DRAFT_NOTE.test(message.text) &&
    !FORK_INBOX_REPLY.test(message.text)
  );
}

type ForkBotChatThread = Pick<OrchestrationV2AppThread, "botId" | "botChatAt" | "settledOverride">;

/**
 * The one test of whether a bot has an open chat. The server stamps `botChatAt` when
 * the user types to the bot and clears it when they settle the chat.
 */
export function isForkBotChatting(thread: ForkBotChatThread): boolean {
  return thread.botId != null && thread.botChatAt != null && thread.settledOverride !== "settled";
}

/** Typing to a bot opens the chat and marks it as newly arrived, like an un-settle. */
export function startForkBotChat<Thread extends object>(thread: Thread, now: DateTime.Utc) {
  return { ...thread, botChatAt: DateTime.formatIso(now), unsettledAt: now };
}

/**
 * Settling a bot's chat sends it back to its group and leaves the bot itself unsettled: a settled
 * thread skips check-ins, hides its requests, and ends its running work.
 */
export function endForkBotChat<
  Thread extends Pick<OrchestrationV2AppThread, "activeOrderKey" | "unsettledAt">,
>(thread: Thread) {
  return {
    ...thread,
    botChatAt: null,
    unsettledAt: thread.activeOrderKey == null ? (thread.unsettledAt ?? null) : null,
    activeOrderKey: null,
    activeOrderAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    snoozedAt: null,
    snoozedUntil: null,
  };
}

/** What un-settling adds to a bot whose chat was settled. A settled bot thread only un-settles. */
export function reopenedForkBotChat(thread: ForkBotChatThread, now: DateTime.Utc) {
  return thread.botId != null && thread.botChatAt == null && thread.settledOverride !== "settled"
    ? { botChatAt: DateTime.formatIso(now) }
    : {};
}

/** A bot file's stem. A plain file name, so `<botsDirectory>/<id>.md` never leaves the directory. */
export const ForkBotId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
);
export type ForkBotId = typeof ForkBotId.Type;

/** One declared handoff from a bot brief's `Lanes and handoffs` section to another bot. */
export const ForkBotLane = Schema.Struct({
  targetId: ForkBotId,
  /** Short topic or rule from the table row or bullet, when present. */
  topic: Schema.optional(Schema.String),
  /** Direction relative to this bot: outbound (hands off to target), inbound (receives from target), or both. */
  direction: Schema.optional(Schema.Literals(["outbound", "inbound", "both"])),
});
export type ForkBotLane = typeof ForkBotLane.Type;

/** One bot file, as the sidebar and breadcrumb show it. The brief body stays on the server. */
export const ForkBot = Schema.Struct({
  id: ForkBotId,
  name: Schema.String,
  /** A lucide icon name from frontmatter. */
  icon: Schema.optional(Schema.String),
  color: Schema.optional(Schema.String),
  /** Bots that share a group render together under one sidebar row. */
  group: Schema.optional(Schema.String),
  /** This bot's thread is its group's row. */
  lead: Schema.optional(Schema.Boolean),
  /** The bot this one sits under, to any depth. Always a listed bot, never in a loop, and `group` is its. */
  parent: Schema.optional(ForkBotId),
  /** Bots this brief links to by file path, the map's edges. */
  links: Schema.optional(Schema.Array(ForkBotId)),
  /** Declared handoffs parsed from the brief's `Lanes and handoffs` section. */
  lanes: Schema.optional(Schema.Array(ForkBotLane)),
  /** Absolute path, for the file viewer. */
  path: Schema.String,
});
export type ForkBot = typeof ForkBot.Type;

export const ForkBotRecommendation = Schema.Struct({
  botId: ForkBotId,
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(240), Schema.isPattern(/^[^\r\n]+$/)),
  expiresAt: ForkBotReportedDue.check(
    Schema.isPattern(/T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/),
  ),
  /** When present, only show this handoff in the source bot's conversation. */
  fromBotId: Schema.optional(ForkBotId),
});
export type ForkBotRecommendation = typeof ForkBotRecommendation.Type;

export const ForkBotsListResult = Schema.Struct({
  /** Null while the bots directory setting is empty. */
  directory: Schema.NullOr(Schema.String),
  bots: Schema.Array(ForkBot),
  /** How many messages the user typed to each bot thread lately, most first. */
  typed: Schema.optional(
    Schema.Array(
      Schema.Struct({
        threadId: TrimmedNonEmptyString,
        count: NonNegativeInt,
        lastTypedAt: Schema.optional(IsoDateTime),
      }),
    ),
  ),
  /** Unexpired suggestions in the order set by the environment's recommendations.json. */
  recommendations: Schema.optional(Schema.Array(ForkBotRecommendation)),
});
export type ForkBotsListResult = typeof ForkBotsListResult.Type;

/** The last reply to a run the user started on a bot thread, which stays news until they visit. */
export const ForkBotReply = Schema.Struct({
  runId: TrimmedNonEmptyString,
  /** The run's last assistant message, where opening the row scrolls to. */
  messageId: Schema.NullOr(TrimmedNonEmptyString),
  completedAt: IsoDateTime,
});
export type ForkBotReply = typeof ForkBotReply.Type;

/** Each covers for the other: a bot skips the entry on its own provider. */
export const FORK_BOT_DEFAULT_FALLBACKS: ReadonlyArray<ModelSelection> = [
  { instanceId: ProviderInstanceId.make("antigravity"), model: "gemini-4-neon" },
  { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-6" },
];

/** Set while a bot is off its own model because that subscription is limited. */
export const ForkBotLimit = Schema.Struct({
  /** The bot's own choice, which it goes back to. */
  home: ModelSelection,
  homeName: Schema.String,
  /** Where it runs meanwhile; null while its work waits. */
  on: Schema.NullOr(Schema.Struct({ instanceId: ProviderInstanceId, name: Schema.String })),
  since: IsoDateTime,
});
export type ForkBotLimit = typeof ForkBotLimit.Type;

/** A pick on any other provider ends the limit's hold on the bot, so the marker stops counting. */
export function activeForkBotLimit(thread: {
  readonly botId?: string | null | undefined;
  readonly botLimit?: ForkBotLimit | null | undefined;
  readonly modelSelection: Pick<ModelSelection, "instanceId">;
}): ForkBotLimit | null {
  const limit = thread.botLimit;
  if (thread.botId == null || limit == null) return null;
  return (limit.on ?? limit.home).instanceId === thread.modelSelection.instanceId ? limit : null;
}

/** How many inbox messages a bot thread holds, when it auto-wakes while idle, and how long each may be. */
export const FORK_BOT_INBOX_MAX_MESSAGES = 120;
export const FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD = 15;
export const FORK_BOT_INBOX_MESSAGE_MAX_LENGTH = 8_000;

/** A message left for a bot thread's next run, as sent; the server stamps `sentAt`. */
export const ForkBotInboxAdd = Schema.Struct({
  messageId: TrimmedNonEmptyString,
  text: Schema.String,
  /** The thread that left it. */
  senderThreadId: Schema.optional(TrimmedNonEmptyString),
});

/** A message waiting in a bot thread for its next run, sent without starting one. */
export const ForkBotInboxMessage = Schema.Struct({
  ...ForkBotInboxAdd.fields,
  sentAt: IsoDateTime,
});
export type ForkBotInboxMessage = typeof ForkBotInboxMessage.Type;

/** The longest status line a bot keeps; the server cuts a longer one. */
const FORK_BOT_STATUS_MAX_LENGTH = 80;

/** How many queue items one report keeps, and how long each summary may be. */
const FORK_BOT_MAX_ITEMS = 30;
const FORK_BOT_ITEM_SUMMARY_MAX_LENGTH = 120;
/** Unread updates one bot keeps, newest kept, and how many read ones it remembers. */
const FORK_BOT_MAX_UPDATES = 20;
const FORK_BOT_MAX_SEEN_UPDATES = 100;
/** Ratings of one bot's updates, newest kept. */
const FORK_BOT_MAX_RATED_UPDATES = 50;
const DUE_SOON_MS = 48 * 60 * 60 * 1_000;

/** When an item falls due: a bare date runs to the end of that local day. */
export function forkBotItemDueMs(due: string): number {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due);
  if (!dateOnly) return Date.parse(due);
  return DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T23:59:59.999`, {
      timeZone: DateTime.zoneMakeLocal(),
      adjustForTimeZone: true,
    }),
  );
}

export const ForkTaskCommitment = Schema.Struct({
  itemId: TurnItemId,
  quote: TrimmedNonEmptyString.check(Schema.isMaxLength(240)),
});
export type ForkTaskCommitment = typeof ForkTaskCommitment.Type;

export const ForkBotItemId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));

/** When a snoozed ask returns to the user's questions. */
const ForkBotSnoozedUntil = IsoDateTime.check(
  Schema.makeFilter((value) => !Number.isNaN(Date.parse(value)) || "Not a real date"),
);

export { ForkBotItemDue, ForkBotReportedDue };

/** What `thread.bot.item.snooze` carries: the item, and its wake time or null to wake it now. */
export const ForkBotItemSnoozeFields = {
  itemId: ForkBotItemId,
  snoozedUntil: Schema.NullOr(ForkBotSnoozedUntil),
};
const ForkBotItemSummary = TrimmedNonEmptyString.check(
  Schema.isMaxLength(FORK_BOT_ITEM_SUMMARY_MAX_LENGTH),
);

/** Markdown under an option, where a picture shows what the option looks like. */
export const ForkOptionPreview = Schema.optional(
  TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
).annotate({ description: "Markdown image of this option alone, not a combined sheet" });

/** One answer a decide offers, as a question picker shows it. */
export const ForkBotDecideOption = Schema.Struct({
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  description: TrimmedNonEmptyString.check(Schema.isMaxLength(400)),
  preview: ForkOptionPreview,
});
export type ForkBotDecideOption = typeof ForkBotDecideOption.Type;

/** What turns a decide into a question the user can answer without opening the thread. */
const ForkBotDecideFields = {
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(1_000)),
  /** Markdown: the facts and the why behind the question. */
  context: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  /** The recommended option first, its label ending "(Recommended)". */
  options: Schema.Array(ForkBotDecideOption).check(Schema.isMinLength(2), Schema.isMaxLength(4)),
  multiSelect: Schema.optional(Schema.Boolean),
};

/** A decision only the user can make, asked the way a question picker asks it. */
const ForkBotDecideItem = Schema.Struct({
  id: ForkBotItemId,
  kind: Schema.Literal("decide"),
  summary: ForkBotItemSummary,
  due: Schema.optional(ForkBotReportedDue),
  ...ForkInboxRequestFactFields,
  ...ForkInboxPullRequestField,
  ...ForkBotDecideFields,
  question: ForkBotDecideFields.question.annotateKey({
    messageMissingKey: "A `decide` needs `question`: the full question the user answers.",
  }),
  context: ForkBotDecideFields.context.annotateKey({
    messageMissingKey:
      "A `decide` needs `context`: markdown with the facts and the why, at most 2000 characters.",
  }),
  options: ForkBotDecideFields.options.annotateKey({
    messageMissingKey:
      "A `decide` needs 2 to 4 `options` of `{label, description}`, recommended first. Offer personal action as an option until the user commits.",
  }),
});

/** A personal commitment or manual sign-in. */
const ForkBotDoItem = Schema.Struct({
  id: ForkBotItemId,
  kind: Schema.Literal("do"),
  commitment: Schema.optional(ForkTaskCommitment),
  manualAuth: Schema.optional(Schema.Boolean),
  summary: ForkBotItemSummary,
  ...ForkInboxRequestFactFields,
  ...ForkInboxTaskFactFields,
  context: ForkBotDecideFields.context.annotateKey({
    messageMissingKey:
      "A `do` needs `context`: explain the human step, why it is needed and what counts as done.",
  }),
  due: Schema.optional(ForkBotReportedDue),
});

/** A bot's whole queue as it reports it: every decide carries its question, context and options. */
export const ForkBotReportedItems = Schema.Array(
  Schema.Union([ForkBotDecideItem, ForkBotDoItem]),
).check(Schema.isMaxLength(FORK_BOT_MAX_ITEMS));

/**
 * One queue item as stored. Decides logged before they carried a question have only a summary,
 * so the question fields stay optional here.
 */
export const ForkBotItem = Schema.Struct({
  id: ForkBotItemId,
  kind: Schema.Literals(["decide", "do"]),
  manualAuth: Schema.optional(Schema.Boolean),
  summary: ForkBotItemSummary,
  due: Schema.optional(ForkBotItemDue),
  question: Schema.optional(ForkBotDecideFields.question),
  context: Schema.optional(ForkBotDecideFields.context),
  options: Schema.optional(ForkBotDecideFields.options),
  multiSelect: ForkBotDecideFields.multiSelect,
  ...ForkInboxFactFields,
  /** When the bot first reported it, stamped by the server. */
  since: Schema.optional(IsoDateTime),
  /** Left out of `fork.bots.queue`, which phones from before the shared Inbox list read. */
  quiet: Schema.optional(Schema.Literal(true)),
  /** Set by the user, never by the bot: the ask stays out of their questions until then. */
  snoozedUntil: Schema.optional(ForkBotSnoozedUntil),
});
export type ForkBotItem = typeof ForkBotItem.Type;

export const ForkBotResolution = Schema.Struct({
  itemId: ForkBotItemId,
  revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/)),
});
export type ForkBotResolution = typeof ForkBotResolution.Type;
export const ForkBotResolutions = Schema.Array(ForkBotResolution).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(FORK_BOT_MAX_ITEMS),
);

/**
 * The version of the decision a reply answers. Only the fields older phones know count: they work
 * this out themselves, and a bot adding a title must not reopen what the user already answered.
 */
export function forkBotResolution(item: ForkBotItem): ForkBotResolution {
  const { id, kind, manualAuth, summary, due, question, context, options, multiSelect } = item;
  const decision = {
    id,
    kind,
    manualAuth,
    summary,
    due,
    question,
    context,
    options: options?.map(({ label, description }) => ({ label, description })),
    multiSelect,
  };
  return {
    itemId: id,
    revision: canonicalJsonDigest(
      Object.fromEntries(Object.entries(decision).filter(([, value]) => value !== undefined)),
    ),
  };
}

/** What its options look like, which a resolution leaves out because older phones do not know it. */
export function forkBotItemPictures(item: ForkBotItem): readonly string[] {
  const pictures = item.options?.map(({ preview }) => preview ?? "") ?? [];
  return pictures.some(Boolean) ? pictures : [];
}

// A rewritten queue summary alone does not change the decision. Keep exact
// fingerprints on replies so an older client cannot settle a revised card.
function closedDecision(item: ForkBotItem): ForkBotResolution {
  const closed = forkBotResolution(isForkBotAskItem(item) ? { ...item, summary: "" } : item);
  const pictures = forkBotItemPictures(item);
  return pictures.length
    ? { ...closed, revision: canonicalJsonDigest([closed.revision, pictures]) }
    : closed;
}

export function isForkBotItemSnoozed(item: Pick<ForkBotItem, "snoozedUntil">, nowMs: number) {
  return item.snoozedUntil !== undefined && Date.parse(item.snoozedUntil) > nowMs;
}

/** A stored decide the user can answer by picking: one that carries its question and options. */
export type ForkBotAskItem = ForkBotItem & {
  readonly kind: "decide";
  readonly question: string;
  readonly context: string;
  readonly options: ReadonlyArray<ForkBotDecideOption>;
};

export function isForkBotAskItem(item: ForkBotItem): item is ForkBotAskItem {
  return (
    item.kind === "decide" &&
    item.question !== undefined &&
    item.context !== undefined &&
    item.options !== undefined
  );
}

/** A bot's whole queue for the user: every open ask and owed act, or none. */
export const ForkBotReportInputItems = Schema.Array(
  Schema.Struct({ ...ForkBotItem.fields, commitment: Schema.optional(ForkTaskCommitment) }),
).check(Schema.isMaxLength(FORK_BOT_MAX_ITEMS));

export const ForkBotItems = Schema.Array(ForkBotItem).check(Schema.isMaxLength(FORK_BOT_MAX_ITEMS));

/** What a bot said at the end of its last run: a note on its door, not the record. */
export const ForkBotReport = Schema.Struct({
  /** Open questions or decisions waiting on the user. */
  asks: NonNegativeInt,
  /** Messages and acts only the user can do, such as replies and important letters; not asks. */
  owed: Schema.optional(NonNegativeInt),
  /** One line, at most `FORK_BOT_STATUS_MAX_LENGTH` characters. */
  status: Schema.String,
  /** An ask or owed item is due within 48 hours. */
  due: Schema.Boolean,
  /** The queue itself; when present, `asks`, `owed` and `due` are read from it. */
  items: Schema.optional(ForkBotItems),
  resolvedItems: Schema.optional(ForkBotResolutions),
  usedCommitments: Schema.optional(Schema.Array(Schema.String)),
  /** What the bot told the user and they have not acknowledged, oldest first. */
  updates: Schema.optional(Schema.Array(ForkBotUpdate)),
  /** Ids of acknowledged updates, so reporting one again changes nothing. */
  seenUpdates: Schema.optional(Schema.Array(Schema.String)),
  /** Acknowledged updates the user wants more or less of, oldest rating first. Every bot reads them. */
  ratedUpdates: Schema.optional(Schema.Array(ForkRatedUpdate)),
  /** How many updates are unread, which is all a shell carries of them. */
  updateCount: Schema.optional(NonNegativeInt),
  today: Schema.optional(ForkTodayIssue),
  /** The reports it wrote for the user, read ones too, oldest first. */
  briefings: Schema.optional(Schema.Array(ForkBriefing)),
  /** Items a briefing names that the bot dropped unanswered, so it can still show them. */
  withdrawnItems: Schema.optional(
    Schema.Array(Schema.Struct({ item: ForkBotItem, at: IsoDateTime })),
  ),
  /** How many of them are unread, which is all that a client gets with a thread. */
  briefingCount: Schema.optional(NonNegativeInt),
  /**
   * One entry per snoozed item. `asks` and `owed` still count them and `due` leaves them out, so a client
   * reads what is open now from its own clock: see `forkBotOpenAsks` and `forkBotDueNow`.
   */
  snoozes: Schema.optional(
    Schema.Array(
      Schema.Struct({
        until: IsoDateTime,
        due: Schema.Boolean,
        kind: Schema.optional(Schema.Literal("do")),
      }),
    ),
  ),
  reportedAt: IsoDateTime,
});
export type ForkBotReport = typeof ForkBotReport.Type;

type ForkBotCounts = Pick<ForkBotReport, "asks" | "owed" | "due" | "snoozes">;

function sleepingItems(report: ForkBotCounts, nowMs: number, kind: ForkBotItem["kind"]) {
  // Older shell reports could only snooze decisions, so an absent kind means decide.
  return (report.snoozes ?? []).filter(
    (entry) => (entry.kind ?? "decide") === kind && Date.parse(entry.until) > nowMs,
  ).length;
}

export function forkBotOpenAsks(report: ForkBotCounts, nowMs: number): number {
  return Math.max(0, report.asks - sleepingItems(report, nowMs, "decide"));
}

export function forkBotOpenTasks(report: ForkBotCounts, nowMs: number): number {
  return Math.max(0, (report.owed ?? 0) - sleepingItems(report, nowMs, "do"));
}

export function forkBotDueNow(report: ForkBotCounts, nowMs: number): boolean {
  return (
    report.due ||
    (report.snoozes ?? []).some((entry) => entry.due && Date.parse(entry.until) <= nowMs)
  );
}

const dueSoon = (item: ForkBotItem, nowMs: number) =>
  item.due !== undefined && forkBotItemDueMs(item.due) - nowMs <= DUE_SOON_MS;

/** What a report says about its items: snoozed asks are counted, and kept out of `due`. */
function forkBotItemCounts(items: ReadonlyArray<ForkBotItem>, nowMs: number) {
  const snoozed = items.filter((item) => isForkBotItemSnoozed(item, nowMs));
  const owed = items.filter((item) => item.kind === "do").length;
  return {
    asks: items.filter((item) => item.kind === "decide").length,
    ...(owed ? { owed } : {}),
    due: items.some((item) => !isForkBotItemSnoozed(item, nowMs) && dueSoon(item, nowMs)),
    ...(snoozed.length > 0
      ? {
          snoozes: snoozed.map((item) => ({
            until: item.snoozedUntil!,
            due: dueSoon(item, Date.parse(item.snoozedUntil!)),
            ...(item.kind === "do" ? { kind: item.kind } : {}),
          })),
        }
      : {}),
  };
}

/**
 * A bot's report as stored: the status flattened to one line and cut to fit, counts read from
 * items. A bot sends its whole queue every run, so a snooze follows its item by id from the
 * `previous` report, whatever else the bot changed about it, and ends when the bot drops the item.
 */
export function forkBotReport(
  input: Pick<ForkBotReport, "asks" | "owed" | "status" | "due" | "items"> & {
    readonly updates?: ReadonlyArray<typeof ForkBotUpdateInput.Type> | undefined;
    readonly today?: ForkTodayInput | null | undefined;
    readonly briefings?: ReadonlyArray<ForkBriefingIssue> | undefined;
  },
  now: DateTime.Utc,
  previous?: ForkBotReport | null,
): ForkBotReport {
  const line = Array.from(input.status.replace(/\s+/g, " ").trim());
  const nowMs = DateTime.toEpochMillis(now);
  const previousById = new Map(previous?.items?.map((item) => [item.id, item]));
  const resolved = new Map(previous?.resolvedItems?.map((r) => [r.itemId, r.revision]));
  const items = input.items
    ?.filter((item) => {
      const revision = resolved.get(item.id);
      if (!revision) return true;
      // Rewording a completed task cannot reopen it. A follow-up needs its own ID.
      if (item.kind === "do") return false;
      return (
        revision !== forkBotResolution(item).revision && revision !== closedDecision(item).revision
      );
    })
    .map(
      ({
        snoozedUntil: _sent,
        since: _since,
        replySince: _start,
        replyConversationId,
        quiet,
        ...entry
      }) => {
        const previousItem = previousById.get(entry.id);
        const since = previousItem
          ? (previousItem.since ?? previous!.reportedAt)
          : DateTime.formatIso(now);
        const item = {
          ...entry,
          ...forkReplyLink(replyConversationId, previousItem, nowMs),
          since,
          ...((previousItem?.kind === entry.kind ? previousItem.quiet : quiet)
            ? { quiet: true as const }
            : {}),
        };
        const until =
          previousItem && isForkBotItemSnoozed(previousItem, nowMs)
            ? previousItem.snoozedUntil
            : undefined;
        return until === undefined ? item : { ...item, snoozedUntil: until };
      },
    );
  const counts =
    items === undefined
      ? { asks: input.asks, ...(input.owed ? { owed: input.owed } : {}), due: input.due }
      : forkBotItemCounts(items, nowMs);
  const briefings = addForkBriefings(previous?.briefings ?? [], input.briefings ?? [], now);
  const today =
    input.today === undefined
      ? previous?.today
      : input.today && { ...input.today, at: DateTime.formatIso(now) };
  const withdrawnItems = forkBotWithdrawnItems(items, briefings, now, previous);
  return {
    ...counts,
    ...(previous?.resolvedItems ? { resolvedItems: previous.resolvedItems } : {}),
    status:
      line.length > FORK_BOT_STATUS_MAX_LENGTH
        ? `${line
            .slice(0, FORK_BOT_STATUS_MAX_LENGTH - 1)
            .join("")
            .trimEnd()}…`
        : line.join(""),
    ...(items === undefined ? {} : { items }),
    ...forkBotUpdates(input.updates ?? [], now, previous),
    ...(today ? { today } : {}),
    ...(briefings.length ? { briefings } : {}),
    ...(withdrawnItems.length ? { withdrawnItems } : {}),
    reportedAt: DateTime.formatIso(now),
  };
}

/** A dropped item was never asked, so nothing else keeps what it said. */
function forkBotWithdrawnItems(
  items: ReadonlyArray<ForkBotItem> | undefined,
  briefings: ReadonlyArray<ForkBriefing>,
  now: DateTime.Utc,
  previous: ForkBotReport | null | undefined,
): NonNullable<ForkBotReport["withdrawnItems"]> {
  const kept = previous?.withdrawnItems ?? [];
  if (items === undefined) return kept;
  const open = new Set(items.map(({ id }) => id));
  const dropped = (previous?.items ?? []).filter(
    ({ id }) =>
      !open.has(id) &&
      briefings.some((briefing) => forkBriefingNames(briefing, { key: id, itemId: id })),
  );
  if (!dropped.length) return kept;
  const ids = new Set(dropped.map(({ id }) => id));
  return [
    ...kept.filter(({ item }) => !ids.has(item.id)),
    ...dropped.map((item) => ({ item, at: DateTime.formatIso(now) })),
  ].slice(-FORK_BOT_MAX_ITEMS);
}

function forkBotUpdates(
  sent: ReadonlyArray<typeof ForkBotUpdateInput.Type>,
  now: DateTime.Utc,
  previous: ForkBotReport | null | undefined,
): Pick<ForkBotReport, "updates" | "seenUpdates" | "ratedUpdates"> {
  const updates = [...(previous?.updates ?? [])];
  const known = new Set([...(previous?.seenUpdates ?? []), ...updates.map(({ id }) => id)]);
  for (const { text, url, kinds } of sent) {
    const line = text.replace(/\s+/g, " ").trim();
    const id = canonicalJsonDigest([line.toLowerCase(), url ?? null]);
    if (known.has(id)) continue;
    known.add(id);
    updates.push({
      id,
      text: line,
      ...(url ? { url } : {}),
      ...(kinds?.length ? { kinds } : {}),
      at: DateTime.formatIso(now),
    });
  }
  return {
    ...(updates.length ? { updates: updates.slice(-FORK_BOT_MAX_UPDATES) } : {}),
    ...(previous?.seenUpdates ? { seenUpdates: previous.seenUpdates } : {}),
    ...(previous?.ratedUpdates ? { ratedUpdates: previous.ratedUpdates } : {}),
  };
}

/** Only the user acknowledges an update, or is done with a briefing. */
export function acknowledgeForkBotUpdates(
  report: ForkBotReport,
  ids: ReadonlyArray<string>,
  now: DateTime.Utc,
): ForkBotReport {
  const read = new Set(ids);
  const briefings = finishForkBriefings(report.briefings, read, now);
  const finished = briefings === report.briefings ? report : { ...report, briefings };
  const seen = (report.updates ?? []).flatMap(({ id }) => (read.has(id) ? [id] : []));
  if (!seen.length) return finished;
  const updates = report.updates!.filter(({ id }) => !read.has(id));
  const { updates: _updates, ...rest } = finished;
  return {
    ...rest,
    ...(updates.length ? { updates } : {}),
    seenUpdates: [...(report.seenUpdates ?? []), ...seen].slice(-FORK_BOT_MAX_SEEN_UPDATES),
  };
}

/**
 * Rates an update, which acknowledges it, or changes the rating it has. Null takes the rating back
 * and leaves the update unread again. An update another device already cleared cannot be rated.
 */
export function rateForkBotUpdate(
  report: ForkBotReport,
  change: {
    readonly botId: string;
    readonly updateId: string;
    readonly rating: ForkUpdateRating | null;
    readonly reason?: string | undefined;
  },
  now: DateTime.Utc,
): ForkBotReport {
  const { botId, updateId, rating, reason } = change;
  const rated = report.ratedUpdates?.find(({ id }) => id === updateId);
  const others = (report.ratedUpdates ?? []).filter(({ id }) => id !== updateId);
  if (rating === null) {
    if (!rated) return report;
    const { botId: _bot, rating: _rating, reason: _reason, ratedAt: _ratedAt, ...update } = rated;
    const { ratedUpdates: _rated, ...rest } = report;
    return {
      ...rest,
      ...(others.length ? { ratedUpdates: others } : {}),
      updates: [...(report.updates ?? []), update]
        .sort((left, right) => left.at.localeCompare(right.at))
        .slice(-FORK_BOT_MAX_UPDATES),
      seenUpdates: (report.seenUpdates ?? []).filter((id) => id !== updateId),
    };
  }
  const update = rated ?? report.updates?.find(({ id }) => id === updateId);
  if (!update) return report;
  const { id, text, url, kinds, at } = update;
  return {
    ...acknowledgeForkBotUpdates(report, [updateId], now),
    ratedUpdates: [
      ...others,
      {
        id,
        text,
        ...(url ? { url } : {}),
        ...(kinds ? { kinds } : {}),
        at,
        botId,
        rating,
        ...(reason ? { reason } : {}),
        ratedAt: DateTime.formatIso(now),
      },
    ].slice(-FORK_BOT_MAX_RATED_UPDATES),
  };
}

// Validate the entire undo batch against one report before accepting any reply.
// Keep only fingerprints, so a late report cannot reinstate the last batch.
export function resolveForkBotItems(
  report: ForkBotReport | null | undefined,
  resolutions: readonly ForkBotResolution[],
  now: DateTime.Utc,
): ForkBotReport | undefined {
  if (!report?.items || !resolutions.length) return undefined;
  const closed: ForkBotResolution[] = [];
  const ids = new Set<string>();
  for (const { itemId, revision } of resolutions) {
    const matches = report.items.filter((item) => item.id === itemId);
    if (
      ids.has(itemId) ||
      matches.length !== 1 ||
      forkBotResolution(matches[0]!).revision !== revision
    )
      return undefined;
    closed.push(closedDecision(matches[0]!));
    ids.add(itemId);
  }
  const items = report.items.filter((item) => !ids.has(item.id));
  const resolvedItems = [
    ...(report.resolvedItems ?? []).filter((item) => !ids.has(item.itemId)),
    ...closed,
  ].slice(-FORK_BOT_MAX_ITEMS);
  const { snoozes: _snoozes, owed: _owed, ...rest } = report;
  return {
    ...rest,
    ...forkBotItemCounts(items, DateTime.toEpochMillis(now)),
    items,
    resolvedItems,
  };
}

/** Only the user can snooze a logged item. Null or a past date wakes it immediately. */
export function forkBotSnoozeItem(
  report: ForkBotReport,
  change: { readonly itemId: string; readonly snoozedUntil: string | null },
  now: DateTime.Utc,
): ForkBotReport {
  if (!report.items?.some((item) => item.id === change.itemId)) {
    return report;
  }
  const nowMs = DateTime.toEpochMillis(now);
  const items = report.items.map(({ snoozedUntil, ...item }) => {
    const until = item.id === change.itemId ? (change.snoozedUntil ?? undefined) : snoozedUntil;
    return until !== undefined && Date.parse(until) > nowMs
      ? { ...item, snoozedUntil: until }
      : item;
  });
  const { snoozes: _snoozes, owed: _owed, ...rest } = report;
  return { ...rest, ...forkBotItemCounts(items, nowMs), items };
}

/** A report as a client gets it with its thread. The Inbox reads the briefings on their own. */
export function forkBotWireReport(report: ForkBotReport): ForkBotReport {
  if (!report.briefings && !report.today) return report;
  const { briefings, today: _today, withdrawnItems: _withdrawn, ...rest } = report;
  const briefingCount = unreadForkBriefings(briefings).length;
  return briefingCount ? { ...rest, briefingCount } : rest;
}

/** A report as every client's thread list carries it: the counts, never the queue's items. */
export function forkBotShellReport(report: ForkBotReport): ForkBotReport {
  const {
    items: _items,
    resolvedItems: _resolved,
    usedCommitments: _used,
    updates,
    seenUpdates: _seen,
    ratedUpdates: _rated,
    ...counts
  } = forkBotWireReport(report);
  return updates?.length ? { ...counts, updateCount: updates.length } : counts;
}

/** One queue item and the bot thread that reported it. */
export const ForkBotQueueEntry = Schema.Struct({
  threadId: TrimmedNonEmptyString,
  botId: TrimmedNonEmptyString,
  item: ForkBotItem,
});
export type ForkBotQueueEntry = typeof ForkBotQueueEntry.Type;

export const ForkBotQueueResult = Schema.Struct({ entries: Schema.Array(ForkBotQueueEntry) });
export type ForkBotQueueResult = typeof ForkBotQueueResult.Type;

/** The inbox after one `thread.bot.inbox` command: delivered messages out, a new one in once. */
export function forkBotInbox(
  inbox: ReadonlyArray<ForkBotInboxMessage> | undefined,
  change: {
    readonly add?: typeof ForkBotInboxAdd.Type | undefined;
    readonly delivered?: ReadonlyArray<string> | undefined;
  },
  now: DateTime.Utc,
): ReadonlyArray<ForkBotInboxMessage> {
  const delivered = new Set(change.delivered);
  const kept = (inbox ?? []).filter((message) => !delivered.has(message.messageId));
  const { add } = change;
  if (add === undefined || kept.some((message) => message.messageId === add.messageId)) {
    return kept;
  }
  return [...kept, { ...add, sentAt: DateTime.formatIso(now) }];
}
