// fork: comma-drafts. Places agent drafts in Comma (the user's messaging app) and runs the inline
// card's edits, sends, and discards against Comma's draft API. Only the user's card sends.
import {
  CommandId,
  type ForkCommaDraftActInput,
  type ForkCommaDraftActResult,
  ForkCommaDraftError,
  ForkCommaDraftPlatform,
  type ForkCommaDraftStatus,
  MessageId,
  type NodeId,
  type OrchestrationV2TurnItem,
  type RunId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";

type CommaDraftItem = Extract<OrchestrationV2TurnItem, { readonly type: "comma_draft" }>;
type CardFields = Pick<
  CommaDraftItem,
  | "type"
  | "conversationId"
  | "draftId"
  | "draftUpdatedAt"
  | "platform"
  | "recipientName"
  | "recipientAddress"
  | "subject"
  | "text"
  | "attachments"
  | "url"
  | "draftStatus"
>;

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
  readonly note?: string | undefined;
  readonly attachments?: ReadonlyArray<string> | undefined;
  readonly force?: boolean | undefined;
}

export interface PrepareDraftResult {
  readonly conversationId: string;
  readonly recipient: string;
  readonly platform: ForkCommaDraftPlatform;
  /** Whether the user sees a card for it in their thread; otherwise it waits in Comma Drafts. */
  readonly card: boolean;
}

