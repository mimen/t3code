import { forkBotInbox, forkBotSnoozeItem } from "@t3tools/contracts/forkBots";
import { editForkOwners, forkOwnerFields } from "@t3tools/contracts/forkCollab";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ServerCommand,
} from "@t3tools/contracts/orchestrationV2";
import type * as DateTime from "effect/DateTime";

type ForkBotThreadCommand = Extract<
  OrchestrationV2ServerCommand,
  {
    readonly type:
      | "thread.bot.set"
      | "thread.bot.report"
      | "thread.bot.item.snooze"
      | "thread.bot.inbox"
      | "thread.owner.set"
      | "thread.owner.edit"
      | "thread.bot.reply";
  }
>;

const FORK_BOT_THREAD_COMMAND_TYPES = new Set<string>([
  "thread.bot.set",
  "thread.bot.report",
  "thread.bot.item.snooze",
  "thread.bot.inbox",
  "thread.owner.set",
  "thread.owner.edit",
  "thread.bot.reply",
]);

/** fork: bots. Commands that mutate fork bot metadata and thread ownership. */
export function isForkBotThreadCommand(command: {
  readonly type: string;
}): command is ForkBotThreadCommand {
  return FORK_BOT_THREAD_COMMAND_TYPES.has(command.type);
}

export function applyForkBotThreadCommand(
  thread: OrchestrationV2AppThread,
  command: ForkBotThreadCommand,
  report: OrchestrationV2AppThread["botReport"] | undefined,
  now: DateTime.Utc,
): OrchestrationV2AppThread {
  switch (command.type) {
    case "thread.bot.set":
      return {
        ...thread,
        botId: command.botId,
        botReport: command.botId === thread.botId ? thread.botReport : null,
        botChatAt: command.botId === thread.botId ? thread.botChatAt : null,
        ...(command.botId === null ? {} : forkOwnerFields([])),
      };
    case "thread.bot.report":
      return { ...thread, botReport: report ?? null };
    case "thread.bot.item.snooze":
      return thread.botReport
        ? { ...thread, botReport: forkBotSnoozeItem(thread.botReport, command, now) }
        : thread;
    case "thread.bot.inbox":
      return { ...thread, botInbox: forkBotInbox(thread.botInbox, command, now) };
    case "thread.owner.set":
      // A bot thread never gets an owner; clearing a legacy owner still works.
      return command.ownerBotThreadId !== null && thread.botId
        ? thread
        : {
            ...thread,
            ...forkOwnerFields(command.ownerBotThreadId === null ? [] : [command.ownerBotThreadId]),
          };
    case "thread.owner.edit":
      return command.change === "add" && thread.botId
        ? thread
        : { ...thread, ...editForkOwners(thread, command) };
    case "thread.bot.reply":
      return { ...thread, botReply: command.reply };
  }
}
