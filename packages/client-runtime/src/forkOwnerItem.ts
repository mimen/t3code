import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import type { ForkBot } from "@t3tools/contracts/forkBots";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { forkOwnerThreadIds } from "@t3tools/contracts/forkCollab";

import type { StoredSidebarRowLayout } from "./threadRowLayout.ts";

type OwnedThread = {
  readonly id: ThreadId;
  readonly botId?: string | null | undefined;
  readonly ownerBotThreadId?: ThreadId | null | undefined;
  readonly coOwnerBotThreadIds?: ReadonlyArray<ThreadId> | undefined;
};

type OwnerBot = Pick<ForkBot, "name" | "icon" | "color">;

const SAMPLE_OWNERS = new Map<string, OwnerBot>([
  ["preview-owner-ads", { name: "Ads", icon: "megaphone", color: "#e05194" }],
  ["preview-owner-events", { name: "Events", icon: "umbrella", color: "#884dff" }],
  ["preview-owner-graphics", { name: "Graphics", icon: "palette", color: "#d97706" }],
]);
const SAMPLE_OWNER_IDS = [...SAMPLE_OWNERS.keys()] as ThreadId[];
const SAMPLE_THREAD_OWNERS = new Map<string, readonly ThreadId[]>([
  ["preview-thread-0", SAMPLE_OWNER_IDS],
  ["preview-thread-2", SAMPLE_OWNER_IDS.slice(0, 1)],
  ["preview-thread-3", SAMPLE_OWNER_IDS.slice(1, 2)],
]);

/** The bot a settings preview's sample thread names as an owner. */
export const forkSampleOwner = (ownerId: ThreadId) => SAMPLE_OWNERS.get(ownerId) ?? null;

const NO_OWNERS: readonly ThreadId[] = [];

/** The bot threads that own a thread. A bot's own thread has none: its owner only launched it. */
export function forkThreadOwnerIds(thread: OwnedThread): readonly ThreadId[] {
  if (thread.botId) return NO_OWNERS;
  const owners = forkOwnerThreadIds(thread);
  if (owners.length > 0) return owners;
  return SAMPLE_THREAD_OWNERS.get(thread.id) ?? NO_OWNERS;
}

type OwnerCandidate = {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
  readonly botId: string | null;
  readonly archivedAt: string | null;
};

// Every row builds this menu, so the fleet is sorted once for each version of the thread list.
const botsByName = new WeakMap<readonly OwnerCandidate[], readonly OwnerCandidate[]>();
function namedBots(threads: readonly OwnerCandidate[]) {
  let bots = botsByName.get(threads);
  if (bots === undefined) {
    bots = threads
      .filter((thread) => thread.botId !== null)
      .sort((left, right) => left.title.localeCompare(right.title));
    botsByName.set(threads, bots);
  }
  return bots;
}

/** What a thread's Bots menu lists: its owners first, then every other live bot, by name. */
export function forkOwnerChoices(
  threads: readonly OwnerCandidate[],
  thread: OwnedThread & { readonly environmentId: EnvironmentId },
) {
  if (thread.botId) return [];
  const owners = new Set(forkThreadOwnerIds(thread));
  const choices = namedBots(threads)
    .filter((bot) => bot.environmentId === thread.environmentId)
    .filter((bot) => bot.archivedAt === null || owners.has(bot.id))
    .map((bot) => ({ id: bot.id, title: bot.title, owns: owners.has(bot.id) }));
  return [...choices.filter((bot) => bot.owns), ...choices.filter((bot) => !bot.owns)];
}

const OWNER_MENU = "fork-owner:";
export const forkOwnerMenuId = (threadId: string) => `${OWNER_MENU}${threadId}` as const;
/** The change picking this Bots menu id makes, or null for any other id. */
export function forkOwnerMenuEdit(id: string, thread: OwnedThread) {
  if (!id.startsWith(OWNER_MENU)) return null;
  const ownerBotThreadId = id.slice(OWNER_MENU.length) as ThreadId;
  const change = forkThreadOwnerIds(thread).includes(ownerBotThreadId) ? "remove" : "add";
  return { change, ownerBotThreadId } as const;
}

/** In older layouts, put owners before the other items on the bottom line. */
export function forkOwnerStoredLayout(
  stored: StoredSidebarRowLayout,
  defaults: Readonly<Record<string, ReadonlyArray<string> | undefined>>,
): StoredSidebarRowLayout {
  const has = (values: ReadonlyArray<string>) =>
    values.some((value) => value.split(":")[0] === "owner");
  const values = Object.values(stored).flat();
  if (values.length === 0 || has(values) || !has(defaults.bottom ?? [])) return stored;
  // An explicitly empty bottom line would reserve a whole extra row on every fixed-height card.
  if (stored.bottom?.length === 0) {
    for (const line of ["top", "middle"] as const) {
      const tokens = stored[line] ?? [];
      const title = tokens.findIndex((token) => token.split(":")[0] === "title");
      if (title >= 0) {
        const items = [...tokens];
        items.splice(title, 0, "owner:compact");
        return { ...stored, [line]: items };
      }
    }
  }
  return { ...stored, bottom: ["owner:compact", ...(stored.bottom ?? [])] };
}

export const FORK_MAKE_BOT_PROMPT = "/make-bot";
export function forkMakeBotInput(
  threadId: ThreadId,
  thread: Pick<OrchestrationV2ThreadShell, "runtimeMode" | "interactionMode">,
  messageId: MessageId,
) {
  return {
    threadId,
    message: { messageId, role: "user" as const, text: FORK_MAKE_BOT_PROMPT, attachments: [] },
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    dispatchMode: "queue" as const,
  };
}
