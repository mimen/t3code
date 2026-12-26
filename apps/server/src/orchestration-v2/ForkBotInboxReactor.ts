import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD } from "@t3tools/contracts/forkBots";
import { isForkCollabNote } from "@t3tools/contracts/forkCollab";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

type InboxTask =
  | {
      readonly kind: "deliver" | "auto-wake";
      readonly threadId: ThreadId;
    }
  | {
      readonly kind: "requeue";
      readonly threadId: ThreadId;
      readonly run: OrchestrationV2Run;
    };

const BUSY_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting", "queued"]);
const ENDED_UNREAD_RUN_STATUSES = new Set(["failed", "cancelled", "interrupted"]);
const AUTO_WAKE_FAILURE_COOLDOWN_MS = 5 * 60_000;

const countedInbox = (inbox: OrchestrationV2AppThread["botInbox"]) =>
  (inbox ?? []).filter((message) => !isForkCollabNote(message.messageId));
const isDepartingOrDeparted = (thread: Pick<OrchestrationV2AppThread, "handoff">) =>
  thread.handoff?.state === "departing" || thread.handoff?.state === "departed";

/**
 * Fork: steers waiting inbox messages into each newly running non-retry turn, re-queues any
 * cancelled inbox steers when a run fails or stops unread, and queues one wake turn per waiting
 * batch when an idle bot's inbox reaches `FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD`.
 */
