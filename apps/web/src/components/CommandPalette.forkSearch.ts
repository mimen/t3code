import { forkBotSearchTeam, forkPaletteBots } from "@t3tools/client-runtime/state/fork-bot-search";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { msg } from "gt-react";
import type { MessageResolver } from "../i18n/messages";
import {
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  filterCommandPaletteGroups,
} from "./CommandPalette.logic";

type FilterInput = Parameters<typeof filterCommandPaletteGroups>[0];

/** The palette's search, with bots as a group of their own. `@` lists only bots. */
export function filterPaletteWithBots(
  input: FilterInput,
  resolve: MessageResolver,
): CommandPaletteGroup[] {
  const { allOptions, ...own } = input;
  if (input.isInSubmenu) {
    const scoped = filterCommandPaletteGroups(own, resolve);
    // A submenu without a match falls back to everything, as upstream's search does.
    if (!allOptions || scoped.length > 0 || input.query.trim().length === 0) return scoped;
    return filterPaletteWithBots(
      { ...input, activeGroups: allOptions.rootGroups, isInSubmenu: false },
      resolve,
    );
  }
  if (input.query.startsWith("@"))
    return forkBotResults(input.threadSearchItems, input.query, resolve);
  const bots = input.threadSearchItems.filter((item) => item.forkBot);
  if (bots.length === 0) return filterCommandPaletteGroups(input, resolve);
  if (input.query.startsWith(">")) return filterCommandPaletteGroups(input, resolve);
  if (foldSearchQuery(input.query).length === 0)
    return [...filterCommandPaletteGroups(input, resolve), ...forkOpenBots(bots, resolve)];
  // On equal matches groups keep their order: suggestions, bots, then threads.
  const suggestions = allOptions?.nestedItems ?? [];
  return filterCommandPaletteGroups(
    {
      ...input,
      ...(allOptions ? { allOptions: { ...allOptions, nestedItems: [] } } : {}),
      activeGroups: [
        ...input.activeGroups,
        ...(suggestions.length > 0
          ? [{ value: "nested-search", label: resolve(msg("Suggestions")), items: suggestions }]
          : []),
        { value: "bots-search", label: resolve(msg("Bots")), items: bots },
      ],
      threadSearchItems: input.threadSearchItems.filter((item) => !item.forkBot),
    },
    resolve,
  );
}

function forkBotResults(
  items: readonly CommandPaletteActionItem[],
  query: string,
  resolve: MessageResolver,
): CommandPaletteGroup[] {
  const candidates = items.flatMap((item) => (item.forkBot ? [{ ...item.forkBot, item }] : []));
  const matches = forkPaletteBots(candidates, query);
  if (!matches?.length) return [];
  const bots = matches.flatMap(({ bot }) => (bot ? [bot] : []));
  const team =
    query.slice(1).trim() &&
    bots.length === matches.length &&
    matches.every(
      ({ item }) => item.threadRef?.environmentId === matches[0]?.item.threadRef?.environmentId,
    )
      ? forkBotSearchTeam(bots, matches.find(({ botParentName }) => botParentName)?.botParentName)
      : undefined;
  return [
    {
      value: "bots-search",
      label: team ? resolve(msg`${{ team }} bots`) : resolve(msg("Bots")),
      items: matches.map(({ item }) => (team ? { ...item, description: null } : item)),
    },
  ];
}

function forkOpenBots(
  items: readonly CommandPaletteActionItem[],
  resolve: MessageResolver,
): CommandPaletteGroup[] {
  const open = items
    .filter((item) => item.forkBot?.openedAt)
    .sort((a, b) => (b.forkBot?.openedAt ?? "").localeCompare(a.forkBot?.openedAt ?? ""));
  return open.length ? [{ value: "open-bots", label: resolve(msg("Open bots")), items: open }] : [];
}
