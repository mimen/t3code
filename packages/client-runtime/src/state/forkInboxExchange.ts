// oxlint-disable effecttsgo/global-date -- Labels follow the device's own calendar and language.

import type { ChatAttachment } from "@t3tools/contracts";
import type { ForkInboxTalkMessage } from "@t3tools/contracts/forkInboxTalk";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { ForkInboxOutgoing } from "./forkInboxSession.ts";
import type { ForkInboxDraftItem, ForkInboxQuestionItem } from "./forkInboxText.ts";

/** Fork: what was said about an Inbox item, and what of it changed since, the same on every client. */

export type ForkInboxTalkItem = ForkInboxQuestionItem | ForkInboxDraftItem;

interface Pictures {
  /** The one picture that was replaced by `after`. */
  readonly before: string | null;
  readonly after: readonly string[];
}

type Speaker = "user" | "bot" | "t3";
const speakerOf = (from: string): Speaker => (from === "user" || from === "t3" ? from : "bot");

export interface ForkInboxSaid {
  readonly id: string;
  readonly from: Speaker;
  readonly text: string;
  readonly at: string;
  readonly attachments: readonly ChatAttachment[];
  readonly pictures: Pictures;
  readonly note?: string | undefined;
  /** Only this device has it so far. */
  readonly outgoing?: ForkInboxOutgoing | undefined;
}

export interface ForkInboxExchange {
  /** Folded away, oldest first. */
  readonly earlier: readonly ForkInboxSaid[];
  /** The user's last message and what came of it. */
  readonly latest: readonly ForkInboxSaid[];
  /** The bot has the item since then. */
  readonly workingSince: string | null;
}

const IMAGE = /!\[[^\]]*\]\((<[^>]+>|[^)\s]+)/g;
const NO_PICTURES: Pictures = { before: null, after: [] };

function picturesOf(question: OrchestrationV2UserInputQuestion | undefined): readonly string[] {
  if (!question) return [];
  const markdown = [
    question.forkContext ?? "",
    ...question.options.map(({ preview }) => preview ?? ""),
  ].join("\n");
  return [
    ...new Set(Array.from(markdown.matchAll(IMAGE), ([, url]) => url!.replace(/^<|>$/g, ""))),
  ];
}

const versionsOf = (item: ForkInboxTalkItem) =>
  item.type === "comma_draft"
    ? []
    : [...(item.forkPriorQuestions ?? []), ...item.questions.slice(0, 1)];

function picturesOfWord(
  item: ForkInboxTalkItem,
  word: ForkInboxTalkMessage,
  before: ForkInboxTalkMessage | undefined,
): Pictures {
  if (word.from !== "bot" || !before || word.revision <= before.revision) return NO_PICTURES;
  const versions = versionsOf(item);
  const at = (revision: number) =>
    picturesOf(versions.find(({ forkRevision }) => forkRevision === revision));
  const [old, next] = [at(before.revision), at(word.revision)];
  const after = next.filter((picture) => !old.includes(picture));
  const gone = old.filter((picture) => !next.includes(picture));
  return { before: after.length === 1 && gone.length === 1 ? gone[0]! : null, after };
}

export function forkInboxExchange(
  item: ForkInboxTalkItem | null,
  outgoing: readonly ForkInboxOutgoing[],
): ForkInboxExchange {
  const talk = item?.forkTalk;
  const messages = talk?.messages ?? [];
  const known = new Set(messages.map(({ id }) => id));
  const local = outgoing.filter(({ messageId }) => !known.has(messageId));
  const said: ForkInboxSaid[] = [
    ...messages.map((message, index) => ({
      id: message.id,
      from: speakerOf(message.from),
      text: message.text,
      at: message.at,
      attachments: message.attachments ?? [],
      pictures: item ? picturesOfWord(item, message, messages[index - 1]) : NO_PICTURES,
      note: message.note,
    })),
    ...local.map((message) => ({
      id: message.messageId,
      from: "user" as const,
      text: message.text,
      at: message.at,
      attachments: message.attachments ?? [],
      pictures: NO_PICTURES,
      outgoing: message,
    })),
  ];
  const last = said.findLastIndex(({ from }) => from === "user");
  const sending = local.find(({ phase }) => phase === "sending" || phase === "sent");
  return {
    earlier: last > 0 ? said.slice(0, last) : [],
    latest: said.slice(Math.max(last, 0)),
    workingSince: talk?.waitingSince ?? sending?.at ?? null,
  };
}

/** Why T3 brought an item back without its bot having dealt with it. */
export function forkInboxNoteLabel(note: string | undefined, m: M): string {
  switch (note) {
    case "stopped":
      return m(msg("Stopped before it finished. This is as it was."));
    case "limited":
      return m(msg("Ran into a usage limit before it finished. This is as it was."));
    default:
      return m(msg("Something went wrong before it finished. This is as it was."));
  }
}

/** The mark on an item its bot sent back, until it is opened. */
export function forkInboxNewsLabel(news: string | undefined, m: M): string | null {
  switch (news) {
    case undefined:
      return null;
    case "changed":
      return m(msg({ context: "the bot rewrote this inbox item" })`Changed`);
    case "unfinished":
      return m(msg({ context: "the bot stopped before it was done" })`Not finished`);
    default:
      return m(msg({ context: "the bot answered the user" })`Replied`);
  }
}

