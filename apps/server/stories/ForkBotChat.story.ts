import { assert, it } from "@effect/vitest";
import { ForkBotId, isForkBotChatting } from "@t3tools/contracts/forkBots";
import { ScheduledTaskId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import type { CommandBuilder } from "../testkit/story/ThreadCommands.ts";

const story = Story.make({ name: "fork-bot-chat", continueThreadsAfterServerUpdate: false });

const setBot = (threadId: ThreadId, botId: string): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId,
  label: `thread.bot.set(${botId})`,
  build: (ctx, tid) =>
    Effect.succeed({
      type: "thread.bot.set" as const,
      commandId: ctx.nextCommandId("bot-set"),
      threadId: tid,
      botId: ForkBotId.make(botId),
    }),
});

it.effect("typing moves a bot into the user's threads and settling sends it back for good", () => {
  const bot = Thread.ref("artist-relations");
  const scheduledTaskId = ScheduledTaskId.make("hourly");
  const chatting = (expected: boolean) =>
    Story.shell(bot, (shell) => assert.strictEqual(isForkBotChatting(shell), expected));
  const run = (text: string, options: Parameters<typeof Thread.send>[2], expected: boolean) => [
    Story.when(Thread.send(bot, text, options)),
    Story.turnStarts(bot, new RegExp(text.replace("/", "\\/"))),
    chatting(expected),
    Story.emit(Provider.turnCompleted(bot)),
  ];
  const agent = { createdBy: "agent", creationSource: "mcp" } as const;

  return story(
    // What was typed before the thread had a bot does not count.
    Story.runningTurn(bot, "Set yourself up"),
    Story.when(setBot(bot, "talent")),
    Story.emit(Provider.turnCompleted(bot)),
    ...run("Hourly check", { scheduledTaskId }, false),
    ...run("Finance has a question", agent, false),
    ...run("/here", {}, false),

    // The bot is still working when the user settles the chat, and keeps working.
    Story.when(Thread.send(bot, "Any news from the agent?")),
    Story.turnStarts(bot, /Any news/),
    chatting(true),
    Story.when(Thread.settle(bot)),
    chatting(false),
    Story.projection(bot, ({ thread, runs }) => {
      assert.isNull(thread.settledOverride);
      assert.strictEqual(runs.at(-1)?.status, "running");
    }),

    // Undo brings the chat back, and it stays through the bot's own runs.
    Story.when(Thread.unsettle(bot)),
    chatting(true),
    Story.emit(Provider.turnCompleted(bot)),
    ...run("Second hourly check", { scheduledTaskId }, true),
    Story.when(Thread.settle(bot)),
    ...run("Third hourly check", { scheduledTaskId }, false),
  );
});
