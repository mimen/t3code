import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";
import { msg, type M } from "gt-i18n";
import type { ComposerContextRecord } from "@t3tools/contracts";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ForkBot, ForkBotsListResult } from "@t3tools/contracts/forkBots";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { botDirectory, botRowState, botSuggestions, openBotChats } from "./forkBotsSection.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import type { EnvironmentThreadShell } from "./shell.ts";

type BotRef = Pick<EnvironmentThreadShell, "environmentId" | "botId">;
export const botEnvironments = (threads: readonly BotRef[]) =>
  [...new Set(threads.flatMap((thread) => (thread.botId ? [thread.environmentId] : [])))]
    .sort()
    .join(",");

export function phoneBotAtoms(
  threadShell: (ref: ScopedThreadRef) => Atom.Atom<BotRef | null>,
  read: (get: Atom.AtomContext, environmentId: EnvironmentId) => ForkBotsListResult | null,
) {
  const lists = Atom.family((ids: string) =>
    Atom.make((get) =>
      ids
        .split(",")
        .filter(Boolean)
        .map((id) => {
          const environmentId = id as EnvironmentId;
          const list = read(get, environmentId);
          return {
            environmentId,
            bots: list?.bots,
            recommendations: list?.recommendations,
          };
        }),
    ),
  );
  const files = Atom.family((ids: string) =>
    Atom.make((get) => {
      const files = new Map<string, ForkBot>();
      for (const { environmentId, bots } of get(lists(ids))) {
        for (const bot of bots ?? []) files.set(`${environmentId}\n${bot.id}`, bot);
      }
      return files;
    }),
  );
  const bot = Atom.family((key: string) =>
    Atom.map(files(key.slice(0, key.indexOf("\n"))), (files) => files.get(key) ?? null),
  );
  const chips = Atom.family(
    (targets: readonly (ScopedThreadRef & { readonly contextId: string })[]) =>
      Atom.make((get) => {
        const identities = new Map<string, ForkBot | null>();
        for (const { environmentId, threadId, contextId } of targets) {
          const thread = get(threadShell({ environmentId, threadId }));
          if (thread?.botId)
            identities.set(contextId, get(bot(`${environmentId}\n${thread.botId}`)));
        }
        return identities;
      }).pipe(Atom.withEquality(Equal.equals)),
  );
  const mentions = (records: readonly ComposerContextRecord[] | undefined) =>
    chips(
      (records ?? []).flatMap((record) =>
        record.kind === "thread" && !("payload" in record)
          ? [
              {
                environmentId: record.environmentId,
                threadId: record.threadId,
                contextId: record.contextId,
              },
            ]
          : [],
      ),
    );
  return { files, bot, lists, mentions };
}

export interface BotChoices {
  readonly forkKeptBots?: readonly string[];
  readonly forkDismissedBots?: readonly string[];
}

export function changeBotChoice(current: BotChoices, key: string, action: string) {
  const kept = (current.forkKeptBots ?? []).filter((id) => id !== key);
  const dismissed = (current.forkDismissedBots ?? []).filter((id) => id !== key);
  return {
    forkKeptBots: action === "keep" ? [key, ...kept] : kept,
    forkDismissedBots: action === "dismiss" ? [key, ...dismissed] : dismissed,
  };
}

export type PhoneBotEntry<T> =
  | {
      readonly kind: "heading";
      readonly key: string;
      readonly label: string;
      readonly count?: number;
      readonly expanded?: boolean;
    }
  | {
      readonly kind: "team";
      readonly key: string;
      readonly name: string;
      readonly count: number;
      readonly expanded: boolean;
    }
  | {
      readonly kind: "bot";
      readonly key: string;
      readonly thread: T;
      readonly subtitle: string | undefined;
      readonly source: string | undefined;
      readonly kept: boolean;
      readonly dismissed: boolean;
    };

/** Snoozed bot chats keep their wake action in Later. A project filter has no Bots section. */
export function phoneChatRest(
  threads: readonly EnvironmentThreadShell[],
  now: string,
  projectFiltered: boolean,
) {
  return projectFiltered
    ? threads
    : threads.filter((thread) => !thread.botId || effectiveSnoozed(thread, { now }));
}