/** `14s`, `3m`, `1h 5m`: how long a bot has had an item. */
export function forkInboxElapsed(sinceIso: string, nowMs: number): string {
  const seconds = Math.max(0, Math.floor((nowMs - Date.parse(sinceIso)) / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * What the item said when the user last wrote about it, if its bot has changed it since. Acting on
 * it or writing again makes the current words the ones the user knows.
 */
export function forkInboxBefore(
  item: ForkInboxTalkItem,
): { readonly context: string; readonly text: string | null } | null {
  const talk = item.forkTalk;
  const known = talk?.messages.findLast(({ from }) => from === "user")?.revision;
  if (!talk || talk.waitingSince || known === undefined) return null;
  if (item.type === "comma_draft") {
    const draft = talk.drafts?.[known - 1];
    return draft ? { context: draft.context ?? "", text: draft.text } : null;
  }
  const versions = versionsOf(item);
  if ((versions.at(-1)?.forkRevision ?? 1) <= known) return null;
  const version = versions.find(({ forkRevision }) => forkRevision === known);
  return version ? { context: version.forkContext ?? "", text: null } : null;
}

export interface ForkInboxTintPart {
  /** Where it starts in the text. */
  readonly at: number;
  readonly text: string;
  readonly fresh: boolean;
}

const TOKEN = /\s+|[\p{L}\p{N}'’]+|[^\s\p{L}\p{N}'’]/gu;
const SPACE = /^\s+$/;
const WORD = /[\p{L}\p{N}]/u;
/** Past this many comparisons the changed part is marked as a whole. */
const MAX_CELLS = 1_000_000;

function commonWords(before: readonly string[], after: readonly string[]): boolean[] {
  const kept = after.map(() => false);
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start])
    kept[start++] = true;
  let [oldEnd, newEnd] = [before.length, after.length];
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    kept[--newEnd] = true;
    oldEnd--;
  }
  const [rows, columns] = [oldEnd - start, newEnd - start];
  if (rows === 0 || columns === 0 || rows * columns > MAX_CELLS) return kept;
  const width = columns + 1;
  const lengths = new Uint32Array((rows + 1) * width);
  for (let row = rows - 1; row >= 0; row--)
    for (let column = columns - 1; column >= 0; column--)
      lengths[row * width + column] =
        before[start + row] === after[start + column]
          ? lengths[(row + 1) * width + column + 1]! + 1
          : Math.max(lengths[(row + 1) * width + column]!, lengths[row * width + column + 1]!);
  for (let row = 0, column = 0; row < rows && column < columns;) {
    if (before[start + row] === after[start + column]) {
      kept[start + column] = true;
      row++;
      column++;
    } else if (lengths[(row + 1) * width + column]! >= lengths[row * width + column + 1]!) row++;
    else column++;
  }
  return kept;
}

/**
 * The new text in pieces, marked where it says something the old one did not. A sentence that is
 * mostly new is marked whole, since a few words it happens to share would only speckle it.
 */
export function forkInboxTint(before: string, after: string): readonly ForkInboxTintPart[] {
  const words = (text: string) => (text.match(TOKEN) ?? []).filter((token) => !SPACE.test(token));
  const tokens = after.match(TOKEN) ?? [];
  const next = tokens.filter((token) => !SPACE.test(token));
  const kept = commonWords(words(before), next);
  for (let start = 0; start < next.length;) {
    let end = start;
    while (end < next.length - 1 && !/^[.!?]$/.test(next[end]!)) end++;
    const own = next
      .slice(start, end + 1)
      .flatMap((word, index) => (WORD.test(word) ? [index] : []));
    const fresh = own.filter((index) => !kept[start + index]).length;
    if (fresh * 2 > own.length) kept.fill(false, start, end + 1);
    start = end + 1;
  }
  const parts: { at: number; text: string; fresh: boolean }[] = [];
  let at = 0;
  let offset = 0;
  for (const token of tokens) {
    const space = SPACE.test(token);
    // A gap is marked only between two marked words of one line.
    const fresh = space
      ? !token.includes("\n") && at > 0 && at < next.length && !kept[at - 1] && !kept[at]
      : !kept[at++];
    const last = parts.at(-1);
    if (last?.fresh === fresh) last.text += token;
    else parts.push({ at: offset, text: token, fresh });
    offset += token.length;
  }
  return parts;
}

/** "Just now", "2m ago", "Yesterday": when something was said, beside who said it. */
export function forkInboxAgo(
  iso: string,
  options: { readonly nowMs: number; readonly locale: string | undefined; readonly m: M },
): string {
  const { nowMs, m } = options;
  const at = new Date(iso);
  const minutes = Math.floor((nowMs - at.getTime()) / 60_000);
  if (minutes < 1) return m(msg("Just now"));
  if (minutes < 60) return m(msg`${{ count: minutes }}m ago`);
  const today = new Date(nowMs);
  if (at.toDateString() === today.toDateString())
    return m(msg`${{ count: Math.floor(minutes / 60) }}h ago`);
  today.setDate(today.getDate() - 1);
  if (at.toDateString() === today.toDateString()) return m(msg("Yesterday"));
  return at.toLocaleDateString(options.locale, { month: "short", day: "numeric" });
}
