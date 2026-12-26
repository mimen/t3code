import { isForkBotChatting, type ForkBot } from "@t3tools/contracts/forkBots";
import type { EnvironmentId } from "@t3tools/contracts";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";

export function forkBotMatches(bot: ForkBot, query: string, parentName?: string): boolean {
  const term = foldSearchQuery(query);
  return (
    !term ||
    [bot.name, bot.id, bot.group, parentName].some(
      (field) => field && foldSearchQuery(field).includes(term),
    )
  );
}

export interface ForkPaletteBotIdentity {
  readonly bot?: ForkBot | null;
  readonly botId?: string;
  readonly botParentName?: string;
  readonly openedAt?: string;
}

export function forkPaletteBotIdentity(
  thread: { readonly environmentId: EnvironmentId } & Parameters<typeof isForkBotChatting>[0],
  files: ReadonlyMap<string, ForkBot>,
): ForkPaletteBotIdentity {
  if (!thread.botId) return {};
  const file = (id: string) => files.get(`${thread.environmentId}\n${id}`);
  const bot = file(thread.botId) ?? null;
  const parent = bot?.parent && file(bot.parent);
  return {
    botId: thread.botId,
    bot,
    ...(parent && { botParentName: parent.name }),
    ...(isForkBotChatting(thread) && thread.botChatAt ? { openedAt: thread.botChatAt } : {}),
  };
}

export interface ForkPaletteBot extends ForkPaletteBotIdentity {
  readonly title: string;
}

/** Undefined means an ordinary thread. A null file still represents a bot while its catalog loads. */
export function forkPaletteBots<T extends ForkPaletteBot>(
  items: readonly T[],
  query: string,
): T[] | null {
  if (!query.startsWith("@")) return null;
  const term = foldSearchQuery(query.slice(1));
  return items
    .filter(
      ({ bot, botId, title, botParentName }) =>
        bot !== undefined &&
        (!term ||
          foldSearchQuery(title).includes(term) ||
          (bot
            ? forkBotMatches(bot, term, botParentName)
            : botId && foldSearchQuery(botId).includes(term))),
    )
    .sort(
      (a, b) =>
        Number(foldSearchQuery(b.title).includes(term)) -
          Number(foldSearchQuery(a.title).includes(term)) ||
        (b.openedAt ?? "").localeCompare(a.openedAt ?? ""),
    );
}

/** Name a team only if every result belongs to it. The parent can be a result itself. */
export function forkBotSearchTeam(
  bots: readonly ForkBot[],
  parentName?: string,
): string | undefined {
  if (bots.length < 2) return undefined;
  const parent = bots
    .map((bot) => bot.parent)
    .find((id) => id && bots.every((bot) => bot.id === id || bot.parent === id));
  if (parent) {
    const name = bots.find((bot) => bot.id === parent)?.name ?? parentName;
    if (name) return name;
  }
  const group = bots[0]?.group;
  return group && bots.every((bot) => bot.group === group) ? group : undefined;
}
