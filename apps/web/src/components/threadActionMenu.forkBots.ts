import type { ContextMenuItem } from "@t3tools/contracts";
import type { ForkBotsListResult } from "@t3tools/contracts/forkBots";
import { forkOwnerMenuId } from "@t3tools/client-runtime/thread-row-layout";
import { forkBotTeam } from "@t3tools/client-runtime/state/fork-bots-section";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";
import type { ThreadActionMenuId } from "./threadActionMenu.logic";

export type ForkBotMenuId =
  | "bot"
  | "bot:none"
  | "bot:make"
  | "bot:here"
  | "bot:here-group"
  | `bot:set:${string}`
  | "bot-threads"
  | `bot-thread:${string}`
  | "bot:collaborators"
  | `fork-owner:${string}`;

export interface ForkBotMenuState {
  readonly current: string | null;
  readonly hereDisabled?: boolean;
  /** Null until the environment answers, or when it cannot list bots. */
  readonly list: ForkBotsListResult | null;
  /** The open threads this bot thread owns, newest first. */
  readonly owned?: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  /** fork: collab. The bots that own this thread, then those that could. */
  readonly owners?: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly owns: boolean;
  }>;
}

export function forkBotMenuItems(
  state: ForkBotMenuState | undefined,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<ForkBotMenuId>> {
  if (state === undefined) return [];
  const bots = state.list?.bots ?? [];
  const current = bots.find((bot) => bot.id === state.current);
  const leadsGroup = current !== undefined && forkBotTeam(bots, current.id).size > 1;
  const collaborators = state.owners ?? [];
  const hint =
    state.list === null
      ? resolve(msg("Loading bots…"))
      : state.list.directory === null
        ? resolve(msg("Set a bots directory in Settings"))
        : undefined;
  return [
    ...(state.current && !state.hereDisabled
      ? [{ id: "bot:here" as const, label: resolve(msg("Start /here")), icon: "message-square" }]
      : []),
    ...(leadsGroup && !state.hereDisabled
      ? [
          {
            id: "bot:here-group" as const,
            label: resolve(msg("Start /here with group…")),
            icon: "list-tree",
          },
        ]
      : []),
    {
      id: "bot",
      label: state.current
        ? resolve(msg({ context: "submenu: the standing job a thread runs" })`Bot`)
        : resolve(msg("Bots")),
      icon: "bot",
      ...(hint === undefined || collaborators.length > 0
        ? {
            children:
              state.current === null
                ? [
                    ...(collaborators.length
                      ? [
                          {
                            id: "bot:collaborators" as const,
                            label: resolve(msg("Collaborators")),
                            disabled: true,
                          },
                        ]
                      : []),
                    ...collaborators.map((bot) => ({
                      id: forkOwnerMenuId(bot.id),
                      label: bot.title,
                      checked: bot.owns,
                    })),
                    {
                      id: "bot:make",
                      label: resolve(msg("Make this thread a bot…")),
                      separatorBefore: collaborators.length > 0,
                    },
                  ]
                : // A bot thread names its bot but offers only No bot: one stray click on a
                  // same-named row once moved a live bot onto another bot's brief.
                  [
                    {
                      id: `bot:set:${state.current}` as const,
                      label: bots.find((bot) => bot.id === state.current)?.name ?? state.current,
                      checked: true,
                      disabled: true,
                    },
                    {
                      id: "bot:none" as const,
                      label: resolve(msg("No bot")),
                      separatorBefore: true,
                    },
                  ],
          }
        : { disabled: true, detail: hint }),
    },
    ...(state.owned && state.owned.length > 0
      ? [
          {
            id: "bot-threads" as const,
            label: resolve(msg({ context: "submenu: the threads a bot owns" })`Threads`),
            icon: "message-square",
            children: state.owned.map((thread) => ({
              id: `bot-thread:${thread.id}` as const,
              label: thread.title,
            })),
          },
        ]
      : []),
  ];
}

/** The header menu and palette list the entries above Copy link, a sidebar row after Organize. */
export type ForkBotMenuPlace = "header" | "sidebar";

/** A built thread menu with the bot entries added. */
export function withForkBotItems(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
  state: ForkBotMenuState,
  options: {
    readonly canOperate: boolean;
    readonly place: ForkBotMenuPlace;
    readonly resolve?: MessageResolver;
  },
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  const { canOperate, place, resolve } = options;
  const entries = forkBotMenuItems(state, resolve).map(
    ({ icon, ...item }): ContextMenuItem<ThreadActionMenuId> => ({
      ...item,
      // The sidebar's menu is text only.
      ...(icon !== undefined && place === "header" ? { icon } : {}),
      // Upstream disables what needs the operate scope the same way.
      ...(canOperate
        ? {}
        : {
            disabled: true,
            ...(item.children
              ? { children: item.children.map((child) => ({ ...child, disabled: true })) }
              : {}),
          }),
    }),
  );
  const rename = items.findIndex((item) => item.id === "rename");
  const next = items.findIndex((item, index) =>
    place === "header" ? item.id === "copy-thread" : index > rename && item.separatorBefore,
  );
  const at = next === -1 ? items.length : next;
  return [...items.slice(0, at), ...entries, ...items.slice(at)];
}

export type ForkBotMenuAction =
  | { readonly kind: "set"; readonly botId: null }
  | { readonly kind: "make" }
  | { readonly kind: "here"; readonly group: boolean }
  /** Opens a thread this bot owns. */
  | { readonly kind: "open"; readonly threadId: string }
  /** A pick that would move a bot thread to another bot; it does nothing. */
  | { readonly kind: "ignore" };

/** What a Bot submenu id does on a thread with `current` bot, or undefined for any other id. */
export function forkBotMenuAction(
  id: string,
  current: string | null | undefined,
): ForkBotMenuAction | undefined {
  if (id === "bot:here" || id === "bot:here-group")
    return current ? { kind: "here", group: id === "bot:here-group" } : { kind: "ignore" };
  if (id === "bot:make") return { kind: "make" };
  if (id.startsWith("bot-thread:"))
    return { kind: "open", threadId: id.slice("bot-thread:".length) };
  if (id === "bot:none") return { kind: "set", botId: null };
  return id.startsWith("bot:set:") ? { kind: "ignore" } : undefined;
}
