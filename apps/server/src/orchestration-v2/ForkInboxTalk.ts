import type {
  ForkInboxTalk,
  ForkInboxTalkMessage,
  ForkInboxTalkSend,
} from "@t3tools/contracts/forkInboxTalk";
import {
  type MessageId,
  type RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type {
  OrchestrationV2Command,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import { latestRootProviderFailure } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { forkBotOriginRun } from "./ForkBotLimits.ts";
import { changedTimes } from "./ForkInboxCalendar.ts";
import { inboxDraftTitle, inboxQuestionTitle } from "./ForkInboxTitles.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/**
 * Fork: the back and forth about an Inbox item. A typed message leaves the item open and with its
 * bot, which settles it, rewrites it or answers. Whatever becomes of the bot's run, the item comes
 * back. The whole state sits on the item, so it needs no table and survives a restart.
 */

type Event = Omit<OrchestrationV2DomainEvent, "id">;
type QuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
type DraftItem = Extract<OrchestrationV2TurnItem, { type: "comma_draft" }>;
export type TalkItem = QuestionItem | DraftItem;
type Store = Pick<
  ProjectionStoreV2Shape,
  "getThreadRecords" | "getTurnItem" | "getRuntimeResponseContext" | "getMessagesById"
>;

const MAX_MESSAGES = 80;
const MAX_BOT_WORDS = 4_000;
const DRAFT = "comma-draft:";

export const isDraftKey = (key: string) => key.startsWith(DRAFT);
/** Nobody is at work on it any more. A held run starts only when the user resumes the queue. */
const isOver = (run: OrchestrationV2Run) =>
  (run.status === "queued" && run.queueHeld === true) ||
  run.status === "completed" ||
  run.status === "interrupted" ||
  run.status === "failed" ||
  run.status === "cancelled" ||
  run.status === "rolled_back";

export const talkRevision = (item: TalkItem) =>
  item.type === "comma_draft"
    ? (item.forkTalk?.drafts?.length ?? 0) + 1
    : (item.questions[0]?.forkRevision ?? 1);

const talkTitle = (item: TalkItem) =>
  item.type === "comma_draft"
    ? inboxDraftTitle({ ...item, subject: item.subject ?? null, title: item.forkTitle })
    : item.questions[0]
      ? inboxQuestionTitle(item.questions[0])
      : "";

const lastFromUser = (talk: ForkInboxTalk | undefined) =>
  talk?.messages.findLast((message) => message.from === "user");

const say = (talk: ForkInboxTalk, message: ForkInboxTalkMessage): ForkInboxTalk => ({
  ...talk,
  messages: [...talk.messages, message].slice(-MAX_MESSAGES),
});

const updated = (item: TalkItem, now: DateTime.Utc): Event => ({
  type: "turn-item.updated",
  threadId: item.threadId,
  ...(item.nodeId ? { nodeId: item.nodeId } : {}),
  ...(item.runId ? { runId: item.runId } : {}),
  occurredAt: now,
  payload: { ...item, updatedAt: now },
});

/** The card that now stands for a draft its bot has replaced since, in this thread. */
const currentDraft = (drafts: readonly OrchestrationV2TurnItem[], from: DraftItem) => {
  if (from.draftStatus !== "superseded") return from;
  const talkId = from.forkTalk?.id;
  return (
    drafts.findLast(
      (item): item is DraftItem =>
        item.type === "comma_draft" &&
        item.draftStatus !== "superseded" &&
        item.conversationId === from.conversationId &&
        (talkId === undefined || item.forkTalk?.id === talkId),
    ) ?? from
  );
};

export const findTalkItem = Effect.fn("ForkInboxTalk.find")(function* (
  threadId: ThreadId,
  target: Pick<ForkInboxTalkSend, "requestId" | "itemId">,
  store: Omit<Store, "getMessagesById">,
) {
  const { requestId, itemId } = target;
  if (isDraftKey(requestId)) {
    const item = yield* store.getTurnItem({ threadId, itemId: TurnItemId.make(requestId) });
    if (item?.type !== "comma_draft") return undefined;
    if (item.draftStatus !== "superseded") return item;
    const { turnItems } = yield* store.getThreadRecords(threadId, ["turnItems"], {
      turnItemTypes: ["comma_draft"],
      messageRoles: [],
    });
    return currentDraft(turnItems, item);
  }
  const { item } = yield* store.getRuntimeResponseContext(threadId, requestId);
  if (item?.type === "user_input_request")
    return item.questions[0]?.forkRevision ? item : undefined;
  if (itemId === undefined) return undefined;
  const { turnItems } = yield* store.getThreadRecords(threadId, ["turnItems"], {
    turnItemTypes: ["user_input_request"],
    turnItemStatuses: ["waiting"],
    messageRoles: [],
  });
  return turnItems.findLast(
    (candidate): candidate is QuestionItem =>
      candidate.type === "user_input_request" &&
      candidate.questions[0]?.forkReportItemId === itemId,
  );
});

const talkKey = (item: TalkItem) => (item.type === "comma_draft" ? item.id : item.requestId);

/** The label tells a bot which item and which version, and that the words were typed, not picked. */
function messageText(item: TalkItem, send: ForkInboxTalkSend, open: boolean) {
  const revision = talkRevision(item);
  const seen = send.revision ?? revision;
  const parts = [
    "Inbox reply",
    talkTitle(item).replace(/\s+/g, " "),
    `v${revision}`,
    talkKey(item),
    ...(seen < revision ? [`written about v${seen}`] : []),
    open ? "still open" : "already closed",
  ];
  const words = `[${parts.join(" · ")}]\n${send.text.trim()}`;
  if (send.undo) return words;
  if (item.type !== "comma_draft") return words + changedTimes(item.questions[0], send.times);
  // The bot wrote the draft and never sees what the user made of it, so it would undo their edits.
  const edited = send.draftText ?? (item.kept === "edited" ? item.text : undefined);
  return edited === undefined
    ? words
    : `${words}\n\n[T3 Code: the user edited the draft. Keep their wording. It now reads:]\n${edited.trim()}`;
}

const UNDO_TEXT =
  "I didn't mean that as settling it. Stop acting on it and undo what you can. Tell me about anything you can't undo. It is open again in my Inbox as it was, so don't ask it a second time.";

/**
 * What a typed message does to its item, and the words its bot gets. Without an item, such as one
 * from before a rollback, the message goes to the bot all the same.
 */
export const sendInboxTalk = Effect.fn("ForkInboxTalk.send")(function* (
  command: Extract<OrchestrationV2Command, { type: "message.dispatch" }>,
  send: ForkInboxTalkSend,
  store: Store,
) {
  if (
    command.createdBy !== "user" ||
    command.senderThreadId ||
    command.linkedSender ||
    command.guestMessageId ||
    command.scheduledTaskId ||
    command.notification
  )
    return yield* Effect.fail("Only the user can reply to an Inbox item.");
  const { threadId } = command;
  const item = yield* findTalkItem(threadId, send, store);
  if (!item) return { events: [], text: command.text };
  const now = yield* DateTime.now;
  if (send.undo) {
    if (!item.forkSettledAs || !item.forkTalk)
      return yield* Effect.fail("This was not settled from what you typed, or is open again.");
    const events = yield* reopenSettled(item, store, now);
    return {
      events,
      text: messageText(item, { ...send, text: UNDO_TEXT }, true),
    };
  }
  const open = isOpen(item);
  if (!send.text.trim() && command.attachments.length === 0)
    return yield* Effect.fail("Write something before sending.");
  const at = DateTime.formatIso(now);
  const { news: _news, ...talk } = item.forkTalk ?? { id: talkKey(item), messages: [] };
  const next: ForkInboxTalk = {
    ...say(talk, {
      id: command.messageId,
      from: "user",
      text: send.text.trim(),
      at,
      revision: Math.min(send.revision ?? talkRevision(item), talkRevision(item)),
      ...(command.attachments.length ? { attachments: command.attachments } : {}),
    }),
    awaiting: command.messageId,
    waitingSince: at,
  };
  return {
    events: [updated({ ...item, forkTalk: next }, now)],
    text: messageText(item, send, open),
  };
});

const isOpen = (item: TalkItem) =>
  item.type === "comma_draft"
    ? item.draftStatus === "open" && !item.forkSettledAs
    : item.status === "waiting";

/** Puts back a settled item under its own id, with its exchange and its version. */
const reopenSettled = Effect.fn("ForkInboxTalk.reopen")(function* (
  item: TalkItem,
  store: Store,
  now: DateTime.Utc,
) {
  const { forkSettledAs: _settled, ...rest } = item;
  if (item.type === "comma_draft") return [updated(rest as DraftItem, now)];
  const { node, request } = yield* store.getRuntimeResponseContext(item.threadId, item.requestId);
  if (!node || !request) return yield* Effect.fail("This can no longer be taken back.");
  const { questionAnswer: _answer, forkResolvedBy: _by, forkSettledAs: _as, ...question } = item;
  const base = {
    threadId: item.threadId,
    nodeId: node.id,
    ...(node.runId ? { runId: node.runId } : {}),
    occurredAt: now,
  };
  return [
    { ...base, type: "node.updated", payload: { ...node, status: "waiting", completedAt: null } },
    updated({ ...question, status: "waiting", completedAt: null }, now),
    {
      ...base,
      type: "runtime-request.updated",
      payload: { ...request, status: "pending", resolvedAt: null },
    },
  ] satisfies Event[];
});

/** What the bot did to an item the user wrote about, for the item to carry back. */
export function withBotWord<T extends TalkItem>(
  item: T,
  word: { readonly reply?: string | undefined; readonly news: "changed" | "replied" | null },
  now: DateTime.Utc,
): T {
  const { forkTalk } = item;
  if (!forkTalk) return item;
  const { waitingSince: _since, awaiting, news, ...talk } = forkTalk;
  const reply = word.reply?.trim();
  const said = reply
    ? say(talk, {
        id: `bot:${DateTime.toEpochMillis(now)}:${talk.messages.length}`,
        from: "bot",
        text: reply,
        at: DateTime.formatIso(now),
        revision: talkRevision(item),
      })
    : talk;
  // Only what the user asked for comes back as news. A bot tidying its own item stays quiet.
  const fresh = awaiting ? word.news : (news ?? null);
  return {
    ...item,
    forkTalk: {
      ...said,
      // Until the bot says something, the last words of its run will do.
      ...(awaiting && !reply ? { awaiting } : {}),
      ...(fresh ? { news: fresh } : {}),
    },
  };
}

/** Settles a draft, asks about it or answers. Its text only ever changes through Comma. */
export const answerDraftTalk = Effect.fn("ForkInboxTalk.answerDraft")(function* (
  item: DraftItem | undefined,
  word: {
    readonly reply?: string | undefined;
    readonly settledAs?: string | undefined;
    readonly question?: OrchestrationV2UserInputQuestion | undefined;
  },
) {
  if (!item || !isOpen(item))
    return yield* Effect.fail("That draft was sent, discarded or closed. Nothing changed.");
  if (!item.forkTalk)
    return yield* Effect.fail("The user has not written about that draft. Use t3_comma_draft.");
  const now = yield* DateTime.now;
  const { forkQuestion: _asked, ...draft } = item;
  const { settledAs, question } = word;
  const next: DraftItem = settledAs
    ? { ...draft, forkSettledAs: settledAs }
    : question
      ? { ...draft, forkQuestion: question }
      : item;
  return [
    updated(
      withBotWord(
        next,
        { reply: word.reply, news: settledAs ? null : question ? "changed" : "replied" },
        now,
      ),
      now,
    ),
  ];
});

/** What the user wrote that its bot has not dealt with, for a bot that lost the message itself. */
export const unansweredWords = (item: TalkItem) =>
  item.forkTalk?.awaiting ? lastFromUser(item.forkTalk)?.text.slice(0, 1_200) : undefined;

/** The words of the user that a settlement reads, or why there are none to read. */
export const settlingWords = (item: TalkItem) => lastFromUser(item.forkTalk);

/**
 * Another card for the same conversation takes the exchange along, with the text it replaced. A card
 * that is only updated keeps what is on it, since Comma knows nothing of it.
 */
function draftTalk(
  command: Pick<DraftItem, "conversationId" | "draftStatus">,
  existing: OrchestrationV2TurnItem | undefined,
  items: readonly OrchestrationV2TurnItem[],
  now: DateTime.Utc,
): Pick<DraftItem, "forkTalk" | "forkQuestion" | "forkSettledAs"> {
  if (existing) {
    if (existing.type !== "comma_draft") return {};
    const { forkTalk, forkQuestion, forkSettledAs } = existing;
    return {
      ...(forkTalk ? { forkTalk } : {}),
      ...(forkQuestion && command.draftStatus === "open" ? { forkQuestion } : {}),
      ...(forkSettledAs && command.draftStatus === "open" ? { forkSettledAs } : {}),
    };
  }
  const previous = items
    .filter(
      (item): item is DraftItem =>
        item.type === "comma_draft" && item.conversationId === command.conversationId,
    )
    .toSorted((left, right) => left.ordinal - right.ordinal)
    .at(-1);
  if (
    command.draftStatus !== "open" ||
    previous?.draftStatus !== "superseded" ||
    !previous.forkTalk ||
    previous.forkSettledAs
  )
    return {};
  const { forkTalk } = withBotWord(previous, { news: "changed" }, now);
  return {
    forkTalk: {
      ...forkTalk!,
      drafts: [
        ...(forkTalk!.drafts ?? []),
        {
          draftId: previous.draftId,
          text: previous.text,
          ...(previous.subject === undefined ? {} : { subject: previous.subject }),
          ...(previous.forkContext ? { context: previous.forkContext } : {}),
          ...(previous.forkTitle ? { title: previous.forkTitle } : {}),
          at: DateTime.formatIso(previous.startedAt ?? previous.updatedAt),
        },
      ],
    },
  };
}

/**
 * What a draft takes over: from the card it replaces, or from the answered request it carries out,
 * whose place in the Inbox it then has.
 */
export const carriedInboxTalk = Effect.fn("ForkInboxTalk.carried")(function* (
  command: Pick<DraftItem, "conversationId" | "draftStatus" | "forkFollows">,
  existing: OrchestrationV2TurnItem | undefined,
  items: readonly OrchestrationV2TurnItem[],
  now: DateTime.Utc,
  { threadId, store }: { readonly threadId: ThreadId; readonly store: Store },
) {
  const carried = draftTalk(command, existing, items, now);
  const { forkFollows } = command;
  if (existing || carried.forkTalk || !forkFollows || command.draftStatus !== "open")
    return carried;
  const { item } = yield* store.getRuntimeResponseContext(threadId, forkFollows);
  if (item?.type !== "user_input_request" || item.status !== "completed" || item.forkReopenedAs)
    return carried;
  const {
    awaiting: _awaiting,
    waitingSince: _since,
    ...talk
  } = item.forkTalk ?? {
    id: item.requestId,
    messages: [],
  };
  return {
    forkTalk: {
      ...talk,
      // A draft counts its own versions, and all of this was said before the first.
      messages: talk.messages.map((message) => ({ ...message, revision: 1 })),
      news: "changed",
    },
  };
});

/** The user opened it, so it is no longer news. */
export const seenInboxTalk = Effect.fn("ForkInboxTalk.seen")(function* (
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  store: Store,
) {
  const item = yield* findTalkItem(threadId, { requestId }, store);
  if (!item?.forkTalk?.news) return [];
  const { news: _news, ...forkTalk } = item.forkTalk;
  return [updated({ ...item, forkTalk }, yield* DateTime.now)];
});

/** The run that has a message now: the one it started or steered, or the last that took it over. */
export function talkRunOf(
  message: Pick<OrchestrationV2ConversationMessage, "id" | "runId">,
  runs: readonly OrchestrationV2Run[],
): OrchestrationV2Run | undefined {
  const first =
    runs.findLast((run) => run.userMessageId === message.id) ??
    runs.find((run) => run.id === message.runId);
  if (!first) return undefined;
  let current = first;
  for (let hops = 0; hops < runs.length; hops++) {
    const next = runs.findLast(
      (run) =>
        run.id !== current.id &&
        run.ordinal > current.ordinal &&
        (run.restartContinuationOfRunId === current.id ||
          run.manualContinuationOfRunId === current.id ||
          run.usageLimitContinuationOfRunId === current.id ||
          (forkBotOriginRun(run, runs).id === current.id &&
            forkBotOriginRun(run, runs).id !== run.id)),
    );
    if (!next) break;
    current = next;
  }
  return current;
}

const RECENT_RUNS = 100;
const readTalkRun = Effect.fn("ForkInboxTalk.readRun")(function* (
  threadId: ThreadId,
  message: Pick<OrchestrationV2ConversationMessage, "id" | "runId">,
  store: Pick<Store, "getThreadRecords">,
) {
  const recent = yield* store.getThreadRecords(threadId, ["runs"], { latestRunLimit: RECENT_RUNS });
  const run = talkRunOf(message, recent.runs);
  if (run || !message.runId) return run;
  const older = yield* store.getThreadRecords(threadId, ["runs"], { runIds: [message.runId] });
  return talkRunOf(message, older.runs);
});

/**
 * Brings an item back once the run that had its message is over: with the bot's last words, or with
 * why there are none. Reads everything from the server's own records, so calling it early or twice
 * does nothing.
 */
export const returnInboxTalk = Effect.fn("ForkInboxTalk.return")(function* (
  threadId: ThreadId,
  requestId: RuntimeRequestId,
  store: Store,
) {
  const item = yield* findTalkItem(threadId, { requestId }, store);
  const talk = item?.forkTalk;
  if (!item || !talk?.awaiting) return [];
  const message = (yield* store.getMessagesById(threadId, [talk.awaiting])).get(talk.awaiting);
  const run = message && (yield* readTalkRun(threadId, message, store));
  const now = yield* DateTime.now;
  const unfinished = talk.messages.at(-1)?.from === "t3";
  if (run && !isOver(run)) {
    if (talk.waitingSince || !unfinished) return [];
    // T3 picked the work up again after a restart or a usage limit, so the bot has it after all.
    const { news: _news, ...rest } = talk;
    const forkTalk = {
      ...rest,
      messages: talk.messages.slice(0, -1),
      waitingSince:
        talk.messages.findLast(({ from }) => from === "user")?.at ?? DateTime.formatIso(now),
    };
    return [updated({ ...item, forkTalk }, now)];
  }
  // A message the run never read goes out again with the next one.
  if (
    run &&
    (run.status === "completed" || run.status === "failed") &&
    (yield* isUnread(threadId, run, talk.awaiting, store))
  )
    return [];
  if (run?.status === "completed") {
    const returns = talk.waitingSince !== undefined || unfinished;
    const { messages } = yield* store.getThreadRecords(threadId, ["messages"], {
      messageRunIds: [run.id],
      messageRoles: ["assistant"],
    });
    const words = messages
      .filter((said) => said.text.trim())
      .toSorted((a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt))
      .at(-1)
      ?.text.trim();
    const back = withBotWord(
      item,
      { reply: words?.slice(0, MAX_BOT_WORDS), news: returns ? "replied" : null },
      now,
    );
    const { awaiting: _done, ...forkTalk } = back.forkTalk!;
    return [
      updated(
        {
          ...back,
          // The change came back before these words did, and may have been seen since.
          forkTalk: { ...forkTalk, ...(!returns && talk.news ? { news: talk.news } : {}) },
        },
        now,
      ),
    ];
  }
  // It already changed, so an unfinished run takes nothing from the user; clear awaiting once over.
  if (!talk.waitingSince) {
    if (run?.status === "queued" || talk.news === "unfinished") return [];
    const { awaiting: _done, ...rest } = talk;
    return [updated({ ...item, forkTalk: rest }, now)];
  }
  const { waitingSince: _since, ...rest } = talk;
  const note =
    run === undefined
      ? "failed"
      : run.status !== "failed"
        ? "stopped"
        : (yield* ranOut(threadId, run, store))
          ? "limited"
          : "failed";
  return [
    updated(
      {
        ...item,
        // `awaiting` stays: a retry of the run can still answer.
        forkTalk: {
          ...say(rest, {
            id: `t3:${run?.id ?? talk.awaiting}`,
            from: "t3",
            text: "",
            at: DateTime.formatIso(now),
            revision: talkRevision(item),
            note,
          }),
          news: "unfinished",
        },
      },
      now,
    ),
  ];
});

const isUnread = Effect.fn("ForkInboxTalk.isUnread")(function* (
  threadId: ThreadId,
  run: OrchestrationV2Run,
  messageId: MessageId,
  store: Store,
) {
  if (run.userMessageId === messageId) return false;
  const { turnItems } = yield* store.getThreadRecords(threadId, ["turnItems"], {
    turnItemTypes: ["user_message"],
    turnItemStatuses: ["pending"],
    turnItemRunIds: [run.id],
    messageRoles: [],
  });
  return turnItems.some((item) => item.type === "user_message" && item.messageId === messageId);
});

const ranOut = Effect.fn("ForkInboxTalk.ranOut")(function* (
  threadId: ThreadId,
  run: OrchestrationV2Run,
  store: Store,
) {
  const { turnItems } = yield* store.getThreadRecords(threadId, ["turnItems"], {
    turnItemRunIds: [run.id],
    turnItemTypes: ["error"],
    messageRoles: [],
  });
  return latestRootProviderFailure(run, turnItems)?.class === "usage_limit";
});