export function phoneBotEntries<T extends EnvironmentThreadShell>(
  bots: readonly T[],
  input: {
    readonly choices?: BotChoices;
    readonly files: ReadonlyMap<string, ForkBot>;
    readonly lists: readonly {
      environmentId: EnvironmentId;
      recommendations: ForkBotsListResult["recommendations"];
    }[];
    readonly nowMs: number;
    readonly routeThreadKey: string | null;
    readonly directory: boolean;
    readonly query: string;
    readonly teams: ReadonlySet<string>;
    readonly collapsed?: ReadonlySet<string>;
    readonly waitingElsewhere?: readonly T[];
    readonly needsAttention: (thread: T) => boolean;
    readonly resolve: M;
  },
) {
  const { files, resolve, query, nowMs } = input;
  const kept = input.choices?.forkKeptBots ?? [];
  const dismissed = input.choices?.forkDismissedBots ?? [];
  const keyOf = (thread: T) => `${thread.environmentId}:${thread.id}`;
  const entries: PhoneBotEntry<T>[] = [];
  const heading = (
    key: string,
    label: string,
    options?: { readonly count?: number; readonly expanded?: boolean },
  ) => entries.push({ kind: "heading", key, label, ...options });
  const add = (thread: T, subtitle?: string, source?: string) =>
    entries.push({
      kind: "bot",
      key: keyOf(thread),
      kept: kept.includes(keyOf(thread)),
      dismissed: dismissed.includes(keyOf(thread)),
      thread,
      subtitle,
      source,
    });
  if (input.directory) {
    const groups = botDirectory(
      bots,
      (thread) => files.get(`${thread.environmentId}\n${thread.botId}`) ?? null,
      query,
    );
    if (!groups.length) heading("empty", resolve(msg("No matching bots")));
    else if (!query.trim()) heading("teams", resolve(msg("Teams")));
    for (const { name, members } of groups) {
      const expanded = !!query.trim() || input.teams.has("team:" + name);
      const label = name || resolve(msg("Other bots"));
      if (query.trim()) heading("team:" + name, label);
      else
        entries.push({
          kind: "team",
          key: "team:" + name,
          name: label,
          count: members.length,
          expanded,
        });
      if (expanded) for (const bot of members) add(bot);
    }
    return entries;
  }
  const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
  const elsewhere = new Set(input.waitingElsewhere);
  const live = bots.filter(
    (thread) => !elsewhere.has(thread) && !effectiveSnoozed(thread, { now }),
  );
  const open = new Set(openBotChats(live));
  const route = live.find((thread) => keyOf(thread) === input.routeThreadKey);
  if (route) open.add(route);
  const waiting = new Set(
    live.filter(
      (thread) =>
        !open.has(thread) &&
        (botRowState(thread, nowMs) === "asking" || input.needsAttention(thread)),
    ),
  );
  if (waiting.size) {
    heading("needs", resolve(msg("Needs you")));
    for (const thread of waiting) add(thread);
  }
  if (open.size) {
    const expanded = !input.collapsed?.has("open");
    heading("open", resolve(msg("Open chats")), { count: open.size, expanded });
    if (expanded) for (const thread of open) add(thread, thread.botReport?.status);
  }
  const suggestions = botSuggestions(bots, input.lists, {
    nowMs,
    routeThreadKey: input.routeThreadKey,
    kept,
    dismissed,
  }).filter(({ thread }) => !elsewhere.has(thread) && !waiting.has(thread) && !open.has(thread));
  if (suggestions.length) {
    const expanded = !input.collapsed?.has("suggested");
    heading("suggested", resolve(msg("Suggested")), { count: suggestions.length, expanded });
    if (expanded) {
      for (const { thread, recommendation } of suggestions) {
        const from =
          recommendation.fromBotId &&
          files.get(`${thread.environmentId}\n${recommendation.fromBotId}`);
        add(
          thread,
          recommendation.reason,
          from ? resolve(msg`From ${{ name: from.name }}`) : undefined,
        );
      }
    }
  }
  if (!entries.length && bots.length) {
    heading("empty", resolve(msg("Choose a bot from All bots to start a chat.")));
  }
  return entries;
}

// Both Android clients draw a subset of SF Symbols from their own bundled glyphs.
const androidFallbacks: Readonly<Record<string, string>> = {
  "book.closed": "doc.text",
  bookmark: "pin",
  "books.vertical": "square.3.layers.3d",
  "plus.forwardslash.minus": "plusminus",
  calendar: "calendar.badge.clock",
  "calendar.badge.checkmark": "calendar.badge.clock",
  checklist: "checkmark.square",
  "list.bullet.clipboard": "list.bullet.indent",
  opticaldisc: "headphones",
  "music.note.list": "headphones",
  hifispeaker: "headphones",
  "pencil.and.ruler": "pencil",
  "waveform.path.ecg": "waveform",
  "wifi.router": "wifi",
  "moon.stars": "moon",
  "note.text": "doc.text",
  paintpalette: "paintbrush",
  "dot.radiowaves.left.and.right": "target",
  "chart.line.uptrend.xyaxis": "chart.bar.xaxis",
  "person.crop.circle.badge.checkmark": "person.fill.checkmark",
  "person.3": "person.2",
  "wrench.adjustable": "wrench.and.screwdriver",
  megaphone: "mic",
};
export function androidBotSymbol(symbol: string | undefined, available: (name: string) => boolean) {
  if (!symbol) return "robot";
  return available(symbol) ? symbol : (androidFallbacks[symbol] ?? "robot");
}
