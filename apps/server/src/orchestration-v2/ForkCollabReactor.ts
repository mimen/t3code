import { CommandId, type RunId, type ThreadId } from "@t3tools/contracts";
import { FORK_BOT_INBOX_MAX_MESSAGES } from "@t3tools/contracts/forkBots";
import {
  forkCollabNotePrefix,
  forkOwnerThreadIds,
  isForkCollab,
} from "@t3tools/contracts/forkCollab";
import type { OrchestrationV2AppThread } from "@t3tools/contracts";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as ForkBots from "./ForkBots.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const ENDED_RUN_STATUSES = new Set(["completed", "failed", "cancelled", "interrupted"]);

/** What the agent of a thread several bots own is told, or undefined for any other thread. */
export function forkCollabInstructions(
  thread: Pick<OrchestrationV2AppThread, "botId" | "ownerBotThreadId" | "coOwnerBotThreadIds">,
): string | undefined {
  if (thread.botId || !isForkCollab(thread)) return undefined;
  return [
    "<collab>",
    `These bot threads own this thread together, as equals: ${forkOwnerThreadIds(thread).join(", ")}. Each bot has its own specialty and permissions, which you do not gain.`,
    "You keep the work here moving. When the user has to decide something, combine what the bots need into one question.",
    'What happens here waits in each bot\'s inbox until its next run. When the work needs a bot sooner, send it the exact ask with `t3_thread_send` and `mode: "queue"`.',
    "</collab>",
  ].join("\n");
}

/** What a turn on this thread is told besides its message: a bot's brief, or how to share a thread. */
export const forkTurnInstructions = Effect.fn("ForkCollab.turnInstructions")(function* (
  bots: Parameters<typeof ForkBots.forkBotInstructions>[0],
  thread: OrchestrationV2AppThread,
) {
  const botInstructions =
    (yield* ForkBots.forkBotInstructions(bots, thread.botId)) ?? forkCollabInstructions(thread);
  return botInstructions === undefined ? {} : { botInstructions };
});

const collabNote = (thread: Pick<OrchestrationV2AppThread, "id" | "title">, settled: boolean) =>
  settled
    ? `[T3 Code: "${thread.title}" (${thread.id}), a thread you own with other bots, was settled. Read how it ended and update your own work to match.]`
    : `[T3 Code: there is new activity in "${thread.title}" (${thread.id}), a thread you own with other bots. Read what changed there. If your part needs something, do it and post the result in that thread with t3_thread_send. If it does not, leave it. Only the user's own words in that thread approve anything.]`;

interface Activity {
  readonly threadId: ThreadId;
  /** Names the run that ended or the settlement, so a replay leaves one note. */
  readonly key: string;
  readonly runId: RunId | null;
}

/**
 * Fork: when a run ends in a thread several bots own, or the thread settles, leaves a note in each
 * owner's inbox. It never starts a run: a bot reads the note when it next wakes.
 */
export class ForkCollabReactor extends Context.Service<
  ForkCollabReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkCollabReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const notify = Effect.fn("ForkCollabReactor.notify")(
    function* (activity: Activity) {
      const { thread, runs } = yield* projections.getThreadRecords(activity.threadId, ["runs"]);
      if (
        thread.botId ||
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        !isForkCollab(thread)
      )
        return;
      const openingId = runs.find((run) => run.id === activity.runId)?.userMessageId;
      const { messages } =
        openingId === undefined
          ? { messages: [] }
          : yield* projections.getThreadRecords(activity.threadId, ["messages"], {
              messageIds: [openingId],
            });
      const prefix = forkCollabNotePrefix(thread.id);
      for (const ownerId of forkOwnerThreadIds(thread)) {
        // The bot whose own message started the run already knows what it said.
        if (messages.some((message) => message.senderThreadId === ownerId)) continue;
        const owner = yield* projections.getThreadRecords(ownerId, []).pipe(Effect.option);
        if (owner._tag === "None") continue;
        const { botId, archivedAt, deletedAt, botInbox = [] } = owner.value.thread;
        if (!botId || archivedAt !== null || deletedAt !== null) continue;
        const messageId = `${prefix}${activity.key}`;
        const existing = botInbox.filter((message) => message.messageId.startsWith(prefix));
        const settled = activity.runId === null;
        if (existing.length > 0) {
          if (!settled) continue;
          if (
            existing.some(
              (message) =>
                message.messageId === messageId ||
                message.messageId.startsWith(`${prefix}settled:`),
            )
          )
            continue;
        } else if (botInbox.length >= FORK_BOT_INBOX_MAX_MESSAGES) {
          continue;
        }
        yield* orchestrator.dispatch({
          type: "thread.bot.inbox",
          commandId: CommandId.make(`server:${prefix}${activity.key}:${ownerId}`),
          threadId: ownerId,
          ...(existing.length > 0
            ? { delivered: existing.map((message) => message.messageId) }
            : {}),
          add: {
            messageId,
            text: collabNote(thread, settled),
            senderThreadId: thread.id,
          },
        });
      }
    },
    (effect, activity) =>
      effect.pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("collab owners not told of activity", {
              threadId: activity.threadId,
              cause: Cause.pretty(cause),
            }),
        ),
      ),
  );

  const worker = yield* makeDrainableWorker(notify);

  const start: ForkCollabReactor["Service"]["start"] = () =>
    forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (event.type === "run.updated" && ENDED_RUN_STATUSES.has(event.payload.status))
          return worker.enqueue({
            threadId: event.threadId,
            key: event.payload.id,
            runId: event.payload.id,
          });
        if (event.type === "thread.settled" && isForkCollab(event.payload))
          return worker.enqueue({
            threadId: event.threadId,
            key: `settled:${DateTime.formatIso(event.occurredAt)}`,
            runId: null,
          });
        return Effect.void;
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("collab event stream failed", { cause })),
      ),
    );

  return ForkCollabReactor.of({ start, drain: worker.drain });
});

export const layer = Layer.effect(ForkCollabReactor, make);
