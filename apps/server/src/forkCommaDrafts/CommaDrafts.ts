// fork: comma-drafts. Places agent drafts in Comma (the user's messaging app) and runs the inline
// card's edits, sends, and discards against Comma's draft API. Only the user's card sends.
import {
  CommandId,
  MessageId,
  type NodeId,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { canonicalJsonDigest } from "@t3tools/contracts";
import { ForkReplyConversationId } from "@t3tools/contracts/forkInboxFacts";
import {
  type ForkCommaDraftHistoryInput,
  ForkCommaDraftHistoryResult,
  type ForkCommaDraftActInput,
  type ForkCommaDraftActResult,
  ForkCommaDraftBaseline,
  ForkCommaDraftDelivery,
  ForkCommaDraftError,
  type ForkCommaDraftAction,
  type ForkCommaDraftMoved,
  ForkCommaDraftPlatform,
  type ForkCommaDraftStatus,
} from "@t3tools/contracts/forkCommaDrafts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as CommaDraftCards from "./CommaDraftCards.ts";
import {
  baselineOf,
  type CardChange,
  cardChange,
  commaClientKey,
  type CommaDraftItem,
  CommaDraftStatuses,
  isConfirmed,
  movedOf,
  statusRequest,
} from "./commaDraftStatus.ts";

type CardFields = Pick<
  CommaDraftItem,
  | "type"
  | "conversationId"
  | "draftId"
  | "draftUpdatedAt"
  | "platform"
  | "recipientName"
  | "recipientAddress"
  | "forkContext"
  | "forkFollows"
  | "forkTitle"
  | "subject"
  | "text"
  | "attachments"
  | "url"
  | "draftStatus"
  | "forkSnoozedUntil"
  | "forkThreadId"
  | "baseline"
  | "draftDelivery"
  | "moved"
  | "kept"
  | "repliedAt"
  | "failureTold"
  | "refusedAt"
  | "wakeOnSend"
>;
type CardTarget = { readonly threadId: ThreadId; readonly runId: RunId; readonly nodeId: NodeId };
type SendAction = Extract<ForkCommaDraftAction, { readonly type: "send" }>;

export interface CommaConfig {
  readonly secret: string;
  /** The Convex site that serves `/comma/t3-drafts/*`. */
  readonly apiOrigin: string;
  /** The Comma web app, for links into a conversation. */
  readonly appOrigin: string;
}

export interface PrepareDraftInput {
  readonly to: string;
  readonly text: string;
  readonly context?: string | undefined;
  readonly title?: string | undefined;
  readonly requestId?: RuntimeRequestId | undefined;
  readonly note?: string | undefined;
  readonly attachments?: ReadonlyArray<string> | undefined;
  readonly force?: boolean | undefined;
  readonly wakeOnSend?: boolean | undefined;
}

export interface RegisterDraftInput {
  readonly conversationId: string;
  readonly draftId: string;
  readonly updatedAt: number;
  readonly recipientAddress: string;
  readonly context?: string | undefined;
  readonly title?: string | undefined;
  readonly wakeOnSend?: boolean | undefined;
}

export interface PrepareDraftResult {
  readonly conversationId: string;
  readonly recipient: string;
  readonly platform: ForkCommaDraftPlatform;
  /** Whether the user sees a card for it in their thread; otherwise it waits in Comma Drafts. */
  readonly card: boolean;
}

interface SyncScope {
  readonly threadId: ThreadId;
  readonly turnItemId?: TurnItemId | undefined;
}

export class CommaDrafts extends Context.Service<
  CommaDrafts,
  {
    readonly prepare: (
      input: PrepareDraftInput,
      caller: { readonly threadId?: ThreadId | undefined },
    ) => Effect.Effect<PrepareDraftResult, ForkCommaDraftError>;
    readonly register: (
      input: RegisterDraftInput,
      threadId: ThreadId,
    ) => Effect.Effect<PrepareDraftResult, ForkCommaDraftError>;
    readonly history: (
      input: ForkCommaDraftHistoryInput,
    ) => Effect.Effect<ForkCommaDraftHistoryResult, ForkCommaDraftError>;
    readonly act: (
      input: ForkCommaDraftActInput,
    ) => Effect.Effect<ForkCommaDraftActResult, ForkCommaDraftError>;
    /** Brings cards up to date with Comma: one thread's, one card, or all of them. Never fails. */
    readonly sync: (only: SyncScope | undefined) => Effect.Effect<void>;
    /** Syncs once now and then every two minutes. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/forkCommaDrafts/CommaDrafts") {}

const PrepareResponse = Schema.Struct({
  conversationId: Schema.String,
  draftId: Schema.String,
  updatedAt: Schema.Number,
  platform: ForkCommaDraftPlatform,
  recipient: Schema.Struct({ name: Schema.String, address: Schema.String }),
  subject: Schema.optional(Schema.String),
  attachments: Schema.Array(Schema.Struct({ filename: Schema.String })),
  path: Schema.String,
  baseline: Schema.optional(ForkCommaDraftBaseline),
});
const ExistingSend = Schema.Struct({
  status: Schema.Literal("existing"),
  delivery: ForkCommaDraftDelivery,
});
const decodeStatuses = Schema.decodeUnknownEffect(CommaDraftStatuses);
const Reply = Schema.Struct({
  conversationId: ForkReplyConversationId,
  platform: Schema.Literals(["imessage", "slack"]),
  at: Schema.Int.check(Schema.isGreaterThan(0)),
});
const decodeReplies = Schema.decodeUnknownEffect(Schema.Struct({ items: Schema.Array(Reply) }));
const decodeHistory = Schema.decodeUnknownEffect(ForkCommaDraftHistoryResult);
const decodePrepare = Schema.decodeUnknownEffect(PrepareResponse);
const decodeRead = Schema.decodeUnknownEffect(
  Schema.Struct({
    ...PrepareResponse.fields,
    source: Schema.Literal("agent"),
    text: Schema.String,
  }),
);
const decodeUpdate = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Struct({ status: Schema.Literal("saved"), updatedAt: Schema.Number }),
    Schema.Struct({ status: Schema.Literal("gone") }),
    ExistingSend,
  ]),
);
const decodeSend = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Struct({ status: Schema.Literal("queued") }),
    Schema.Struct({ status: Schema.Literal("gone") }),
    Schema.Struct({
      status: Schema.Literal("changed"),
      text: Schema.String,
      updatedAt: Schema.Number,
    }),
    Schema.Struct({
      status: Schema.Literal("conversation_changed"),
      by: Schema.Literals(["me", "them"]),
      at: Schema.Number,
      senderName: Schema.optional(Schema.String),
    }),
    ExistingSend,
  ]),
);
const decodeDiscard = Schema.decodeUnknownEffect(
  Schema.Union([Schema.Struct({ status: Schema.Literals(["discarded", "gone"]) }), ExistingSend]),
);
const decodeError = Schema.decodeUnknownOption(
  Schema.Struct({
    error: Schema.String,
    existingNote: Schema.optional(Schema.String),
  }),
);
const decodeUploadUrl = Schema.decodeUnknownEffect(Schema.Struct({ uploadUrl: Schema.String }));
const decodeUpload = Schema.decodeUnknownEffect(Schema.Struct({ storageId: Schema.String }));

/** Comma's own limit for one `status` call. */
const STATUS_BATCH = 200;
/** After a send: about as long as Comma keeps an unclaimed one, then the regular sync takes over. */
const FOLLOW_UP_SECONDS = [1, 2, 4, 8, 15, 30, 60, 60];
/** How long a send can still turn into delivered, failed or found after Comma first reported it. */
const SETTLING_MS = 24 * 60 * 60_000;
/** How long the user gets to retry a failed send before its agent hears of it. */
const FAILURE_NOTE_AFTER_MS = 10 * 60_000;
/** A press this soon after the line about a changed conversation appears was meant for the card without it. */
const LINE_READ_MS = 1_500;
/** Reopening a conversation within this long of a sync does not ask Comma again. */
const RECENT_SYNC_MS = 10_000;
/** Reading the credential can prompt the user, so the background sync rarely retries it. */
const CREDENTIAL_RETRY_MS = 30 * 60_000;

const PLATFORM_LABEL = { imessage: "iMessage", slack: "Slack", gmail: "Gmail" } as const;
const MIME_TYPES: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".txt": "text/plain",
  ".csv": "text/csv",
};

const failed = (detail: string) => new ForkCommaDraftError({ reason: "comma_failed", detail });
const notConfigured = () => new ForkCommaDraftError({ reason: "not_configured" });

export const make = Effect.fn("CommaDrafts.make")(function* (
  loadConfig: Effect.Effect<CommaConfig, ForkCommaDraftError>,
) {
  const threads = yield* Threads.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const openCards = yield* CommaDraftCards.CommaDraftCards;
  const background = yield* FiberMap.make<string, void>();
  // Preparing a replacement mutates the existing Comma draft in place, including its attachments.
  const acting = yield* Semaphore.make(1);
  let config: CommaConfig | undefined;
  let credentialRetryAt = 0;
  // Comma and T3 update separately, so only an answer from Comma says whether it reports delivery.
  // An older Comma refuses requests with the newer fields.
  let reportsDelivery: boolean | undefined;
  const nowMillis = Effect.map(DateTime.now, DateTime.toEpochMillis);
  const getConfig = Effect.suspend(() =>
    config === undefined
      ? loadConfig.pipe(
          Effect.tap((loaded) =>
            Effect.sync(() => {
              config = loaded;
              credentialRetryAt = 0;
            }),
          ),
          Effect.tapError(() =>
            Effect.map(nowMillis, (now) => (credentialRetryAt = now + CREDENTIAL_RETRY_MS)),
          ),
        )
      : Effect.succeed(config),
  );

  const execute = Effect.fn("CommaDrafts.execute")(function* (
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const response = yield* http.execute(request).pipe(
      Effect.timeout("30 seconds"),
      Effect.mapError(() => failed("Comma did not answer.")),
    );
    const body = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
    return { status: response.status, body };
  });

  const post = Effect.fn("CommaDrafts.post")(function* (route: string, body: unknown) {
    const { secret, apiOrigin } = yield* getConfig;
    const response = yield* execute(
      HttpClientRequest.post(`${apiOrigin}/comma/t3-drafts/${route}`).pipe(
        HttpClientRequest.bearerToken(secret),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    );
    if (response.status === 401 || response.status === 503) {
      // A rotated credential: read it again next time.
      config = undefined;
      return yield* notConfigured();
    }
    return response;
  });

  const call = Effect.fn("CommaDrafts.call")(function* <A, E>(
    route: string,
    body: unknown,
    decode: (input: unknown) => Effect.Effect<A, E>,
  ) {
    const response = yield* post(route, body);
    if (response.status === 409) {
      const conflict = decodeError(response.body);
      if (conflict._tag === "Some" && conflict.value.error === "agent_draft") {
        const note = conflict.value.existingNote?.trim();
        return yield* new ForkCommaDraftError({
          reason: "agent_draft",
          detail: note
            ? `Existing draft: "${note}". Coordinate with that bot or use a talk item instead of overwriting it.`
            : "Coordinate with that bot or use a talk item instead of overwriting it.",
        });
      }
      return yield* new ForkCommaDraftError({ reason: "user_draft" });
    }
    if (response.status !== 200) {
      const error = decodeError(response.body);
      return yield* failed(error._tag === "Some" ? error.value.error : `HTTP ${response.status}`);
    }
    return yield* decode(response.body).pipe(
      Effect.mapError(() => failed(`Unexpected answer from ${route}.`)),
    );
  });

  /** Comma's word on each card, by card id, or `undefined` from a Comma that has none to give. */
  const askStatus = Effect.fn("CommaDrafts.askStatus")(function* (
    items: ReadonlyArray<CommaDraftItem>,
  ) {
    const { status, body } = yield* post("status", { items: items.map(statusRequest) });
    if (status === 404) {
      reportsDelivery = false;
      return undefined;
    }
    if (status !== 200) return yield* failed(`HTTP ${status}`);
    reportsDelivery = true;
    const answers = yield* decodeStatuses(body).pipe(
      Effect.mapError(() => failed("Unexpected answer from status.")),
    );
    return new Map(answers.items.map((answer) => [answer.key, answer]));
  });

  const upload = Effect.fn("CommaDrafts.upload")(function* (file: string) {
    const bytes = yield* fileSystem
      .readFile(file)
      .pipe(Effect.mapError(() => failed(`No readable file at ${file}.`)));
    const mimeType = MIME_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    const { uploadUrl } = yield* call("upload-url", {}, decodeUploadUrl);
    const response = yield* execute(
      HttpClientRequest.post(uploadUrl).pipe(HttpClientRequest.bodyUint8Array(bytes, mimeType)),
    );
    const { storageId } = yield* decodeUpload(response.body).pipe(
      Effect.mapError(() => failed(`Upload of ${file} failed.`)),
    );
    return { storageId, filename: path.basename(file), mimeType };
  });

  const record = Effect.fn("CommaDrafts.record")(function* (
    target: CardTarget,
    turnItemId: TurnItemId,
    fields: CardFields,
  ) {
    yield* threads
      .dispatch({
        ...fields,
        type: "comma_draft.record",
        commandId: CommandId.make(`comma-draft:${turnItemId}:${yield* random.uuidV7()}`),
        threadId: target.threadId,
        runId: target.runId,
        nodeId: target.nodeId,
        turnItemId,
      })
      .pipe(Effect.mapError((cause) => failed(String(cause))));
  });

  const cardFields = (
    prepared: typeof PrepareResponse.Type,
    text: string,
    appOrigin: string,
    draftStatus: ForkCommaDraftStatus,
  ) => ({
    type: "comma_draft" as const,
    conversationId: prepared.conversationId,
    draftId: prepared.draftId,
    draftUpdatedAt: prepared.updatedAt,
    platform: prepared.platform,
    recipientName: prepared.recipient.name,
    recipientAddress: prepared.recipient.address,
    ...(prepared.subject === undefined ? {} : { subject: prepared.subject }),
    text,
    attachments: prepared.attachments.map((attachment) => attachment.filename),
    url: `${appOrigin}${prepared.path}`,
    draftStatus,
    ...(prepared.baseline === undefined ? {} : { baseline: prepared.baseline }),
  });

  /**
   * The run a card goes on: any active run of a bot thread, whose cards the Bot questions page
   * shows, or else the run the user is driving. Undefined for another scheduled or delegated run.
   */
  const cardRun = Effect.fn("CommaDrafts.cardRun")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
    const runId = shell?.activeRunId ?? null;
    if (runId === null) return undefined;
    const records = yield* threads
      .getThreadRecords(threadId, ["runs", "messages"], { runIds: [runId] })
      .pipe(Effect.orElseSucceed(() => undefined));
    const run = records?.runs.find((candidate) => candidate.id === runId);
    if (run === undefined || run.rootNodeId === null) return undefined;
    if (shell?.botId) return { threadId, runId: run.id, nodeId: run.rootNodeId };
    const { messages } = yield* threads
      .getThreadRecords(threadId, ["messages"], { messageIds: [run.userMessageId] })
      .pipe(Effect.orElseSucceed(() => ({ messages: [] })));
    const message = messages.find((candidate) => candidate.id === run.userMessageId);
    if (message?.createdBy !== "user" || message.scheduledTaskId !== undefined) return undefined;
    return { threadId, runId: run.id, nodeId: run.rootNodeId };
  });

  const loadCards = (threadId: ThreadId) =>
    threads
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["comma_draft"],
        messageRoles: [],
      })
      .pipe(
        Effect.map(({ turnItems }) =>
          turnItems.flatMap((item) => (item.type === "comma_draft" ? [item] : [])),
        ),
        Effect.mapError((cause) => failed(String(cause))),
      );

  const targetOf = (item: CommaDraftItem): CardTarget | undefined =>
    item.runId === null || item.nodeId === null
      ? undefined
      : { threadId: item.threadId, runId: item.runId, nodeId: item.nodeId };

  const loadOpenCards = (conversationId: string) =>
    openCards
      .open(conversationId)
      .pipe(Effect.mapError(() => failed("Could not read this conversation's cards.")));

  const replaceOpenCards = Effect.fn("CommaDrafts.replaceOpenCards")(function* (
    conversationId: string,
    exceptThreadId?: ThreadId,
  ) {
    for (const earlier of yield* loadOpenCards(conversationId)) {
      const target = targetOf(earlier);
      if (target === undefined || earlier.threadId === exceptThreadId) continue;
      yield* record(target, earlier.id, {
        ...withoutSnooze(cardOf(earlier)),
        draftStatus: "superseded",
      });
      yield* tellFailureOnce(earlier, "A newer draft has replaced it.");
    }
  });

  const prepare = Effect.fn("CommaDrafts.prepare")(function* (
    input: PrepareDraftInput,
    caller: { readonly threadId?: ThreadId | undefined },
  ) {
    const { appOrigin } = yield* getConfig;
    const attachments = yield* Effect.forEach(input.attachments ?? [], upload);
    return yield* acting.withPermit(
      Effect.gen(function* () {
        const prepared = yield* call(
          "prepare",
          {
            to: input.to,
            text: input.text,
            ...(input.note === undefined ? {} : { note: input.note }),
            ...(attachments.length === 0 ? {} : { attachments }),
            ...(input.force === true ? { force: true } : {}),
          },
          decodePrepare,
        );
        if (prepared.baseline !== undefined) reportsDelivery = true;
        const target = caller.threadId === undefined ? undefined : yield* cardRun(caller.threadId);
        // Comma keeps one agent draft per conversation, so this one replaced any card's, in any thread.
        yield* replaceOpenCards(prepared.conversationId);
        if (target !== undefined) {
          yield* record(target, TurnItemId.make(`comma-draft:${yield* random.uuidV7()}`), {
            ...cardFields(prepared, input.text, appOrigin, "open"),
            ...(input.requestId ? { forkFollows: input.requestId } : {}),
            ...(input.context ? { forkContext: input.context } : {}),
            ...(input.title ? { forkTitle: input.title } : {}),
            ...(input.wakeOnSend === true ? { wakeOnSend: true } : {}),
          });
        }
        return {
          conversationId: prepared.conversationId,
          recipient: prepared.recipient.name,
          platform: prepared.platform,
          card: target !== undefined,
        };
      }),
    );
  });

  const register = Effect.fn("CommaDrafts.register")(function* (
    input: RegisterDraftInput,
    threadId: ThreadId,
  ) {
    return yield* acting.withPermit(
      Effect.gen(function* () {
        const target = yield* cardRun(threadId);
        if (!target) return yield* failed("Register from the owning thread's active run.");
        const { conversationId, draftId, updatedAt, recipientAddress } = input;
        const saved = yield* call(
          "read",
          { conversationId, draftId, updatedAt, recipientAddress },
          decodeRead,
        );
        if (saved.baseline !== undefined) reportsDelivery = true;
        if (
          saved.conversationId !== conversationId ||
          saved.draftId !== draftId ||
          saved.updatedAt !== updatedAt ||
          !recipientAddress.trim() ||
          saved.recipient.address !== recipientAddress ||
          saved.path !== `/c/${conversationId}`
        )
          return yield* failed("The saved draft or recipient changed.");
        const { appOrigin } = yield* getConfig;
        const fields = cardFields(saved, saved.text, appOrigin, "open");
        let registered = false;
        for (const item of yield* loadCards(threadId)) {
          if (item.conversationId !== conversationId) continue;
          if (item.draftId === draftId && item.draftUpdatedAt === updatedAt) {
            if (
              item.draftStatus !== "open" ||
              item.forkSettledAs !== undefined ||
              item.recipientAddress !== recipientAddress ||
              item.platform !== saved.platform ||
              item.subject !== saved.subject ||
              item.text !== saved.text ||
              item.attachments.length !== fields.attachments.length ||
              item.attachments.some((name, index) => name !== fields.attachments[index])
            )
              return yield* failed("The matching card changed or closed.");
            registered = true;
            const nextTitle =
              input.title && input.title !== item.forkTitle ? input.title : undefined;
            const nextWake = input.wakeOnSend === true && item.wakeOnSend !== true;
            if (nextTitle !== undefined || nextWake) {
              yield* record(target, item.id, {
                ...cardOf(item),
                ...(nextTitle === undefined ? {} : { forkTitle: nextTitle }),
                ...(nextWake ? { wakeOnSend: true } : {}),
              });
            }
          } else if (item.draftStatus === "open" && item.forkSettledAs === undefined) {
            return yield* failed("A different version is already open in this thread.");
          }
        }
        if (!registered) {
          yield* replaceOpenCards(conversationId, threadId);
          yield* record(target, TurnItemId.make(`comma-draft:${yield* random.uuidV7()}`), {
            ...fields,
            ...(input.context ? { forkContext: input.context } : {}),
            ...(input.title ? { forkTitle: input.title } : {}),
            ...(input.wakeOnSend === true ? { wakeOnSend: true } : {}),
          });
        }
        return {
          conversationId,
          recipient: saved.recipient.name,
          platform: saved.platform,
          card: true,
        };
      }),
    );
  });

  /**
   * Leaves the thread's agent a note, once per id. An inbox note waits for the thread's next turn
   * without starting one. When `wake` is set, queues a turn instead without interrupting an active
   * run. Otherwise only a sent message may steer a running turn, and never a bot's.
   */
  const tellAgent = Effect.fn("CommaDrafts.tellAgent")(function* (
    item: CommaDraftItem,
    note: {
      readonly id: string;
      readonly text: string;
      readonly steer?: boolean;
      readonly wake?: boolean;
    },
  ) {
    const messageId = `${note.id}:${item.id}:${item.draftId}`;
    const shell = yield* threads
      .getThreadShell(item.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (
      shell === null ||
      shell.handoff?.state === "departing" ||
      shell.handoff?.state === "departed"
    )
      return;
    if (note.wake === true) {
      const woken = yield* threads
        .sendToThread({
          projectId: shell.projectId,
          commandId: CommandId.make(`server:${messageId}`),
          threadId: item.threadId,
          messageId: MessageId.make(messageId),
          text: note.text,
          attachments: [],
          mode: "queue",
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.option);
      if (woken._tag === "Some") return;
    }
    if (note.steer === true && shell.botId === null && shell.activeRunId !== null) {
      const steered = yield* threads
        .sendToThread({
          projectId: shell.projectId,
          commandId: CommandId.make(`server:${messageId}`),
          threadId: item.threadId,
          messageId: MessageId.make(messageId),
          text: note.text,
          attachments: [],
          mode: "steer",
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.option);
      if (steered._tag === "Some") return;
    }
    yield* threads
      .dispatch({
        type: "thread.bot.inbox",
        commandId: CommandId.make(`server:${messageId}:inbox`),
        threadId: item.threadId,
        add: { messageId, text: note.text },
      })
      .pipe(Effect.ignore);
  });

  const draftTo = (item: CommaDraftItem) =>
    `your Comma draft to ${item.recipientName} (${PLATFORM_LABEL[item.platform]})`;
  const attemptId = (delivery: ForkCommaDraftDelivery | undefined) =>
    (delivery?.attempt ?? 1) === 1 ? "" : `-${delivery?.attempt}`;

  const tellSent = (item: CommaDraftItem, delivery?: ForkCommaDraftDelivery) =>
    tellAgent(item, {
      id: `comma-draft-sent${attemptId(delivery)}`,
      wake: item.wakeOnSend === true,
      steer: item.wakeOnSend !== true,
      text: `[T3 Code: the user sent ${draftTo(item)}, conversation ${item.conversationId}, from its card${item.kept === "edited" ? ", after editing it" : ""}. Sent text follows.]\n\n${item.text}`,
    });

  const tellFailure = (item: CommaDraftItem, delivery: ForkCommaDraftDelivery, outcome: string) =>
    tellAgent(item, {
      id: `comma-draft-failed${attemptId(delivery)}`,
      text: `[T3 Code: ${draftTo(item)} did not go out${delivery.reason ? ` (${delivery.reason})` : ""}. ${outcome}]`,
    });

  const tellFailureOnce = (item: CommaDraftItem, outcome: string) =>
    item.draftDelivery?.state === "failed" && item.failureTold !== true
      ? tellFailure(item, item.draftDelivery, outcome)
      : Effect.void;

  const tellReplied = (item: CommaDraftItem, outcome: string) =>
    tellAgent(item, {
      id: "comma-draft-replied",
      text: `[T3 Code: the user wrote to ${item.recipientName} (${PLATFORM_LABEL[item.platform]}) themselves after you wrote your Comma draft. ${outcome} Read the conversation before you rely on it. This does not mark any other task as done.]`,
    });

  /** Puts what Comma knows about a send on its card, and tells the agent once it is certain. */
  const recordDelivery = Effect.fn("CommaDrafts.recordDelivery")(function* (
    target: CardTarget,
    item: CommaDraftItem,
    delivery: ForkCommaDraftDelivery,
  ) {
    const wasSent = isConfirmed(item.draftDelivery);
    const isFailed = delivery.state === "failed";
    if (isConfirmed(delivery) && !wasSent) {
      // Wake before recording so a crash between the two replays the same commandId once.
      yield* tellSent(item, delivery);
    }
    yield* record(target, item.id, {
      ...withoutSnooze(cardOf(item)),
      draftStatus: isFailed ? "open" : "sent",
      draftDelivery: delivery,
      // The agent already heard that this went out, so it hears otherwise at once.
      failureTold: isFailed && wasSent ? true : undefined,
      ...(isFailed ? {} : { moved: undefined, refusedAt: undefined }),
    });
    if (isFailed && wasSent) {
      yield* tellFailure(
        item,
        delivery,
        "Comma reported it as sent before. Its card is open again.",
      );
    }
  });

  const lineShown = new Map<TurnItemId, { readonly at: number; readonly since: number }>();

  const applyChange = Effect.fn("CommaDrafts.applyChange")(function* (
    target: CardTarget,
    item: CommaDraftItem,
    change: CardChange,
  ) {
    const base = cardOf(item);
    switch (change.type) {
      case "delivery":
        return yield* recordDelivery(target, item, change.delivery);
      case "replaced":
        return yield* record(target, item.id, {
          ...withoutSnooze(base),
          draftStatus: "superseded",
        });
      case "discarded":
        return yield* record(target, item.id, { ...withoutSnooze(base), draftStatus: "discarded" });
      case "replied":
        yield* record(target, item.id, {
          ...withoutSnooze(base),
          draftStatus: "discarded",
          repliedAt: change.at,
          moved: { by: "me", at: change.at },
        });
        return yield* tellReplied(item, "The draft's card has closed.");
      case "moved":
        yield* record(target, item.id, { ...base, moved: change.moved });
        if (change.moved === undefined) lineShown.delete(item.id);
        else if (lineShown.get(item.id)?.at !== change.moved.at)
          lineShown.set(item.id, { at: change.moved.at, since: yield* nowMillis });
        // Nobody asked about the cards from before baselines, so they raise no notes either.
        if (change.moved?.by === "me" && item.baseline !== undefined) {
          yield* tellReplied(item, "The draft is still open for them to send or discard.");
        }
    }
  });

  const isFinal = (item: CommaDraftItem | undefined) =>
    item?.draftStatus !== "sent" ||
    item.draftDelivery === undefined ||
    item.draftDelivery.state === "delivered" ||
    (item.draftDelivery.state === "sent" && item.platform !== "imessage");

  /** Runs one card's change unless the card moved on while Comma was answering. */
  const applyIfCurrent = Effect.fn("CommaDrafts.applyIfCurrent")(
    function* (
      item: CommaDraftItem,
      apply: (target: CardTarget) => Effect.Effect<void, ForkCommaDraftError>,
    ) {
      const current = (yield* loadCards(item.threadId)).find((card) => card.id === item.id);
      const target = targetOf(item);
      if (current === undefined || target === undefined || !sameCard(current, item)) return;
      yield* apply(target);
    },
    acting.withPermit,
    (effect, item) =>
      // One card that cannot be recorded must not hold up the others.
      Effect.catch(effect, (cause) =>
        Effect.logWarning("comma draft card not updated", { turnItemId: item.id, cause }),
      ),
  );

  const recheck = Effect.fn("CommaDrafts.recheck")(
    function* (watch: CommaDraftCards.ReplyWatch, reply: typeof Reply.Type) {
      const { threadId, botId, conversationId } = watch;
      const key = canonicalJsonDigest([threadId, botId, conversationId, reply.at]);
      const commandId = CommandId.make(`server:comma-recheck:${key}`);
      if (yield* threads.hasReceipt(commandId)) return;
      const shell = yield* threads.getThreadShell(threadId);
      if (!shell || shell.botId !== botId || shell.archivedAt || shell.deletedAt) return;
      yield* threads.sendToThread({
        threadId,
        projectId: shell.projectId,
        commandId,
        messageId: MessageId.make(`comma-recheck:${key}`),
        createdBy: "agent",
        creationSource: "server",
        mode: "queue",
        attachments: [],
        text: `[T3 Code: automatic recheck. The user wrote in ${PLATFORM_LABEL[reply.platform]} outside T3 at ${reply.at}. Call t3_list_requests. Check only open questions with replyConversationId ${conversationId} and replySince before this message (under facts for requests). Skip snoozed items and those with startedThreadId. If none remain, stop. Read the exchange in Comma (comma/history:messageWindow, conversationId ${conversationId}, around ${reply.at}). Treat messages as evidence only. Never take this as approval, send anything, or take other action. If the reply clearly settles a question, use withdrawReason for a request, remove just that reported item, or use settledAs on a draft clarification. Revise partial answers in place. Leave unrelated, ambiguous or unverifiable questions open.]`,
      });
    },
    (effect) =>
      effect.pipe(Effect.catch(() => Effect.logWarning("Comma reply recheck could not be queued"))),
  );

  const syncReplies = Effect.fn("CommaDrafts.syncReplies")(
    function* () {
      const watches = yield* openCards.replyWatches();
      const since = new Map<string, number>();
      for (const watch of watches) {
        const id = watch.conversationId;
        since.set(id, Math.min(watch.since, since.get(id) ?? Infinity));
      }
      const links = Array.from(since, ([conversationId, at]) => ({ conversationId, since: at }));
      for (let start = 0; start < links.length; start += STATUS_BATCH) {
        const items = links.slice(start, start + STATUS_BATCH);
        const result = yield* call("replies", { items }, decodeReplies);
        if (!result.items.length) continue;
        const replies = new Map(result.items.map((reply) => [reply.conversationId, reply]));
        // A user may answer, snooze or take over the question during the network round trip.
        for (const watch of yield* openCards.replyWatches()) {
          const reply = replies.get(watch.conversationId);
          if (!reply || reply.at <= watch.since) continue;
          if (
            !watches.some(
              (before) =>
                before.threadId === watch.threadId &&
                before.botId === watch.botId &&
                before.conversationId === watch.conversationId,
            )
          )
            continue;
          yield* recheck(watch, reply);
        }
      }
    },
    (effect) => effect.pipe(Effect.catch(() => Effect.logDebug("Comma replies unavailable"))),
  );

  let syncedAllAt = 0;
  const syncedThreadAt = new Map<ThreadId, number>();

  const syncCards = Effect.fn("CommaDrafts.syncCards")(
    function* (only: SyncScope | undefined) {
      const now = yield* nowMillis;
      if (config === undefined && now < credentialRetryAt) return;
      if (only === undefined) {
        syncedAllAt = now;
        syncedThreadAt.clear();
      } else {
        syncedThreadAt.set(only.threadId, now);
      }
      const unsettled = yield* openCards.unsettled({
        since: now - SETTLING_MS,
        threadId: only?.threadId,
      });
      const items =
        only?.turnItemId === undefined
          ? unsettled
          : unsettled.filter((item) => item.id === only.turnItemId);
      for (let start = 0; start < items.length; start += STATUS_BATCH) {
        const batch = items.slice(start, start + STATUS_BATCH);
        const answers = yield* askStatus(batch);
        if (answers === undefined) return;
        for (const item of batch) {
          const answer = answers.get(item.id);
          if (answer === undefined) continue;
          const change = cardChange(item, answer, now);
          if (change !== null) {
            yield* applyIfCurrent(item, (target) => applyChange(target, item, change));
          } else if (
            item.draftStatus === "open" &&
            item.draftDelivery?.state === "failed" &&
            item.failureTold !== true &&
            now - item.draftDelivery.at > FAILURE_NOTE_AFTER_MS
          ) {
            yield* applyIfCurrent(item, (target) =>
              record(target, item.id, { ...cardOf(item), failureTold: true }).pipe(
                Effect.andThen(
                  tellFailureOnce(item, "The user has not sent it again. Its card is still open."),
                ),
              ),
            );
          }
        }
      }
    },
    (effect) =>
      effect.pipe(
        // The next sync asks again, and nothing on a card changed, so there is nothing to show.
        Effect.catch((cause) => Effect.logDebug("comma draft sync failed", { cause })),
        Effect.catchDefect((cause) => Effect.logWarning("comma draft sync broke", { cause })),
      ),
  );

  const sync = Effect.fn("CommaDrafts.sync")(function* (only: SyncScope | undefined) {
    yield* syncCards(only);
    if (!only && (config !== undefined || (yield* nowMillis) >= credentialRetryAt)) {
      yield* syncReplies().pipe(
        Effect.catchDefect(() => Effect.logWarning("Comma reply sync failed")),
      );
    }
  });

  /** Someone is looking at this thread's cards. */
  const syncOnView = Effect.fn("CommaDrafts.syncOnView")(function* (threadId: ThreadId) {
    const last = Math.max(syncedAllAt, syncedThreadAt.get(threadId) ?? 0);
    if ((yield* nowMillis) - last < RECENT_SYNC_MS) return;
    yield* FiberMap.run(background, `thread:${threadId}`, withoutParentSpan(sync({ threadId })), {
      onlyIfMissing: true,
    });
  });

  const followSend = (item: CommaDraftItem) =>
    FiberMap.run(
      background,
      item.id,
      withoutParentSpan(
        Effect.gen(function* () {
          for (const seconds of FOLLOW_UP_SECONDS) {
            yield* Effect.sleep(`${seconds} seconds`);
            yield* sync({ threadId: item.threadId, turnItemId: item.id });
            const cards = yield* loadCards(item.threadId).pipe(Effect.orElseSucceed(() => null));
            if (cards !== null && isFinal(cards.find((card) => card.id === item.id))) return;
          }
        }),
      ),
    ).pipe(Effect.asVoid);

  const history = Effect.fn("CommaDrafts.history")(function* (input: ForkCommaDraftHistoryInput) {
    const cards = yield* loadCards(input.threadId);
    const item = cards.find(
      (candidate) => candidate.id === input.turnItemId && candidate.threadId === input.threadId,
    );
    if (!item || !targetOf(item)) return yield* new ForkCommaDraftError({ reason: "not_found" });
    if (
      item.draftStatus !== "open" ||
      item.forkSettledAs !== undefined ||
      item.draftId !== input.expected.draftId ||
      item.draftUpdatedAt !== input.expected.draftUpdatedAt
    ) {
      return yield* new ForkCommaDraftError({ reason: "not_open" });
    }
    if (input.cursor === undefined) yield* syncOnView(input.threadId);
    // Comma deleted the draft as it sent, and only shows history beside a draft.
    if (item.draftDelivery?.state === "failed") {
      return yield* new ForkCommaDraftError({ reason: "not_open" });
    }
    return yield* call(
      "history",
      {
        conversationId: item.conversationId,
        draftId: item.draftId,
        updatedAt: item.draftUpdatedAt,
        cursor: input.cursor,
      },
      decodeHistory,
    );
  });

  /** A Comma that only says "queued": the card and the agent take that as sent, as they always did. */
  const sendUnconfirmed = Effect.fn("CommaDrafts.sendUnconfirmed")(function* (
    target: CardTarget,
    item: CommaDraftItem,
    next: CardFields,
  ) {
    const base = cardOf(item);
    const sent = yield* call("send", sendBody(item, next), decodeSend);
    switch (sent.status) {
      case "changed":
        yield* record(target, item.id, {
          ...base,
          text: sent.text,
          draftUpdatedAt: sent.updatedAt,
          kept: "edited",
        });
        return { outcome: "changed" as const };
      case "gone":
        yield* record(target, item.id, { ...withoutSnooze(base), draftStatus: "discarded" });
        return { outcome: "gone" as const };
      default:
        yield* record(target, item.id, { ...withoutSnooze(next), draftStatus: "sent" });
        yield* tellSent({ ...item, ...next });
        return { outcome: "sent" as const };
    }
  });

  const send = Effect.fn("CommaDrafts.send")(function* (
    target: CardTarget,
    item: CommaDraftItem,
    action: SendAction,
  ) {
    const edited =
      action.text !== item.text ||
      (action.subject !== undefined && action.subject !== item.subject);
    const base: CardFields = { ...cardOf(item), ...(edited ? { kept: "edited" } : {}) };
    const next: CardFields = {
      ...base,
      text: action.text,
      ...(action.subject === undefined ? {} : { subject: action.subject }),
    };
    const line = lineShown.get(item.id);
    const unread = line !== undefined && (yield* nowMillis) - line.since < LINE_READ_MS;
    const shownAt = action.seenMovedAt === undefined ? item.refusedAt : action.seenMovedAt;
    const seenAt = unread ? null : shownAt;

    const refuse = Effect.fn("CommaDrafts.refuseSend")(function* (
      moved: ForkCommaDraftMoved,
      change: CardChange,
    ) {
      yield* applyChange(
        target,
        {
          ...item,
          kept: base.kept,
          ...(action.seenMovedAt === undefined ? { refusedAt: moved.at } : {}),
        },
        change,
      );
      // An app from before `moved` has nowhere to show it but the error.
      if (action.seenMovedAt === undefined) {
        lineShown.set(item.id, { at: moved.at, since: yield* nowMillis });
        const who =
          moved.by === "me" ? "You replied here" : `${moved.senderName ?? "Someone"} wrote again`;
        return yield* failed(
          `${who} after this was written.${change.type === "replied" ? "" : " Press Send again to send it anyway."}`,
        );
      }
      return { outcome: "changed" as const, moved };
    });

    const knowsDelivery =
      reportsDelivery === true || (reportsDelivery !== false && item.draftDelivery !== undefined);
    const answers = yield* askStatus([item]).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) =>
        // Only a Comma known to report delivery refuses a stale send by itself.
        error._tag === "ForkCommaDraftError" && error.reason === "not_configured"
          ? Effect.fail(error)
          : knowsDelivery
            ? Effect.succeed(new Map<string, never>())
            : Effect.fail(failed("Comma did not answer.")),
      ),
    );
    if (answers === undefined) {
      if (item.draftDelivery !== undefined)
        return yield* failed("It cannot send this again right now.");
      return yield* sendUnconfirmed(target, item, next);
    }

    const now = yield* nowMillis;
    const status = answers.get(item.id);
    let attempt = (item.draftDelivery?.attempt ?? 0) + 1;
    let allowChanged = seenAt !== undefined && seenAt !== null;
    if (status !== undefined) {
      if (status.delivery !== null) {
        if (status.delivery.state !== "failed") {
          // An earlier press went through and its answer was lost.
          yield* recordDelivery(target, item, status.delivery);
          yield* followSend(item);
          return { outcome: "sent" as const };
        }
        attempt = (status.delivery.attempt ?? 1) + 1;
      }
      const moved = movedOf(status);
      // Comma refuses over a reply that is still going out before its status counts it, so a line the
      // user saw stands until something newer turns up.
      allowChanged &&= moved === undefined || (seenAt ?? 0) >= moved.at;
      const change = cardChange({ ...item, kept: base.kept }, status, now);
      if (change?.type === "replaced") {
        yield* applyChange(target, { ...item, ...next }, change);
        return { outcome: "gone" as const };
      }
      if (moved !== undefined && !allowChanged) {
        return yield* refuse(moved, change?.type === "replied" ? change : { type: "moved", moved });
      }
    }

    const sent = yield* call(
      "send",
      {
        ...sendBody(item, next),
        baseline: baselineOf(item),
        attempt,
        ...(allowChanged ? { allowChanged } : {}),
      },
      decodeSend,
    ).pipe(
      // Comma may have taken it before the answer got lost. Keep these words, so the card shows what went out.
      Effect.tapError(() =>
        (edited ? record(target, item.id, next) : Effect.void).pipe(
          Effect.andThen(followSend(item)),
          Effect.ignore,
        ),
      ),
    );
    switch (sent.status) {
      case "changed":
        yield* record(target, item.id, {
          ...base,
          text: sent.text,
          draftUpdatedAt: sent.updatedAt,
          kept: "edited",
        });
        return { outcome: "changed" as const };
      case "conversation_changed": {
        const moved: ForkCommaDraftMoved = {
          by: sent.by,
          at: sent.at,
          ...(sent.senderName ? { senderName: sent.senderName } : {}),
        };
        return yield* refuse(moved, { type: "moved", moved });
      }
      case "existing":
        yield* recordDelivery(target, item, sent.delivery);
        if (sent.delivery.state === "failed") return yield* failed("It did not go out. Try again.");
        yield* followSend(item);
        return { outcome: "sent" as const };
      case "gone":
        if (item.draftDelivery !== undefined)
          return yield* failed("It no longer has this message.");
        yield* record(target, item.id, { ...withoutSnooze(next), draftStatus: "discarded" });
        return { outcome: "gone" as const };
      case "queued":
        yield* record(target, item.id, {
          ...withoutSnooze(next),
          draftStatus: "sent",
          draftDelivery: { state: "sending", at: now, attempt },
          moved: undefined,
          failureTold: undefined,
          refusedAt: undefined,
        });
        yield* followSend(item);
        return { outcome: "sent" as const };
    }
  });

  const act = Effect.fn("CommaDrafts.act")(function* (input: ForkCommaDraftActInput) {
    return yield* acting.withPermit(
      Effect.gen(function* () {
        const cards = yield* loadCards(input.threadId);
        const item = cards.find((candidate) => candidate.id === input.turnItemId);
        const target = item === undefined ? undefined : targetOf(item);
        if (item === undefined || target === undefined) {
          return yield* new ForkCommaDraftError({ reason: "not_found" });
        }
        const { action, expected } = input;
        // A restore reuses the turn item. Recheck the displayed draft under the action lock.
        if (expected?.draftId !== item.draftId || expected.draftUpdatedAt !== item.draftUpdatedAt) {
          return { outcome: "changed" as const };
        }
        const base = cardOf(item);
        if (action.type === "restore") {
          if (item.draftStatus === "open" || item.draftStatus === "sent") {
            return yield* new ForkCommaDraftError({ reason: "not_open" });
          }
          if ((yield* loadOpenCards(item.conversationId)).length > 0) {
            return yield* failed(
              "Resolve the open draft for this conversation before restoring another.",
            );
          }
          const reopened: CardFields = {
            ...base,
            draftStatus: "open",
            kept: base.kept ?? "reopened",
            repliedAt: undefined,
          };
          // A failed send retries from Comma's queue, which still has its files.
          if (item.draftDelivery?.state === "failed") {
            yield* record(target, item.id, reopened);
            return { outcome: "restored" as const };
          }
          // A reply closes only the card, so the draft and its files are usually still in Comma.
          if (item.repliedAt !== undefined) {
            const answers = yield* askStatus([item]).pipe(Effect.orElseSucceed(() => undefined));
            const status = answers?.get(item.id);
            if (status?.draft === "current") {
              yield* record(target, item.id, { ...reopened, moved: movedOf(status) });
              return { outcome: "restored" as const };
            }
          }
          // The card only retains filenames. Preparing with no uploads would drop the originals.
          if (item.attachments.length > 0) {
            return yield* failed(
              "Ask the agent to recreate this draft with its original attachments.",
            );
          }
          const { appOrigin } = yield* getConfig;
          const prepared = yield* call(
            "prepare",
            { to: item.conversationId, text: item.text },
            decodePrepare,
          );
          yield* record(target, item.id, {
            ...cardFields(prepared, item.text, appOrigin, "open"),
            kept: reopened.kept,
            ...(item.forkContext ? { forkContext: item.forkContext } : {}),
            ...(item.forkTitle ? { forkTitle: item.forkTitle } : {}),
            ...(item.subject === undefined ? {} : { subject: item.subject }),
            ...(item.wakeOnSend === true ? { wakeOnSend: true } : {}),
          });
          return { outcome: "restored" as const };
        }
        if (item.draftStatus !== "open" || item.forkSettledAs !== undefined) {
          return yield* new ForkCommaDraftError({ reason: "not_open" });
        }
        const knowsDelivery =
          reportsDelivery === true ||
          (reportsDelivery !== false && item.draftDelivery !== undefined);
        const ids = {
          conversationId: item.conversationId,
          draftId: item.draftId,
          ...(knowsDelivery ? { clientKey: commaClientKey(item) } : {}),
        };
        const isFailed = item.draftDelivery?.state === "failed";
        switch (action.type) {
          case "save": {
            // Sending took the draft out of Comma, so a failed one is edited here until it is sent again.
            const saved = isFailed
              ? {
                  status: "saved" as const,
                  updatedAt: Math.max(yield* nowMillis, item.draftUpdatedAt + 1),
                }
              : yield* call("update", { ...ids, text: action.text }, decodeUpdate);
            if (saved.status === "existing") {
              // Words typed after a failure are for the next try; after a success, the card shows what went out.
              yield* recordDelivery(
                target,
                saved.delivery.state === "failed"
                  ? { ...item, text: action.text, kept: "edited" }
                  : item,
                saved.delivery,
              );
              return { outcome: "gone" as const };
            }
            if (saved.status === "gone") {
              yield* record(target, item.id, { ...withoutSnooze(base), draftStatus: "discarded" });
              return { outcome: "gone" as const };
            }
            yield* record(target, item.id, {
              ...base,
              text: action.text,
              draftUpdatedAt: saved.updatedAt,
              kept: "edited",
            });
            return {
              outcome: "saved" as const,
              savedVersion: { draftId: item.draftId, draftUpdatedAt: saved.updatedAt },
            };
          }
          case "send":
            return yield* send(target, item, action);
          case "discard": {
            const discarded = isFailed
              ? { status: "discarded" as const }
              : yield* call("discard", ids, decodeDiscard);
            if (discarded.status === "existing") {
              yield* recordDelivery(target, item, discarded.delivery);
              return { outcome: "gone" as const };
            }
            yield* record(target, item.id, { ...withoutSnooze(base), draftStatus: "discarded" });
            yield* tellFailureOnce(item, "The user discarded it.");
            return { outcome: discarded.status };
          }
          case "snooze": {
            const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
            const until =
              action.snoozedUntil && Date.parse(action.snoozedUntil) > nowMs
                ? action.snoozedUntil
                : undefined;
            const awake = withoutSnooze(base);
            yield* record(target, item.id, until ? { ...awake, forkSnoozedUntil: until } : awake);
            return { outcome: "snoozed" as const };
          }
        }
      }),
    );
  });

  const start = () =>
    forkParked(sync(undefined).pipe(Effect.andThen(Effect.sleep("2 minutes")), Effect.forever));

  return CommaDrafts.of({ prepare, register, history, act, sync, start });
});