export class CommaDrafts extends Context.Service<
  CommaDrafts,
  {
    readonly prepare: (
      input: PrepareDraftInput,
      caller: { readonly threadId?: ThreadId | undefined },
    ) => Effect.Effect<PrepareDraftResult, ForkCommaDraftError>;
    readonly act: (
      input: ForkCommaDraftActInput,
    ) => Effect.Effect<ForkCommaDraftActResult, ForkCommaDraftError>;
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
});
const decodePrepare = Schema.decodeUnknownEffect(PrepareResponse);
const decodeUpdate = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Struct({ status: Schema.Literal("saved"), updatedAt: Schema.Number }),
    Schema.Struct({ status: Schema.Literal("gone") }),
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
  ]),
);
const decodeDiscard = Schema.decodeUnknownEffect(
  Schema.Struct({ status: Schema.Literals(["discarded", "gone"]) }),
);
const decodeError = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.String }));
const decodeUploadUrl = Schema.decodeUnknownEffect(Schema.Struct({ uploadUrl: Schema.String }));
const decodeUpload = Schema.decodeUnknownEffect(Schema.Struct({ storageId: Schema.String }));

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
  // One action at a time, so two devices answering one card cannot interleave their writes.
  const acting = yield* Semaphore.make(1);
  let config: CommaConfig | undefined;
  const getConfig = Effect.suspend(() =>
    config === undefined
      ? loadConfig.pipe(Effect.tap((loaded) => Effect.sync(() => (config = loaded))))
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

  const call = Effect.fn("CommaDrafts.call")(function* <A, E>(
    route: string,
    body: unknown,
    decode: (input: unknown) => Effect.Effect<A, E>,
  ) {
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
    if (response.status === 409) return yield* new ForkCommaDraftError({ reason: "user_draft" });
    if (response.status !== 200) {
      const error = decodeError(response.body);
      return yield* failed(error._tag === "Some" ? error.value.error : `HTTP ${response.status}`);
    }
    return yield* decode(response.body).pipe(
      Effect.mapError(() => failed(`Unexpected answer from ${route}.`)),
    );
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
    target: { readonly threadId: ThreadId; readonly runId: RunId; readonly nodeId: NodeId },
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

  const targetOf = (item: CommaDraftItem) =>
    item.runId === null || item.nodeId === null
      ? undefined
      : { threadId: item.threadId, runId: item.runId, nodeId: item.nodeId };

  const prepare = Effect.fn("CommaDrafts.prepare")(function* (
    input: PrepareDraftInput,
    caller: { readonly threadId?: ThreadId | undefined },
  ) {
    const { appOrigin } = yield* getConfig;
    const attachments = [];
    for (const path of input.attachments ?? []) attachments.push(yield* upload(path));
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
    const target = caller.threadId === undefined ? undefined : yield* cardRun(caller.threadId);
    if (target !== undefined) {
      // Comma keeps one agent draft per conversation, so this one replaced any earlier card's.
      for (const earlier of yield* loadCards(target.threadId)) {
        const earlierTarget = targetOf(earlier);
        if (
          earlier.conversationId === prepared.conversationId &&
          earlier.draftStatus === "open" &&
          earlierTarget !== undefined
        ) {
          yield* record(earlierTarget, earlier.id, {
            ...cardOf(earlier),
            draftStatus: "superseded",
          });
        }
      }
      yield* record(
        target,
        TurnItemId.make(`comma-draft:${yield* random.uuidV7()}`),
        cardFields(prepared, input.text, appOrigin, "open"),
      );
    }
    return {
      conversationId: prepared.conversationId,
      recipient: prepared.recipient.name,
      platform: prepared.platform,
      card: target !== undefined,
    };
  });

  /** Tells the thread's agent what went out: now if it is working, else with its next run. */
  const tellAgent = Effect.fn("CommaDrafts.tellAgent")(function* (
    item: CommaDraftItem,
    text: string,
  ) {
    const note = `[T3 Code: the user sent your Comma draft to ${item.recipientName} (${PLATFORM_LABEL[item.platform]}) from its card${text === item.text ? "" : ", after editing it"}. Sent text follows.]\n\n${text}`;
    const messageId = `comma-draft-sent:${item.id}:${item.draftId}`;
    const shell = yield* threads
      .getThreadShell(item.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (shell === null) return;
    if (shell.activeRunId !== null) {
      const steered = yield* threads
        .sendToThread({
          projectId: shell.projectId,
          commandId: CommandId.make(`server:${messageId}`),
          threadId: item.threadId,
          messageId: MessageId.make(messageId),
          text: note,
          attachments: [],
          mode: "steer",
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.option);
      if (steered._tag === "Some") return;
    }
    // The inbox reactor delivers it when the thread's next turn starts, without starting one.
    yield* threads
      .dispatch({
        type: "thread.bot.inbox",
        commandId: CommandId.make(`server:${messageId}:inbox`),
        threadId: item.threadId,
        add: { messageId, text: note },
      })
      .pipe(Effect.ignore);
  });

  const act = Effect.fn("CommaDrafts.act")(function* (input: ForkCommaDraftActInput) {
    return yield* acting.withPermit(
      Effect.gen(function* () {
        const item = (yield* loadCards(input.threadId)).find(
          (candidate) => candidate.id === input.turnItemId,
        );
        const target = item === undefined ? undefined : targetOf(item);
        if (item === undefined || target === undefined) {
          return yield* new ForkCommaDraftError({ reason: "not_found" });
        }
        const base = cardOf(item);
        const { action } = input;
        if (action.type === "restore") {
          if (item.draftStatus === "open" || item.draftStatus === "sent") {
            return yield* new ForkCommaDraftError({ reason: "not_open" });
          }
          const { appOrigin } = yield* getConfig;
          const prepared = yield* call(
            "prepare",
            { to: item.conversationId, text: item.text },
            decodePrepare,
          );
          yield* record(target, item.id, {
            ...cardFields(prepared, item.text, appOrigin, "open"),
            ...(item.subject === undefined ? {} : { subject: item.subject }),
          });
          return { outcome: "restored" as const };
        }
        if (item.draftStatus !== "open") {
          return yield* new ForkCommaDraftError({ reason: "not_open" });
        }
        const ids = { conversationId: item.conversationId, draftId: item.draftId };
        switch (action.type) {
          case "save": {
            const saved = yield* call("update", { ...ids, text: action.text }, decodeUpdate);
            if (saved.status === "gone") {
              yield* record(target, item.id, { ...base, draftStatus: "discarded" });
              return { outcome: "gone" as const };
            }
            yield* record(target, item.id, {
              ...base,
              text: action.text,
              draftUpdatedAt: saved.updatedAt,
            });
            return { outcome: "saved" as const };
          }
          case "send": {
            const sent = yield* call(
              "send",
              {
                ...ids,
                text: action.text,
                ...(action.subject === undefined ? {} : { subject: action.subject }),
                baseUpdatedAt: item.draftUpdatedAt,
                clientKey: `t3:${item.id}:${item.draftId}`,
              },
              decodeSend,
            );
            if (sent.status === "changed") {
              yield* record(target, item.id, {
                ...base,
                text: sent.text,
                draftUpdatedAt: sent.updatedAt,
              });
              return { outcome: "changed" as const };
            }
            if (sent.status === "gone") {
              yield* record(target, item.id, { ...base, draftStatus: "discarded" });
              return { outcome: "gone" as const };
            }
            yield* record(target, item.id, {
              ...base,
              text: action.text,
              ...(action.subject === undefined ? {} : { subject: action.subject }),
              draftStatus: "sent",
            });
            yield* tellAgent(item, action.text);
            return { outcome: "sent" as const };
          }
          case "discard": {
            yield* call("discard", ids, decodeDiscard);
            yield* record(target, item.id, { ...base, draftStatus: "discarded" });
            return { outcome: "discarded" as const };
          }
        }
      }),
    );
  });

  return CommaDrafts.of({ prepare, act });
});

/** The card's own fields, without the turn item's bookkeeping. */
function cardOf(item: CommaDraftItem): CardFields {
  return {
    type: item.type,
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
  };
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
).pipe(Layer.provide([ProcessRunner.layer, FetchHttpClient.layer]));
