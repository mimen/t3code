import { CommandId, type RuntimeRequestId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ForkInboxAct } from "@t3tools/contracts/forkInbox";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

// Upstream's own sender, because it also tells the thread list which connection carried the command.
import { dispatchThreadCommand as dispatch, type ThreadCommandInput } from "./commands.ts";

export { editForkOwners } from "@t3tools/contracts/forkCollab";

const allocateCommandId = Effect.fn("EnvironmentCommands.allocateForkCommandId")(function* (
  input: Pick<ThreadCommandInput, "commandId">,
) {
  if (input.commandId !== undefined) return input.commandId;
  const random = yield* SecureRandom.SecureRandom;
  return CommandId.make(yield* random.uuidV4());
});

// fork: bots
interface SetThreadBotInput extends ThreadCommandInput {
  readonly botId: string | null;
}
export const setThreadBot = Effect.fn("EnvironmentCommands.setThreadBot")(function* (
  input: SetThreadBotInput,
) {
  return yield* dispatch({
    type: "thread.bot.set",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    botId: input.botId,
  });
});

// fork: collab
interface EditThreadOwnerInput extends ThreadCommandInput {
  readonly change: "add" | "remove";
  readonly ownerBotThreadId: ThreadId;
}
export const editThreadOwner = Effect.fn("EnvironmentCommands.editThreadOwner")(function* (
  input: EditThreadOwnerInput,
) {
  return yield* dispatch({
    type: "thread.owner.edit",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    change: input.change,
    ownerBotThreadId: input.ownerBotThreadId,
  });
});

// fork: bots
interface SnoozeThreadBotItemInput extends ThreadCommandInput {
  readonly itemId: string;
  /** Null wakes the ask now. */
  readonly snoozedUntil: string | null;
}
export const snoozeThreadBotItem = Effect.fn("EnvironmentCommands.snoozeThreadBotItem")(function* (
  input: SnoozeThreadBotItemInput,
) {
  return yield* dispatch({
    type: "thread.bot.item.snooze",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    itemId: input.itemId,
    snoozedUntil: input.snoozedUntil,
  });
});

// fork: inbox
export const snoozeThreadUserInput = Effect.fn("EnvironmentCommands.snoozeThreadUserInput")(
  function* (
    input: ThreadCommandInput & {
      readonly requestId: RuntimeRequestId;
      readonly revision: number;
      readonly snoozedUntil: string | null;
    },
  ) {
    return yield* dispatch({
      type: "thread.user-input.snooze",
      commandId: yield* allocateCommandId(input),
      threadId: input.threadId,
      requestId: input.requestId,
      revision: input.revision,
      snoozedUntil: input.snoozedUntil,
    });
  },
);

// fork: inbox
export const actOnThreadInbox = Effect.fn("EnvironmentCommands.actOnThreadInbox")(function* (
  input: ThreadCommandInput & { readonly change: ForkInboxAct["change"] },
) {
  return yield* dispatch({
    type: "fork.inbox.act",
    commandId: yield* allocateCommandId(input),
    threadId: input.threadId,
    change: input.change,
  });
});
