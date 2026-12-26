import type { ForkBot } from "@t3tools/contracts/forkBots";

import type { EnvironmentThreadShell } from "./shell.ts";

/** A bot file's placement fields, looked up for each bot thread. */
export interface BotGrouping {
  readonly name?: string | undefined;
  readonly group?: string | undefined;
  readonly lead?: boolean | undefined;
  readonly parent?: string | undefined;
}

export interface BotTreeNode<T> {
  /** Names the node's open and revealed state: a group's name, or the bot. */
  readonly key: string;
  /** The bot, or null for a group with no lead. */
  readonly thread: T | null;
  /** Set on a group's top row. */
  readonly group: string | null;
  readonly children: readonly BotTreeNode<T>[];
}

/** Every bot in a node, its own first. */
export function botTreeThreads<T>(node: BotTreeNode<T>): T[] {
  return [...(node.thread === null ? [] : [node.thread]), ...node.children.flatMap(botTreeThreads)];
}

/**
 * Bots under the bot their file names as `parent`, then groups under their lead. A bot whose parent
 * has no thread here stays in its group. Siblings keep the order given.
 */
export function buildBotTree<
  T extends Pick<EnvironmentThreadShell, "environmentId" | "id" | "botId" | "settledOverride">,
>(threads: readonly T[], grouping: (thread: T) => BotGrouping | null): BotTreeNode<T>[] {
  type Node = BotTreeNode<T> & { thread: T; children: BotTreeNode<T>[] };
  const botKey = (thread: T, botId: string | null | undefined) =>
    `bot:${thread.environmentId}:${botId}`;
  const nodes = threads.map((thread): Node => ({
    key: botKey(thread, thread.botId),
    thread,
    group: null,
    children: [],
  }));
  // A settled helper thread that shares a bot never stands in for the bot.
  const live = (candidates: readonly Node[]) =>
    candidates.find(({ thread }) => thread.settledOverride !== "settled") ?? candidates[0];
  // Not Map.groupBy: neither the web app's compile target nor every phone engine promises it.
  const byBot = new Map<string, Node[]>();
  for (const node of nodes) {
    const same = byBot.get(node.key);
    if (same) same.push(node);
    else byBot.set(node.key, [node]);
  }
  const roots: BotTreeNode<T>[] = [];
  const groups = new Map<string, Node[]>();
  for (const node of nodes) {
    const { parent, group } = grouping(node.thread) ?? {};
    const host = parent && live(byBot.get(botKey(node.thread, parent)) ?? []);
    if (host) host.children.push(node);
    else if (group === undefined) roots.push(node);
    else groups.set(group, [...(groups.get(group) ?? []), node]);
  }
  for (const [group, members] of groups) {
    const lead = live(members.filter(({ thread }) => grouping(thread)?.lead === true));
    roots.push({
      key: group,
      thread: lead?.thread ?? null,
      group,
      children: [...(lead?.children ?? []), ...members.filter((member) => member !== lead)],
    });
  }
  return roots;
}

/** The bot and every bot under it: a group's lead stands for the whole group. */
export function forkBotTeam(
  bots: readonly Pick<ForkBot, "id" | "group" | "lead" | "parent">[],
  id: string,
): ReadonlySet<string> {
  const bot = bots.find((entry) => entry.id === id);
  if (bot?.lead && bot.group)
    return new Set(bots.flatMap((entry) => (entry.group === bot.group ? [entry.id] : [])));
  const team = new Set([id]);
  // A set visits what is added while it is walked, so this reaches every depth.
  for (const above of team)
    for (const entry of bots) if (entry.parent === above) team.add(entry.id);
  return team;
}
