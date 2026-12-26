// What the fork adds to Orchestrator.ts, behind one import there.
import {
  endForkBotChat,
  isForkBotChatMessage,
  isForkBotChatting,
  startForkBotChat,
} from "@t3tools/contracts/forkBots";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Command,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2ServerCommand,
} from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { recordCommaDraft, type ProviderTurnForRun } from "./ForkCommaDraftRecord.ts";
import { recordInbox, settleBotReply, snoozeInbox } from "./ForkInbox.ts";
import { actOnInbox } from "./ForkInboxAct.ts";
import { sendInboxTalk } from "./ForkInboxTalk.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import type { ProviderSessionManagerV2Shape } from "./ProviderSessionManager.ts";

export { isForkInboxAnswer } from "@t3tools/contracts/forkInbox";
export { inboxPromotion } from "./ForkInboxAct.ts";
export { readInboxAnswer } from "./ForkInboxAnswer.ts";
export { forkParentAbandonedSubagent } from "./forkLimitRecoveryParentGuard.ts";
export { reopenedForkBotChat } from "@t3tools/contracts/forkBots";

type Message = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;
type NewEvent = Omit<OrchestrationV2DomainEvent, "id">;

/** Settling a chat with a bot ends the chat; the bot, its session and queue go on. */
export const settledForkBotChat = (thread: OrchestrationV2AppThread, now: DateTime.Utc) =>
  isForkBotChatting(thread)
    ? {
        type: "thread.settled" as const,
        threadId: thread.id,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: now,
        payload: { ...endForkBotChat(thread), updatedAt: now },
      }
    : undefined;

/** Typing to a bot moves it into the user's threads. */
export const startedForkBotChat = (
  command: Message,
  thread: OrchestrationV2AppThread,
  now: DateTime.Utc,
) =>
  thread.botId != null &&
  thread.botChatAt == null &&
  isForkBotChatMessage({ ...command, id: command.messageId })
    ? {
        type: "thread.bot-set" as const,
        threadId: command.threadId,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: now,
        payload: startForkBotChat(thread, now),
      }
    : undefined;

const FORK_COMMANDS = [
  "thread.bot.set",
  "thread.bot.report",
  "thread.bot.item.snooze",
  "thread.bot.inbox",
  "thread.bot.reply",
  "thread.owner.set",
  "thread.owner.edit",
  "thread.user-input.snooze",
  "fork.inbox.act",
  "fork.inbox.record",
  "comma_draft.record",
] as const;

/** Whether the fork added the command. Every one of them acts on its own `threadId`. */
export const isForkCommand = <Command extends { readonly type: string }>(
  command: Command,
): command is Extract<Command, { type: (typeof FORK_COMMANDS)[number] }> =>
  (FORK_COMMANDS as ReadonlyArray<string>).includes(command.type);

/** What a message changes besides the conversation, in order. An item and its message share a commit. */
export const messageChanges = Effect.fn("ForkOrchestrator.messageChanges")(function* (
  command: Message,
  thread: OrchestrationV2AppThread,
  store: ProjectionStoreV2Shape,
) {
  const reply = command.forkBotResolutions ? [yield* settleBotReply(command, thread)] : [];
  const talk = command.forkInboxTalk
    ? yield* sendInboxTalk(command, command.forkInboxTalk, store)
    : undefined;
  const changes: ReadonlyArray<NewEvent> = [...reply, ...(talk?.events ?? [])];
  return { talk, changes };
});

type RecordCommand = Extract<
  OrchestrationV2ServerCommand,
  {
    type:
      | "thread.user-input.snooze"
      | "fork.inbox.act"
      | "fork.inbox.record"
      | "comma_draft.record";
  }
>;

const record = Effect.fn("ForkOrchestrator.record")(function* (
  command: RecordCommand,
  store: ProjectionStoreV2Shape,
  sessions: ProviderSessionManagerV2Shape,
  providerTurnForRun: ProviderTurnForRun,
): Effect.fn.Return<
  ReadonlyArray<NewEvent>,
  | Effect.Error<ReturnType<typeof snoozeInbox>>
  | Effect.Error<ReturnType<typeof actOnInbox>>
  | Effect.Error<ReturnType<typeof recordInbox>>
  | Effect.Error<ReturnType<typeof recordCommaDraft>>,
  Effect.Services<ReturnType<typeof recordInbox>>
> {
  switch (command.type) {
    case "thread.user-input.snooze":
      return [yield* snoozeInbox(command, store)];
    case "fork.inbox.act":
      return yield* actOnInbox(command, store);
    case "fork.inbox.record":
      return yield* recordInbox(command, store, sessions);
    case "comma_draft.record":
      return [yield* recordCommaDraft(command, store, providerTurnForRun)];
  }
});

/** Runs the commands that only write events. */
export const recorder = (
  store: ProjectionStoreV2Shape,
  sessions: ProviderSessionManagerV2Shape,
  providerTurnForRun: ProviderTurnForRun,
) =>
  Effect.fnUntraced(function* <EmitError, Failure>(
    command: RecordCommand,
    emit: (event: NewEvent) => Effect.Effect<unknown, EmitError>,
    mapError: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, Failure, R>,
  ) {
    const changes = yield* record(command, store, sessions, providerTurnForRun).pipe(mapError);
    for (const event of changes) yield* emit(event);
  });

/** `command` as the message's own sender gave it, for a promotion someone else may have asked for. */
export const sentBy = <Command extends OrchestrationV2ServerCommand>(
  command: Command,
  { id: messageId, sender }: Pick<OrchestrationV2ConversationMessage, "id" | "sender">,
): Command => (sender === undefined ? command : { ...command, messageId, sender });

/** Keeps the device a message came from on the message its command stores. */
export const withSender = <Event extends object>(
  command: OrchestrationV2ServerCommand,
  event: Event,
): Event => {
  const { type, payload } = event as Partial<OrchestrationV2DomainEvent>;
  if (type !== "message.updated" || !("sender" in command) || command.sender === undefined)
    return event;
  const { messageId, sender } = command;
  return payload !== undefined && "id" in payload && payload.id === messageId
    ? { ...event, payload: { ...payload, sender } }
    : event;
};