export class ForkBotInboxReactor extends Context.Service<
  ForkBotInboxReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkBotInboxReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;

  const wokenAnchors = new Set<string>();
  const deferredAutoWake = new Set<ThreadId>();
  const RETRY_PREFIX =
    "[T3 Code: this inbox message was queued when the previous run ended. Handle it only if not already processed.]\n\n";
  const firstWake = (key: string) => {
    if (wokenAnchors.has(key)) return false;
    wokenAnchors.add(key);
    if (wokenAnchors.size > 1_000) wokenAnchors.delete(wokenAnchors.values().next().value!);
    return true;
  };

  const deliver = Effect.fn("ForkBotInboxReactor.deliver")(
    function* (threadId: ThreadId) {
      const { thread, runs, messages } = yield* projections.getThreadRecords(threadId, [
        "runs",
        "messages",
      ]);
      // Any thread's inbox: bots get messages here, and sent Comma drafts leave a note (fork: comma-drafts).
      if (
        thread.archivedAt !== null ||
        thread.lineage.relationshipToParent === "subagent" ||
        isDepartingOrDeparted(thread)
      ) {
        return;
      }
      const activeRun =
        runs.find((run) => run.status === "running" || run.status === "starting") ??
        runs.reduce<OrchestrationV2Run | undefined>(
          (latest, run) => (!latest || (run.ordinal ?? 0) > (latest.ordinal ?? 0) ? run : latest),
          undefined,
        );
      // Defer inbox flush during transient retry probes so a failing retry cannot churn inbox items.
      if (activeRun?.userMessageId?.startsWith("fork-bot-retry:")) return;
      // Claude keeps running an unread steer after a failed turn as a follow-up provider wake; skip
      // flushing its :retry:<failedOrdinal> copy back into that very wake run.
      const activeMessage =
        activeRun === undefined
          ? undefined
          : messages?.find((message) => message.id === activeRun.userMessageId);
      const isProviderWake =
        activeRun !== undefined &&
        (activeMessage?.creationSource === "provider" ||
          activeRun.userMessageId?.startsWith("provider-continuation:"));
      const prevFailedOrdinal =
        isProviderWake && activeRun.ordinal !== undefined
          ? runs
              .filter(
                (run) =>
                  run.status === "failed" &&
                  run.ordinal !== undefined &&
                  run.ordinal < activeRun.ordinal!,
              )
              .reduce<number | undefined>(
                (max, run) => (max === undefined || run.ordinal! > max ? run.ordinal : max),
                undefined,
              )
          : undefined;
      const skipRetrySuffix =
        prevFailedOrdinal === undefined ? undefined : `:retry:${prevFailedOrdinal}`;
      for (const message of thread.botInbox ?? []) {
        if (skipRetrySuffix !== undefined && message.messageId.endsWith(skipRetrySuffix)) continue;
        // Scope deterministic ids by threadId so a child thread can never collide with its parent.
        const steered = yield* threads
          .sendToThread({
            projectId: thread.projectId,
            commandId: CommandId.make(`server:fork-bot-inbox:${threadId}:${message.messageId}`),
            threadId,
            messageId: MessageId.make(`fork-bot-inbox:${threadId}:${message.messageId}`),
            ...(message.senderThreadId === undefined
              ? {}
              : { senderThreadId: ThreadId.make(message.senderThreadId) }),
            text: message.text,
            attachments: [],
            mode: "steer",
            forkOnlyRunning: true,
            createdBy: "agent",
            creationSource: "mcp",
          })
          .pipe(Effect.option);
        if (steered._tag === "None") continue;
        yield* orchestrator.dispatch({
          type: "thread.bot.inbox",
          commandId: CommandId.make(
            `server:fork-bot-inbox-delivered:${threadId}:${message.messageId}`,
          ),
          threadId,
          delivered: [message.messageId],
        });
      }
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("bot inbox delivery failed", {
              threadId,
              cause: Cause.pretty(cause),
            }),
        ),
      ),
  );

  const requeueCancelled = Effect.fn("ForkBotInboxReactor.requeueCancelled")(
    function* (threadId: ThreadId, run: OrchestrationV2Run) {
      const { thread, turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
        turnItemRunIds: [run.id],
        turnItemTypes: ["user_message"],
        turnItemStatuses: ["cancelled"],
      });
      if (
        thread.archivedAt !== null ||
        thread.lineage.relationshipToParent === "subagent" ||
        isDepartingOrDeparted(thread)
      ) {
        return;
      }
      const prefix = `fork-bot-inbox:${threadId}:`;
      const cancelled = turnItems
        .filter(
          (item): item is Extract<typeof item, { type: "user_message" }> =>
            item.type === "user_message" &&
            item.status === "cancelled" &&
            item.messageId.startsWith(prefix),
        )
        .toSorted((left, right) => left.ordinal - right.ordinal);
      for (const item of cancelled) {
        const origId = item.messageId.slice(prefix.length);
        const baseId = origId.replace(/:retry:\d+$/, "");
        const requeuedId = `${baseId}:retry:${run.ordinal}`;
        yield* orchestrator.dispatch({
          type: "thread.bot.inbox",
          commandId: CommandId.make(`server:fork-bot-inbox-requeue:${run.id}:${baseId}`),
          threadId,
          add: {
            messageId: requeuedId,
            text: item.text.startsWith(RETRY_PREFIX) ? item.text : `${RETRY_PREFIX}${item.text}`,
            ...(item.senderThreadId === undefined ? {} : { senderThreadId: item.senderThreadId }),
          },
        });
      }
    },
    (effect, threadId, run) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("bot inbox requeue failed", {
              threadId,
              runId: run.id,
              cause: Cause.pretty(cause),
            }),
        ),
      ),
  );

  const autoWake = Effect.fn("ForkBotInboxReactor.autoWake")(
    function* (threadId: ThreadId) {
      const { thread, runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
      if (
        !thread.botId ||
        thread.archivedAt !== null ||
        thread.lineage.relationshipToParent === "subagent" ||
        isDepartingOrDeparted(thread)
      ) {
        deferredAutoWake.delete(threadId);
        return;
      }
      // fork: collab. Notes about shared threads wait for the bot's own next run.
      const waiting = countedInbox(thread.botInbox);
      if (waiting.length < FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD) {
        deferredAutoWake.delete(threadId);
        return;
      }
      if (runs.some((run) => BUSY_RUN_STATUSES.has(run.status))) {
        deferredAutoWake.add(threadId);
        return;
      }
      deferredAutoWake.delete(threadId);
      const latestRun = runs.reduce<OrchestrationV2Run | undefined>(
        (latest, run) => (!latest || (run.ordinal ?? 0) > (latest.ordinal ?? 0) ? run : latest),
        undefined,
      );
      if (latestRun?.status === "failed") {
        const failedAt = latestRun.completedAt ?? latestRun.requestedAt;
        if (failedAt) {
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
          if (nowMs - DateTime.toEpochMillis(failedAt) < AUTO_WAKE_FAILURE_COOLDOWN_MS) return;
        }
      }
      const anchor = waiting[0]!.messageId;
      const wakeKey = `${threadId}:${anchor}`;
      if (!firstWake(wakeKey)) return;
      const sent = yield* threads
        .sendToThread({
          projectId: thread.projectId,
          commandId: CommandId.make(`server:fork-bot-inbox-wake:${wakeKey}`),
          threadId,
          messageId: MessageId.make(`fork-bot-inbox-wake:${wakeKey}`),
          text: `[T3 Code: your bot inbox reached ${waiting.length} waiting messages. Process the queued inbox messages that arrive in this run.]`,
          attachments: [],
          mode: "queue",
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.option);
      if (sent._tag === "None") wokenAnchors.delete(wakeKey);
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("bot inbox auto-wake failed", {
              threadId,
              cause: Cause.pretty(cause),
            }),
        ),
      ),
  );

  const worker = yield* makeDrainableWorker((task: InboxTask) =>
    task.kind === "deliver"
      ? deliver(task.threadId)
      : task.kind === "requeue"
        ? requeueCancelled(task.threadId, task.run)
        : autoWake(task.threadId),
  );
  // A running turn updates often (token usage); look at its thread once.
  // ponytail: forgets the oldest turns past the cap, so a long-lived turn could look twice.
  const seenTurns = new Set<string>();
  const firstSeen = (turnId: string) => {
    if (seenTurns.has(turnId)) return false;
    seenTurns.add(turnId);
    if (seenTurns.size > 1_000) seenTurns.delete(seenTurns.values().next().value!);
    return true;
  };
  const seenEndedRuns = new Set<string>();
  const firstEndedRun = (runId: string) => {
    if (seenEndedRuns.has(runId)) return false;
    seenEndedRuns.add(runId);
    if (seenEndedRuns.size > 1_000) seenEndedRuns.delete(seenEndedRuns.values().next().value!);
    return true;
  };

  const start: ForkBotInboxReactor["Service"]["start"] = () =>
    forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (
          event.type === "provider-turn.updated" &&
          event.payload.status === "running" &&
          event.payload.runAttemptId !== null &&
          firstSeen(event.payload.id)
        ) {
          return worker.enqueue({ kind: "deliver", threadId: event.threadId });
        }
        if (
          event.type === "run.updated" &&
          event.payload.status === "completed" &&
          deferredAutoWake.delete(event.threadId)
        ) {
          return worker.enqueue({ kind: "auto-wake", threadId: event.threadId });
        }
        if (
          event.type === "run.updated" &&
          ENDED_UNREAD_RUN_STATUSES.has(event.payload.status) &&
          firstEndedRun(event.payload.id)
        ) {
          return worker.enqueue({
            kind: "requeue",
            threadId: event.threadId,
            run: event.payload,
          });
        }
        if (
          event.type === "thread.bot-set" &&
          event.payload.botId != null &&
          event.payload.archivedAt === null &&
          event.payload.lineage.relationshipToParent !== "subagent" &&
          !isDepartingOrDeparted(event.payload)
        ) {
          if (countedInbox(event.payload.botInbox).length >= FORK_BOT_INBOX_AUTO_WAKE_THRESHOLD) {
            deferredAutoWake.add(event.threadId);
            return worker.enqueue({ kind: "auto-wake", threadId: event.threadId });
          }
          deferredAutoWake.delete(event.threadId);
        }
        return Effect.void;
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("bot inbox event stream failed", { cause })),
      ),
    );

  return ForkBotInboxReactor.of({ start, drain: worker.drain });
});

export const layer = Layer.effect(ForkBotInboxReactor, make);
