import type { ThreadId } from "@t3tools/contracts";
import type { ForkBotLimit, ForkBotReply, ForkBotReport } from "@t3tools/contracts/forkBots";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";

/** What the fork adds to a thread in lists. */
export interface ForkThreadShell {
  readonly hasBlockingUserInput?: boolean;
  readonly botId: string | null;
  readonly botReport?: ForkBotReport | null;
  readonly botReply?: ForkBotReply | null;
  readonly botChatAt?: string | null;
  readonly botLimit?: ForkBotLimit | null;
  /** The bot thread that owns this one and keeps following it. */
  readonly ownerBotThreadId?: ThreadId | null;
  /** The other bots that own it, equal to the first. */
  readonly coOwnerBotThreadIds?: ReadonlyArray<ThreadId>;
  /** Another thread's agent sent the latest run's message. */
  readonly latestRunAgentSent?: boolean;
}

export const forkThreadShell = (
  thread: OrchestrationV2ThreadShell,
  waitsOnUserAction: boolean,
): ForkThreadShell => ({
  // Keep async questions discoverable without taking a running thread out of Working.
  ...(!waitsOnUserAction &&
  thread.pendingRuntimeRequest?.kind === "user_input" &&
  thread.pendingRuntimeRequest.blocking === false
    ? { hasBlockingUserInput: false }
    : {}),
  botId: thread.botId ?? null,
  ...(thread.botReport ? { botReport: thread.botReport } : {}),
  ...(thread.botReply ? { botReply: thread.botReply } : {}),
  ...(thread.botChatAt ? { botChatAt: thread.botChatAt } : {}),
  ...(thread.botLimit ? { botLimit: thread.botLimit } : {}),
  ...(thread.ownerBotThreadId ? { ownerBotThreadId: thread.ownerBotThreadId } : {}),
  ...(thread.coOwnerBotThreadIds ? { coOwnerBotThreadIds: thread.coOwnerBotThreadIds } : {}),
  ...(thread.latestRunAgentSent ? { latestRunAgentSent: true } : {}),
});
