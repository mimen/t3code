import {
  type BotRowState,
  ownedThreadsByBot,
  botAsksDue,
  botRowState,
} from "@t3tools/client-runtime/state/fork-bots-section";
import { phoneBotEntries, type PhoneBotEntry } from "@t3tools/client-runtime/state/fork-bots-phone";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";

type Shell = EnvironmentThreadShell;
export type ForkBotsTabEntry =
  | Exclude<PhoneBotEntry<Shell>, { kind: "bot" }>
  | (Extract<PhoneBotEntry<Shell>, { kind: "bot" }> & {
      readonly state: BotRowState;
      readonly expanded: boolean;
      readonly owned: readonly Shell[];
      readonly hiddenOwned: number;
      readonly inboxCount: number;
      readonly due: boolean;
    })
  | {
      readonly kind: "owned";
      readonly key: string;
      readonly thread: Shell;
      readonly depth: number;
    };

const WAITING_STATUSES = new Set(["input", "approval", "request", "failed", "limited"]);

/** An owned thread the user must act on: a question, an approval, or a failure. */
export const forkBotsTabWaiting = (thread: EnvironmentThreadShell) =>
  WAITING_STATUSES.has(resolveThreadListRowStatus(thread));

/** The tree's threads: live bots, and the open threads they own that are not snoozed. */
export function forkBotsTabTreeThreads(
  threads: readonly EnvironmentThreadShell[],
  now: string,
  environmentId: string | null,
) {
  return threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      (environmentId === null || thread.environmentId === environmentId) &&
      (thread.botId != null ||
        (thread.ownerBotThreadId != null &&
          thread.settledOverride !== "settled" &&
          !effectiveSnoozed(thread, { now }))),
  );
}

const keyOf = (thread: Shell) => `${thread.environmentId}:${thread.id}`;

export function resolveForkBotsTab(
  threads: readonly Shell[],
  input: Omit<Parameters<typeof phoneBotEntries<Shell>>[1], "needsAttention"> & {
    readonly inboxCount: (thread: Shell) => number;
    readonly open: ReadonlySet<string>;
  },
) {
  const bots = threads.filter((thread) => thread.botId != null);
  const ownedBy = ownedThreadsByBot(threads.filter((thread) => !thread.botId));
  const waiting = (thread: Shell) => forkBotsTabWaiting(thread) || input.inboxCount(thread) > 0;
  const rows = phoneBotEntries(bots, {
    ...input,
    needsAttention: (thread) => ownedBy.get(keyOf(thread))?.some(waiting) ?? false,
  });
  const entries = rows.flatMap((row): ForkBotsTabEntry[] => {
    if (row.kind !== "bot") return [row];
    const { thread, key } = row;
    const owned = ownedBy.get(key) ?? [];
    const expanded = input.open.has(key);
    const shown = expanded ? owned : owned.filter(waiting);
    return [
      {
        ...row,
        state: botRowState(thread, input.nowMs),
        expanded,
        owned,
        hiddenOwned: owned.length - shown.length,
        inboxCount: input.inboxCount(thread),
        due: botAsksDue(thread, input.nowMs),
      },
      ...shown.map((each) => ({
        kind: "owned" as const,
        thread: each,
        key: keyOf(each),
        depth: 1,
      })),
    ];
  });
  return {
    entries,
    working: bots.some((bot) => botRowState(bot, input.nowMs) === "working"),
    count: bots.length,
  };
}
