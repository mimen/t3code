import {
  acknowledgeForkBotUpdates,
  type ForkBotItem,
  forkBotInbox,
  forkBotItemDueMs,
  type ForkBotReport,
  forkBotResolution,
  rateForkBotUpdate,
  resolveForkBotItems,
} from "@t3tools/contracts/forkBots";
import {
  CommandId,
  NodeId,
  type RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import {
  type ForkInboxAct,
  forkInboxItemRequestId,
  forkInboxRequestId,
  isForkInboxItemRequest,
} from "@t3tools/contracts/forkInbox";
import { forkInboxFacts } from "@t3tools/contracts/forkInboxFacts";
import { moveForkBriefingRequest } from "@t3tools/contracts/forkBriefings";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2ServerCommand,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { recordLanded } from "./ForkInboxLanding.ts";
import { returnInboxTalk, seenInboxTalk } from "./ForkInboxTalk.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

type Event = Omit<OrchestrationV2DomainEvent, "id">;
type QuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
type Store = Pick<
  ProjectionStoreV2Shape,
  | "getThread"
  | "getThreadRecords"
  | "getTurnItem"
  | "getRuntimeResponseContext"
  | "getNextTurnItemOrdinal"
  | "getMessagesById"
>;

/** A reported item asked as the question it stands for. Its bot finds it again by the item's id. */
function reportItemQuestion(item: ForkBotItem): OrchestrationV2UserInputQuestion {
  const facts = forkInboxFacts(item);
  return {
    id: "decision-1",
    forkRevision: 1,
    header: item.id,
    question: item.question ?? item.summary,
    options: item.options ?? [],
    ...(item.multiSelect ? { multiSelect: true } : {}),
    ...(item.context ? { forkContext: item.context } : {}),
    ...(Object.keys(facts).length ? { forkFacts: facts } : {}),
    ...(item.kind === "do" ? { forkTask: true, allowCustomAnswer: true } : {}),
    ...(item.manualAuth ? { forkManualAuth: true } : {}),
    ...(item.due ? { forkReportDue: item.due } : {}),
    ...(item.snoozedUntil ? { forkSnoozedUntil: item.snoozedUntil } : {}),
    forkReportItemId: item.id,
  };
}

/** The request a reported item becomes, as it reads both before and after it is asked. */
export function reportItemRequest(
  thread: Pick<OrchestrationV2AppThread, "id" | "botReport">,
  requestId: string,
): { readonly entry: ForkBotItem; readonly item: QuestionItem } | undefined {
  const entry = thread.botReport?.items?.find(
    (item) => forkInboxItemRequestId(thread.id, item) === requestId,
  );
  return entry
    ? { entry, item: askedItem(thread.id, entry, thread.botReport!.reportedAt) }
    : undefined;
}

function askedItem(threadId: ThreadId, entry: ForkBotItem, reportedAt: string): QuestionItem {
  const id = forkInboxItemRequestId(threadId, entry);
  const at = DateTime.makeUnsafe(entry.since ?? reportedAt);
  return {
    id: TurnItemId.make(`item:${id}`),
    threadId,
    runId: null,
    nodeId: NodeId.make(`node:${id}`),
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "waiting",
    title: null,
    startedAt: at,
    completedAt: null,
    updatedAt: at,
    type: "user_input_request",
    requestId: id,
    questions: [reportItemQuestion(entry)],
    responseMode: "message",
  };
}

/** An item its bot dropped before anyone answered, closed the way a withdrawn question is. */
export function withdrawnItemRequest(
  threadId: ThreadId,
  { item, at }: NonNullable<ForkBotReport["withdrawnItems"]>[number],
): QuestionItem {
  const closedAt = DateTime.makeUnsafe(at);
  return {
    ...askedItem(threadId, item, at),
    status: "cancelled",
    forkResolvedBy: "agent",
    completedAt: closedAt,
    updatedAt: closedAt,
  };
}

type Promote = Extract<ForkInboxAct["change"], { type: "promote" }>;

/** Acting on a reported item asks it first, so an answer takes the one path every question takes. */
export function inboxPromotion(command: OrchestrationV2ServerCommand) {
  if (command.type === "message.dispatch") {
    const talk = command.forkInboxTalk;
    if (!talk || talk.undo || !isForkInboxItemRequest(talk.requestId)) return undefined;
    const { requestId, itemId } = talk;
    return promotion(command, { type: "promote", requestId, ...(itemId ? { itemId } : {}) });
  }
  if (
    command.type !== "runtime-request.respond" &&
    command.type !== "thread.user-input.dismiss" &&
    command.type !== "fork.inbox.act"
  )
    return undefined;
  const target = command.type === "fork.inbox.act" ? command.change : command;
  if (target.type !== "hand_off" && target.type !== "expire" && command.type === "fork.inbox.act")
    return undefined;
  if (!("requestId" in target) || !isForkInboxItemRequest(target.requestId)) return undefined;
  return promotion(command, { type: "promote", requestId: target.requestId });
}

const promotion = (
  command: { readonly threadId: ThreadId; readonly commandId: CommandId },
  change: Promote,
): ForkInboxAct => ({
  type: "fork.inbox.act",
  threadId: command.threadId,
  commandId: CommandId.make(`${command.commandId}:promote`),
  change,
});

/** Goes before the request's own events: it carries the thread's old `updatedAt`, which they move on. */
const botSet = (thread: OrchestrationV2AppThread, now: DateTime.Utc): Event => ({
  type: "thread.bot-set",
  threadId: thread.id,
  providerInstanceId: thread.providerInstanceId,
  occurredAt: now,
  payload: thread,
});

const tellBot = (
  thread: OrchestrationV2AppThread,
  messageId: string,
  text: string,
  now: DateTime.Utc,
): OrchestrationV2AppThread => ({
  ...thread,
  botInbox: forkBotInbox(thread.botInbox, { add: { messageId, text } }, now),
});

const promote = Effect.fn("ForkInboxAct.promote")(function* (
  threadId: ThreadId,
  { requestId: shown, itemId }: Promote,
  store: Store,
  now: DateTime.Utc,
) {
  // Asked already, by an earlier try or another device. Whether it is still open is not decided here.
  if ((yield* store.getRuntimeResponseContext(threadId, shown)).request) return [];
  const { thread, runs } = yield* store.getThreadRecords(threadId, ["runs"], {
    latestRunLimit: 1,
  });
  const renamed = thread.botReport?.items?.find((item) => item.id === itemId);
  const requestId =
    thread.botId && renamed && !reportItemRequest(thread, shown)
      ? forkInboxItemRequestId(threadId, renamed)
      : shown;
  const found = thread.botId ? reportItemRequest(thread, requestId) : undefined;
  // A message still reaches the bot when the item it is about is gone.
  if (!found && itemId !== undefined) return [];
  const botReport =
    found && resolveForkBotItems(thread.botReport, [forkBotResolution(found.entry)], now);
  if (!found || !botReport)
    return yield* Effect.fail("This request changed or closed. Open the current version.");
  const run = runs[0];
  const item: QuestionItem = {
    ...found.item,
    runId: run?.id ?? null,
    providerThreadId: run?.providerThreadId ?? null,
    ordinal: yield* store.getNextTurnItemOrdinal(threadId),
    updatedAt: now,
  };
  const nodeId = item.nodeId!;
  const base = {
    threadId,
    nodeId,
    ...(item.runId ? { runId: item.runId } : {}),
    occurredAt: now,
  };
  return [
    botSet({ ...thread, botReport }, now),
    {
      ...base,
      type: "node.updated",
      payload: {
        id: nodeId,
        threadId,
        runId: item.runId,
        parentNodeId: run?.rootNodeId ?? null,
        rootNodeId: run?.rootNodeId ?? nodeId,
        kind: "user_input_request",
        status: "waiting",
        countsForRun: false,
        providerThreadId: item.providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: requestId,
        checkpointScopeId: null,
        startedAt: item.startedAt,
        completedAt: null,
      },
    },
    { ...base, type: "turn-item.updated", payload: item },
    {
      ...base,
      type: "runtime-request.updated",
      payload: {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: item.startedAt!,
        resolvedAt: null,
      },
    },
  ] satisfies Event[];
});

const openRequest = Effect.fn("ForkInboxAct.openRequest")(function* (
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  store: Store,
) {
  const { node, item, request } = yield* store.getRuntimeResponseContext(threadId, requestId);
  const question = item?.type === "user_input_request" ? item.questions[0] : undefined;
  if (
    !node ||
    item?.type !== "user_input_request" ||
    request?.status !== "pending" ||
    request.responseCapability.type !== "message" ||
    !question?.forkRevision
  )
    return yield* Effect.fail("This request changed or closed. Open the current version.");
  const base = {
    threadId,
    nodeId: node.id,
    ...(node.runId ? { runId: node.runId } : {}),
  };
  return { node, item, request, question, base };
});

/** The user takes the request or Comma draft into a thread of their own. */
const handOff = Effect.fn("ForkInboxAct.handOff")(function* (
  threadId: ThreadId,
  change: Extract<ForkInboxAct["change"], { type: "hand_off" }>,
  commandId: CommandId,
  store: Store,
  now: DateTime.Utc,
) {
  const { startedThreadId } = change;
  if (change.requestId.startsWith("comma-draft:")) {
    const item = yield* store.getTurnItem({
      threadId,
      itemId: TurnItemId.make(change.requestId),
    });
    if (
      item?.type !== "comma_draft" ||
      item.draftStatus !== "open" ||
      item.forkSettledAs !== undefined
    ) {
      return yield* Effect.fail("This draft changed or closed. Open the current version.");
    }
    const { forkThreadId: _previous, ...rest } = item;
    const events: Event[] = [
      {
        threadId,
        ...(item.nodeId ? { nodeId: item.nodeId } : {}),
        ...(item.runId ? { runId: item.runId } : {}),
        type: "turn-item.updated",
        occurredAt: now,
        payload: {
          ...rest,
          ...(startedThreadId ? { forkThreadId: startedThreadId } : {}),
          updatedAt: now,
        },
      },
    ];
    const thread = yield* store.getThread(threadId);
    if (thread.botId && startedThreadId) {
      const label = item.forkTitle ?? `Draft to ${item.recipientName}`;
      events.unshift(
        botSet(
          tellBot(
            thread,
            commandId,
            `[T3 Code: the user took "${label}" (${change.requestId}) into their own thread ${startedThreadId}. They own that work. Follow that thread, help it where you can, and do not re-draft or send this while it is open.]`,
            now,
          ),
          now,
        ),
      );
    }
    return events;
  }

  const { item, question, base } = yield* openRequest(threadId, change.requestId, store);
  const { forkThreadId: _previous, ...rest } = question;
  const events: Event[] = [
    {
      ...base,
      type: "turn-item.updated",
      occurredAt: now,
      payload: {
        ...item,
        questions: [startedThreadId ? { ...rest, forkThreadId: startedThreadId } : rest],
        updatedAt: now,
      },
    },
  ];
  const thread = yield* store.getThread(threadId);
  if (thread.botId && startedThreadId)
    events.unshift(
      botSet(
        tellBot(
          thread,
          commandId,
          `[T3 Code: the user took "${question.question}" (${change.requestId}) into their own thread ${startedThreadId}. They own that work. Follow that thread, help it where you can, and do not ask about this again while it is open.]`,
          now,
        ),
        now,
      ),
    );
  return events;
});

/** Closes a request whose hard date passed. Nothing is done, and its bot hears so. */
const expire = Effect.fn("ForkInboxAct.expire")(function* (
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  store: Store,
  now: DateTime.Utc,
) {
  const { node, item, request, question, base } = yield* openRequest(threadId, requestId, store);
  const { forkReportDue: due, forkFacts } = question;
  if (!due || !forkFacts?.afterDue || forkBotItemDueMs(due) > DateTime.toEpochMillis(now))
    return yield* Effect.fail("This request has no hard date that has passed.");
  const events: Event[] = [
    {
      ...base,
      occurredAt: now,
      type: "node.updated",
      payload: { ...node, status: "cancelled", completedAt: now },
    },
    {
      ...base,
      occurredAt: now,
      type: "turn-item.updated",
      payload: {
        ...item,
        status: "cancelled",
        // Phones from before `forkExpired` show this as the reason it closed.
        title: `Expired. ${forkFacts.afterDue}`,
        forkResolvedBy: "system",
        forkExpired: true,
        updatedAt: now,
        completedAt: now,
      },
    },
    {
      ...base,
      occurredAt: now,
      type: "runtime-request.updated",
      payload: { ...request, status: "cancelled", resolvedAt: now },
    },
  ];
  const thread = yield* store.getThread(threadId);
  if (thread.botId)
    events.unshift(
      botSet(
        tellBot(
          thread,
          `expired:${requestId}`,
          `[T3 Code: "${question.question}" (${requestId}) passed its date, ${due}, with no answer. It is closed and nothing was done. No answer is not a yes. Handle what follows from the missed date, and ask again only if a new decision is needed.]`,
          now,
        ),
        now,
      ),
    );
  return events;
});

/**
 * An answer already went to the bot, so its request stays closed as the record of it. The question
 * is asked again under a new id, and the two point at each other.
 */
const reopen = Effect.fn("ForkInboxAct.reopen")(function* (
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  commandId: CommandId,
  store: Store,
  now: DateTime.Utc,
) {
  const { item, request } = yield* store.getRuntimeResponseContext(threadId, requestId);
  const question = item?.type === "user_input_request" ? item.questions[0] : undefined;
  if (
    item?.type !== "user_input_request" ||
    !question?.forkRevision ||
    question.forkSignInInstanceId ||
    request?.status === "pending" ||
    item.forkExpired ||
    item.forkReopenedAs ||
    item.forkLanding?.endedAs ||
    item.forkResolvedBy === "agent" ||
    item.forkResolvedBy === "system"
  )
    return yield* Effect.fail("This can no longer be taken back.");
  const {
    forkSnoozedUntil: _snoozed,
    forkThreadId: _taken,
    forkReportDue: due,
    forkFacts: priorFacts,
    ...rest
  } = question;
  const forkFacts = priorFacts?.replyConversationId
    ? { ...priorFacts, replySince: DateTime.toEpochMillis(now) }
    : priorFacts;
  // A date that has passed would close the question again at once.
  const ahead = due && forkBotItemDueMs(due) > DateTime.toEpochMillis(now);
  const { afterDue: _afterDue, ...facts } = forkFacts ?? {};
  const askedId = forkInboxRequestId(commandId, 0);
  const nodeId = NodeId.make(`node:${askedId}`);
  const base = {
    threadId,
    nodeId,
    ...(item.runId ? { runId: item.runId } : {}),
    occurredAt: now,
  };
  const asked: QuestionItem = {
    id: TurnItemId.make(`item:${askedId}`),
    threadId,
    runId: item.runId,
    nodeId,
    providerThreadId: item.providerThreadId,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: yield* store.getNextTurnItemOrdinal(threadId),
    status: "waiting",
    title: null,
    startedAt: now,
    completedAt: null,
    updatedAt: now,
    type: "user_input_request",
    requestId: askedId,
    questions: [
      {
        ...rest,
        id: "decision-1",
        forkRevision: 1,
        ...(ahead ? { forkReportDue: due } : {}),
        ...(ahead && forkFacts
          ? { forkFacts }
          : Object.keys(facts).length
            ? { forkFacts: facts }
            : {}),
      },
    ],
    responseMode: "message",
  };
  const thread = yield* store.getThread(threadId);
  const briefings = moveForkBriefingRequest(thread.botReport?.briefings, requestId, askedId);
  return [
    ...(thread.botReport && briefings && briefings !== thread.botReport.briefings
      ? [botSet({ ...thread, botReport: { ...thread.botReport, briefings } }, now)]
      : []),
    {
      ...base,
      type: "node.updated",
      payload: {
        id: nodeId,
        threadId,
        runId: item.runId,
        parentNodeId: null,
        rootNodeId: nodeId,
        kind: "user_input_request",
        status: "waiting",
        countsForRun: false,
        providerThreadId: item.providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: askedId,
        checkpointScopeId: null,
        startedAt: now,
        completedAt: null,
      },
    },
    { ...base, type: "turn-item.updated", payload: asked },
    {
      ...base,
      type: "runtime-request.updated",
      payload: {
        id: askedId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: now,
        resolvedAt: null,
      },
    },
    {
      threadId,
      ...(item.nodeId ? { nodeId: item.nodeId } : {}),
      ...(item.runId ? { runId: item.runId } : {}),
      occurredAt: now,
      type: "turn-item.updated",
      payload: { ...item, forkReopenedAs: askedId, updatedAt: now },
    },
  ] satisfies Event[];
});

export const actOnInbox = Effect.fn("ForkInboxAct.act")(function* (
  command: ForkInboxAct,
  store: Store,
) {
  const { threadId, change } = command;
  const now = yield* DateTime.now;
  switch (change.type) {
    case "promote":
      return yield* promote(threadId, change, store, now);
    case "hand_off":
      return yield* handOff(threadId, change, command.commandId, store, now);
    case "reopen":
      return yield* reopen(threadId, change.requestId, command.commandId, store, now);
    case "expire":
      return yield* expire(threadId, change.requestId, store, now);
    case "seen":
      return yield* seenInboxTalk(threadId, change.requestId, store);
    case "landed":
      return yield* recordLanded(threadId, change, store, now);
    case "return":
      return yield* returnInboxTalk(threadId, change.requestId, store);
    case "acknowledge":
    case "rate": {
      const thread = yield* store.getThread(threadId);
      if (!thread.botReport || (change.type === "rate" && !thread.botId)) return [];
      const botReport =
        change.type === "rate"
          ? rateForkBotUpdate(thread.botReport, { ...change, botId: thread.botId! }, now)
          : acknowledgeForkBotUpdates(thread.botReport, change.updateIds, now);
      // Another device got there first.
      return botReport === thread.botReport ? [] : [botSet({ ...thread, botReport }, now)];
    }
  }
});