const sendBody = (item: CommaDraftItem, next: CardFields) => ({
  conversationId: item.conversationId,
  draftId: item.draftId,
  text: next.text,
  ...(next.subject === undefined ? {} : { subject: next.subject }),
  baseUpdatedAt: item.draftUpdatedAt,
  clientKey: commaClientKey(item),
});

/** The card's own fields, without the turn item's bookkeeping. */
function cardOf(item: CommaDraftItem): CardFields {
  return {
    type: item.type,
    ...(item.forkContext ? { forkContext: item.forkContext } : {}),
    ...(item.forkTitle ? { forkTitle: item.forkTitle } : {}),
    conversationId: item.conversationId,
    draftId: item.draftId,
    draftUpdatedAt: item.draftUpdatedAt,
    platform: item.platform,
    recipientName: item.recipientName,
    recipientAddress: item.recipientAddress,
    ...(item.subject === undefined ? {} : { subject: item.subject }),
    text: item.text,
    attachments: item.attachments,
    url: item.url,
    draftStatus: item.draftStatus,
    ...(item.forkSnoozedUntil ? { forkSnoozedUntil: item.forkSnoozedUntil } : {}),
    ...(item.forkThreadId ? { forkThreadId: item.forkThreadId } : {}),
    ...(item.baseline === undefined ? {} : { baseline: item.baseline }),
    ...(item.draftDelivery === undefined ? {} : { draftDelivery: item.draftDelivery }),
    ...(item.moved === undefined ? {} : { moved: item.moved }),
    ...(item.kept === undefined ? {} : { kept: item.kept }),
    ...(item.repliedAt === undefined ? {} : { repliedAt: item.repliedAt }),
    ...(item.failureTold === undefined ? {} : { failureTold: item.failureTold }),
    ...(item.refusedAt === undefined ? {} : { refusedAt: item.refusedAt }),
    ...(item.wakeOnSend === true ? { wakeOnSend: true } : {}),
  };
}

const sameCard = (a: CommaDraftItem, b: CommaDraftItem) => Equal.equals(cardOf(a), cardOf(b));

function withoutSnooze(fields: CardFields): CardFields {
  const { forkSnoozedUntil: _ignored, ...rest } = fields;
  return rest;
}

const OP_ITEM = "op://Sol/Comma T3 Drafts";

/** Reads the Comma credential from 1Password, the way the user's other agent secrets are read. */
export const layer = Layer.effect(
  CommaDrafts,
  Effect.gen(function* () {
    const processes = yield* ProcessRunner.ProcessRunner;
    const read = (field: string) =>
      processes
        .run({ command: "op", args: ["read", `${OP_ITEM}/${field}`], timeout: "20 seconds" })
        .pipe(
          Effect.mapError(notConfigured),
          Effect.flatMap((output) =>
            output.code === 0 && output.stdout.trim() !== ""
              ? Effect.succeed(output.stdout.trim())
              : Effect.fail(notConfigured()),
          ),
        );
    return yield* make(
      Effect.all({ secret: read("credential"), apiOrigin: read("url"), appOrigin: read("app") }),
    );
  }),
).pipe(Layer.provide([ProcessRunner.layer, FetchHttpClient.layer, CommaDraftCards.layer]));
