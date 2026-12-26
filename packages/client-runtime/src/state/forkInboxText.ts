// oxlint-disable effecttsgo/global-date -- Labels follow the device's own calendar and language.

import { forkBotItemDueMs } from "@t3tools/contracts/forkBots";
import type { ForkInboxFacts, ForkInboxLanding } from "@t3tools/contracts/forkInboxFacts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { readForkPullRequestEnding } from "@t3tools/contracts/forkInboxPullRequest";
import type { ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { type ForkCalendarWords, forkOfferedLabels } from "./forkCalendarText.ts";
import type { ForkInboxLess } from "./forkInboxAtoms.ts";
import { type ForkInboxHistoryEntry, forkInboxTone } from "./forkInboxList.ts";

/** Fork: what the Inbox says about an entry, the same on every client. */

export type ForkInboxQuestionItem = Extract<
  OrchestrationV2TurnItem,
  { type: "user_input_request" }
>;
export type ForkInboxDraftItem = Extract<OrchestrationV2TurnItem, { type: "comma_draft" }>;
export type ForkInboxSecretItem = Extract<OrchestrationV2TurnItem, { type: "secret_request" }>;

export function forkInboxKindLabels(m: M) {
  const kinds: Record<string, { readonly one: string; readonly many: string }> = {
    decision: { one: m(msg("Question")), many: m(msg("Questions")) },
    message: { one: m(msg("Message to send")), many: m(msg("Messages to send")) },
    date: { one: m(msg("Schedule")), many: m(msg("Schedule")) },
    code: { one: m(msg("PR review")), many: m(msg("PR reviews")) },
    command: { one: m(msg("Command")), many: m(msg("Commands")) },
    access: { one: m(msg("Credential")), many: m(msg("Credentials")) },
    review: { one: m(msg("Design review")), many: m(msg("Design reviews")) },
    task: { one: m(msg("Task for you")), many: m(msg("Tasks for you")) },
  };
  // A kind this version does not know is still a question.
  return (category: string) => kinds[category] ?? kinds.decision!;
}

/**
 * Reasons to want less of an update, each read after "Less of": what its bot calls it, or else the
 * usual noise. `typed` is the user's own reason, when that is the one given.
 */
export function forkInboxLessReasons({ update, reason }: ForkInboxLess, m: M) {
  const offered = update.kinds?.length
    ? update.kinds
    : [m(msg("Work I approved")), m(msg("Bot upkeep")), m(msg("Unfinished work"))];
  return { offered, typed: reason !== undefined && !offered.includes(reason) ? reason : undefined };
}

/** A date as the list says it: a time today, a weekday this week, a date beyond that. */
export function forkInboxDueLabel(
  due: string,
  options: {
    readonly nowMs: number;
    readonly locale: string | undefined;
    readonly formatTime: (iso: string) => string;
    /** Beside a title, with room for the day and the time. */
    readonly full?: boolean | undefined;
    readonly m: M;
  },
) {
  const { nowMs, m, full } = options;
  const at = new Date(forkBotItemDueMs(due));
  const now = new Date(nowMs);
  const hasTime = due.length > 10;
  const time = hasTime ? options.formatTime(at.toISOString()).replace(/:00(?=\s?[AP]M)/i, "") : "";
  if (at.toDateString() === now.toDateString())
    return time ? (full ? m(msg`Today ${{ time }}`) : time) : m(msg("Today"));
  const soon = at > now && forkInboxTone(due, nowMs) !== "far";
  const day = at.toLocaleDateString(
    options.locale,
    soon ? { weekday: "short" } : { month: "short", day: "numeric" },
  );
  return time && (soon || full) ? `${day} ${time}` : day;
}

export type ForkInboxOutcomeTone = "done" | "quiet" | "late";
export interface ForkInboxOutcomeLabel {
  readonly label: string;
  readonly icon: "check" | "minus" | "hourglass" | "send";
  readonly tone: ForkInboxOutcomeTone;
}

/** How a closed entry ended, in the history. */
export function forkInboxOutcomeLabels(m: M) {
  const row = (
    label: string,
    icon: ForkInboxOutcomeLabel["icon"],
    tone: ForkInboxOutcomeTone,
  ): ForkInboxOutcomeLabel => ({ label, icon, tone });
  const outcomes: Record<string, ForkInboxOutcomeLabel> = {
    answered: row(m(msg("Answered")), "check", "done"),
    settled: row(m(msg({ context: "an inbox item the bot closed" })`Settled`), "check", "done"),
    done: row(m(msg({ context: "a task the user finished" })`Done`), "check", "done"),
    handed_back: row(m(msg("Handed back")), "minus", "quiet"),
    dismissed: row(m(msg("Dismissed")), "minus", "quiet"),
    withdrawn: row(m(msg("Withdrawn")), "minus", "quiet"),
    expired: row(m(msg("Expired")), "hourglass", "late"),
    approved: row(
      m(msg({ context: "a pull request that waits to land" })`Approved`),
      "check",
      "done",
    ),
    merged: row(m(msg({ context: "pull request state" })`Merged`), "check", "done"),
    sending: row(m(msg("Sending")), "send", "quiet"),
    sent: row(m(msg("Sent")), "send", "done"),
    delivered: row(m(msg("Delivered")), "send", "done"),
    unknown: row(m(msg("Not confirmed")), "send", "quiet"),
    replied: row(m(msg("You replied")), "check", "done"),
    discarded: row(m(msg("Discarded")), "minus", "quiet"),
  };
  return (outcome: string) => outcomes[outcome] ?? row(m(msg("Closed")), "minus", "quiet");
}

function isYesterday(date: Date, nowMs: number) {
  const before = new Date(nowMs);
  before.setDate(before.getDate() - 1);
  return date.toDateString() === before.toDateString();
}

/** When something happened, as its history says it: "Today 9:12 AM", "Dec 19 4:10 PM". */
export function forkInboxStamp(
  iso: string,
  options: {
    readonly nowMs: number;
    readonly locale: string | undefined;
    readonly formatTime: (iso: string) => string;
    readonly m: M;
  },
) {
  const { nowMs, m } = options;
  const date = new Date(iso);
  const time = options.formatTime(iso);
  if (date.toDateString() === new Date(nowMs).toDateString()) return m(msg`Today ${{ time }}`);
  if (isYesterday(date, nowMs)) return m(msg`Yesterday ${{ time }}`);
  return `${date.toLocaleDateString(options.locale, { month: "short", day: "numeric" })} ${time}`;
}

/** What closed, under the day it closed. `rows` come newest first. */
export function forkInboxHistoryDays(
  rows: readonly ForkInboxHistoryEntry[],
  options: {
    readonly nowMs: number;
    readonly locale: string | undefined;
    /** Names yesterday, rather than giving its weekday. */
    readonly yesterday?: boolean;
    readonly m: M;
  },
) {
  const { nowMs, locale, m } = options;
  const dayOf = (iso: string) => {
    const date = new Date(iso);
    if (date.toDateString() === new Date(nowMs).toDateString()) return m(msg("Today"));
    if (options.yesterday && isYesterday(date, nowMs)) return m(msg("Yesterday"));
    const recent = nowMs - date.getTime() < 6 * 24 * 60 * 60 * 1_000;
    return date.toLocaleDateString(
      locale,
      recent ? { weekday: "long" } : { month: "long", day: "numeric" },
    );
  };
  const days = new Map<string, ForkInboxHistoryEntry[]>();
  for (const row of rows) {
    const day = dayOf(row.closedAt);
    const entries = days.get(day);
    if (entries) entries.push(row);
    else days.set(day, [row]);
  }
  return Array.from(days, ([day, entries]) => ({ day, entries }));
}

const PHONE = /^\+?[\d\s().-]{7,}(?:\s*(?:x|ext\.?)\s*\d+)?$/i;
/** A North American number as people write it. Any other stays as it was given. */
export function forkPhoneNumber(value: string): string {
  if (!PHONE.test(value)) return value;
  const digits = value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return digits.length === 10
    ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
    : value;
}

const PLACE = /\b(?:address|where|location|place|venue|directions)\b/i;
const LINK = /^https?:\/\/\S+$/i;

/** A number to call, a place to find or a page to open gets its button beside it. */
export function forkInboxFactAction(
  label: string,
  value: string,
): { readonly type: "call" | "open" | "directions"; readonly href: string } | null {
  if (PHONE.test(value)) return { type: "call", href: `tel:${value.replace(/[^\d+]/g, "")}` };
  if (LINK.test(value)) return { type: "open", href: value };
  if (PLACE.test(label))
    return {
      type: "directions",
      href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value)}`,
    };
  return null;
}

export const forkTaskNotesPlaceholder = (hint: string | undefined, m: M) =>
  hint ? m(msg`Optional · ${{ hint }}`) : m(msg("Optional"));

export const forkInboxFactLines = (facts: ForkInboxFacts["facts"]) =>
  (facts ?? []).map(({ label, value }) => ({
    label,
    lines: typeof value === "string" ? [value] : value,
  }));

const LAST_IMAGE = /\n\s*(!\[[^\]]*\]\([^)\s]+\))\s*$/;

/** Context that ends in one picture shows it beside what is asked about it. */
export function splitForkInboxPicture(context: string) {
  const picture = LAST_IMAGE.exec(context);
  return picture
    ? { text: context.slice(0, picture.index), picture: picture[1]! }
    : { text: context, picture: null };
}

/**
 * What a new thread needs to know, with the bot's words marked as the bot's. The card holds only
 * the last step, so the thread is sent to the bot's own history and has to pass all of it on.
 */
export function forkInboxThreadBrief(
  entry: { readonly title: string; readonly threadId: ThreadId },
  bot: string,
  item: OrchestrationV2TurnItem,
) {
  const said =
    item.type === "user_input_request"
      ? item.questions.flatMap((question) => [
          question.question,
          question.forkContext ?? "",
          question.options.map((option) => `- ${option.label}: ${option.description}`).join("\n"),
        ])
      : item.type === "comma_draft"
        ? [`Draft to ${item.recipientName}:`, item.text, item.forkContext ?? ""]
        : item.type === "secret_request"
          ? [
              `It asks for a secret: ${item.label}`,
              item.reason,
              "Never ask for the value in chat. I enter it on the bot's own card.",
            ]
          : [];
  const talk =
    item.type === "user_input_request" || item.type === "comma_draft" ? item.forkTalk : undefined;
  const exchange = (talk?.messages ?? []).flatMap(({ from, text }) =>
    text.trim() && from !== "t3" ? [`${from === "user" ? "Me" : bot}: ${text}`] : [],
  );
  const drafts = (talk?.drafts ?? []).map(({ text }, index) => `Draft ${index + 1}:\n${text}`);
  return [
    `I'm taking this over from the ${bot} bot: ${entry.title}`,
    `Get the whole story first. Below is only the last thing ${bot} wrote. Search its thread for everything about this, back to where it started (t3_thread_search and t3_thread_read, thread ${entry.threadId}). Read the messages, files, notes and links it used, and check what has changed since.`,
    `Then hand it all over to me here. I have not read any of it, so give me the full detail and not a summary:
- What this is, how it started, and everything done so far, with dates.
- What I already said or decided about it, in my own words.
- Every draft, message and piece of copy in full, as it stands now. Show pictures here.
- Who is involved, what each person last said, and what they are waiting for.
- The numbers, dates, links and files I need.
- What is still open, what you could not confirm, and what you would do next.`,
    "I should be able to finish this without opening the other thread. After that, wait for me before you send, change or spend anything.",
    `From ${bot}:`,
    ...said,
    ...(exchange.length ? [`What ${bot} and I said about it in my Inbox:`, ...exchange] : []),
    ...(drafts.length ? ["How the message read before:", ...drafts] : []),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The user approved it and its bot landed it, so neither gets credit for the other's part. */
function forkInboxLandingLine({ number: pullRequest, headSha, endedAs }: ForkInboxLanding, m: M) {
  const number = String(pullRequest);
  if (endedAs === "merged") return m(msg`Approved #${{ number }} to land. It has merged`);
  if (endedAs) return m(msg`Approved #${{ number }} to land. It was closed without merging`);
  return m(
    msg`Approved #${{ number }} to land at ${{ sha: headSha.slice(0, 7) }}. Waiting to land`,
  );
}

/** A closed request: what was chosen, whether it can be taken back, and what happened to it. */
export function forkInboxClosing(
  item: ForkInboxQuestionItem,
  options: {
    readonly bot: string;
    readonly fromHistory: boolean;
    readonly m: M;
    /** How this app writes a time. */
    readonly clock?: Pick<ForkCalendarWords, "locale" | "hour12"> | undefined;
  },
) {
  const { bot, m, clock } = options;
  const question = item.questions[0];
  const raw = question && item.questionAnswer?.answers[question.id];
  const settledAs = item.forkSettledAs;
  // What was typed is in the exchange. The reading says what it came to.
  const chosen = settledAs
    ? []
    : item.forkOffered
      ? forkOfferedLabels(item.forkOffered, { locale: undefined, hour12: true, ...clock, m })
      : typeof raw === "string"
        ? [raw]
        : Array.isArray(raw)
          ? raw.map(String)
          : [];
  const landing = item.forkLanding;
  const pullRequest = landing
    ? { state: landing.endedAs ?? "approved", number: landing.number }
    : chosen.length === 1
      ? readForkPullRequestEnding(chosen[0])
      : null;
  const ending = settledAs
    ? m(msg`Settled as: ${{ reading: settledAs }}`)
    : item.forkExpired
      ? m(msg("Expired. Nothing was done"))
      : item.status === "cancelled"
        ? item.forkResolvedBy === "agent"
          ? item.title
            ? m(msg`Withdrawn: ${{ reason: item.title }}`)
            : m(msg("Withdrawn"))
          : m(msg("Dismissed"))
        : landing
          ? forkInboxLandingLine(landing, m)
          : pullRequest
            ? pullRequest.state === "merged"
              ? m(msg`Merged #${{ number: String(pullRequest.number) }}`)
              : m(msg`Closed #${{ number: String(pullRequest.number) }} without merging`)
            : m(msg`Answered: ${{ answer: chosen.join(", ") }}`);
  const by =
    item.forkResolvedBy === "agent"
      ? bot
      : item.forkResolvedBy === "system"
        ? "T3 Code"
        : m(msg("You"));
  return {
    chosen,
    /** What could be picked. Times that were offered stand on their own, whatever was suggested. */
    options: item.forkOffered ? [] : (question?.options ?? []),
    ending: item.completedAt
      ? { at: DateTime.formatIso(item.completedAt), by, text: ending }
      : undefined,
    /** A pull request's own end closed it, which no option says. */
    ended: pullRequest !== null,
    /** Its bot read the user's words, so the item itself can come back as it was. */
    settledAs,
    canTakeBack:
      options.fromHistory &&
      question?.forkRevision !== undefined &&
      !question.forkSignInInstanceId &&
      !item.forkExpired &&
      !item.forkReopenedAs &&
      (!pullRequest || pullRequest.state === "approved") &&
      item.forkResolvedBy !== "agent" &&
      item.forkResolvedBy !== "system",
    /** Answers that were typed rather than picked. */
    typed: pullRequest
      ? []
      : chosen.filter(
          (answer) =>
            !question?.options.some((option) => (option.value ?? option.label) === answer),
        ),
  };
}

/** Each wording a request went through, oldest first. */
export function forkInboxVersions(item: ForkInboxQuestionItem, m: M) {
  return [...(item.forkPriorQuestions ?? []), ...item.questions.slice(0, 1)].map(
    (version, index) => ({
      id: version.id,
      // A reported item names no author. It started when its bot first reported it.
      at:
        version.forkAuthor?.at ??
        (index === 0 && item.startedAt ? DateTime.formatIso(item.startedAt) : undefined),
      text:
        index === 0
          ? m(msg`Asked: ${{ question: version.question }}`)
          : m(msg`Revised: ${{ question: version.question }}`),
    }),
  );
}
