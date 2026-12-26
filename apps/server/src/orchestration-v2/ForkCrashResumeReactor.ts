import { CommandId, MessageId, RunId, type ThreadId } from "@t3tools/contracts";
import {
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { type HostPressure } from "@t3tools/contracts";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { isRestartContinuationDisabled } from "../forkLiveTurnGuard.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { isNativeMaintenanceCommand } from "./CommandPolicy.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { continuationFailedBeforePrompt } from "./RestartBackgroundNote.ts";
import { forkBotRetrySource, forkBotTakeoverSource } from "./ForkBotLimits.ts";
import { restartContinuationBlockReason, restartStopRequested } from "./RestartContinuation.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/**
 * Failure codes of a provider process that ended by itself. The Claude SDK names the first two;
 * `makeProviderFailure` gives the last to an ACP or Codex process exit that has no code.
 */
const PROVIDER_PROCESS_EXIT_CODES: ReadonlySet<string> = new Set([
  "process_killed_by_signal",
  "process_exited_nonzero",
  "process_exited",
]);

const MAX_RESUMES = 3;
/** Long enough for the run's own cleanup, and for upstream's wake for lost background work. */
const FIRST_RESUME_MS = 5_000;
/** One bad kill can end every agent at once, and starting them together would swamp the machine. */
const BETWEEN_RESUMES_MS = 1_500;

const MESSAGE_PREFIX = "message:fork-crash-resume:";
const RESUME_MESSAGE = /^message:fork-crash-resume:(\d+):(.+)$/;

const resumeMessageId = (originRunId: RunId, attempt: number) =>
  MessageId.make(`${MESSAGE_PREFIX}${attempt}:${originRunId}`);

/** Which run crashed first, and how often its work has been resumed since. */
function crashResumeSource(
  run: Pick<OrchestrationV2Run, "id" | "userMessageId" | "restartContinuationOfRunId">,
  runs: ReadonlyArray<
    Pick<OrchestrationV2Run, "id" | "userMessageId" | "restartContinuationOfRunId">
  > = [],
): {
  readonly originRunId: RunId;
  readonly resumes: number;
} {
  let cursor = run;
  let resumes = 0;
  const visited = new Set<RunId>();
  while (!visited.has(cursor.id)) {
    visited.add(cursor.id);
    const match = RESUME_MESSAGE.exec(cursor.userMessageId);
    if (match !== null) {
      const originRunId = RunId.make(match[2]!);
      const count = Number(match[1]);
      if (runs.length === 0) return { originRunId, resumes: count };
      resumes += count;
      const parent = runs.find((candidate) => candidate.id === originRunId);
      if (parent === undefined) return { originRunId, resumes };
      cursor = parent;
      continue;
    }
    const previousId =
      forkBotTakeoverSource(cursor.userMessageId) ??
      forkBotRetrySource(cursor.userMessageId)?.originRunId ??
      cursor.restartContinuationOfRunId;
    if (previousId === undefined) return { originRunId: cursor.id, resumes };
    const previous = runs.find((candidate) => candidate.id === previousId);
    if (previous === undefined) return { originRunId: cursor.id, resumes };
    cursor = previous;
  }
  return { originRunId: cursor.id, resumes };
}

/**
 * Whether the run failed because its agent's process went away, rather than for something it said.
 * An agent can lose its connection before its exit is seen, which leaves a failure without a code.
 * Codex reports a broken stream the same way, so such a run counts only once its session died too.
 */
function agentCrash(
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  runId: RunId,
): "yes" | "no" | "if-session-died" {
  let latest: Extract<OrchestrationV2TurnItem, { type: "error" }> | undefined;
  for (const item of turnItems) {
    if (item.runId !== runId || item.type !== "error") continue;
    if (latest === undefined || item.ordinal >= latest.ordinal) latest = item;
  }
  if (latest === undefined) return "no";
  const { failure } = latest;
  if (failure.code !== null) return PROVIDER_PROCESS_EXIT_CODES.has(failure.code) ? "yes" : "no";
  return failure.class === "usage_limit" || failure.class === "permission_error"
    ? "no"
    : "if-session-died";
}

/** A request this close to the run's end was closed by the crash, not answered or dismissed. */
const CLOSED_BY_CRASH_MS = 5_000;

/** Whether the run was waiting for an approval or an answer when its agent died. */
function wasWaitingForUser(
  run: OrchestrationV2Run,
  providerTurns: ReadonlyArray<OrchestrationV2ProviderTurn>,
  requests: ReadonlyArray<OrchestrationV2RuntimeRequest>,
) {
  const turnIds = new Set(
    providerTurns
      .filter((turn) => turn.runAttemptId === run.activeAttemptId)
      .map((turn) => turn.id),
  );
  const endedAt = DateTime.toEpochMillis(run.completedAt ?? run.requestedAt);
  return requests.some(
    (request) =>
      request.providerTurnId !== null &&
      turnIds.has(request.providerTurnId) &&
      request.kind !== "dynamic_tool_call" &&
      request.kind !== "auth_refresh" &&
      request.responseCapability.type !== "message" &&
      request.status !== "resolved" &&
      (request.resolvedAt === null ||
        Math.abs(DateTime.toEpochMillis(request.resolvedAt) - endedAt) <= CLOSED_BY_CRASH_MS),
  );
}

const isUnderWay = (run: OrchestrationV2Run) =>
  run.status === "queued" ||
  run.status === "preparing" ||
  run.status === "starting" ||
  run.status === "running" ||
  run.status === "waiting";

const LISTED_ACTIONS = 6;
const ACTION_MAX_CHARS = 300;

const oneLine = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > ACTION_MAX_CHARS ? `${line.slice(0, ACTION_MAX_CHARS)}…` : line;
};

/**
 * Commands and tool calls the crash cut off. Their effect is unknown: a service may have accepted
 * the request and only the reply was lost.
 */
function unfinishedActions(
  run: OrchestrationV2Run,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
): ReadonlyArray<string> {
  const endedAt = DateTime.toEpochMillis(run.completedAt ?? run.requestedAt);
  return turnItems.flatMap((item) => {
    if (item.runId !== run.id || item.status === "completed") return [];
    if (
      item.completedAt !== null &&
      Math.abs(DateTime.toEpochMillis(item.completedAt) - endedAt) > CLOSED_BY_CRASH_MS
    )
      return [];
    if (item.type === "command_execution") return [`command: ${oneLine(item.input)}`];
    if (item.type === "dynamic_tool")
      return [
        `tool: ${oneLine(`${item.toolName ?? "unnamed"} ${JSON.stringify(item.input) ?? ""}`)}`,
      ];
    if (item.type === "file_change") return [`file change: ${oneLine(item.fileName)}`];
    return [];
  });
}

function resumePrompt(attempt: number, actions: ReadonlyArray<string>) {
  const opening = `The agent's process stopped unexpectedly, and T3 Code started it again (${attempt} of ${MAX_RESUMES}). Continue where you left off, but do nothing twice.`;
  const rule =
    "Anything that sends, posts, buys, books, changes or deletes something may already have happened even though you never saw a reply. Before you do such a thing again, find proof that it did not happen, from the place it would have happened. No reply, no local record and an error are not proof. If you cannot find proof, do not repeat it: stop, and tell the user what you cannot tell. Reading is always safe to repeat.";
  if (actions.length === 0) return `${opening}\n\n${rule}`;
  const more = actions.length - LISTED_ACTIONS;
  return [
    opening,
    "",
    "Still under way when an agent stopped, so nobody knows whether they took effect:",
    ...actions.slice(0, LISTED_ACTIONS).map((action) => `- ${action}`),
    ...(more > 0 ? [`- and ${more} more`] : []),
    "",
    rule,
  ].join("\n");
}

const PRESSURE_RETRY = Duration.seconds(30);
/** After this long the user has likely moved on, and a late resume would surprise them. */
const MAX_PRESSURE_WAIT = Duration.hours(2);

export const makeResumeGate = Effect.fn("ForkCrashResumeReactor.makeResumeGate")(function* () {
  const gate = yield* Semaphore.make(1);
  let nextSlotMs = 0;
  return Effect.fn("ForkCrashResumeReactor.wait")(function* (
    readPressure: Effect.Effect<Pick<HostPressure, "memory" | "cpu">>,
  ) {
    yield* Effect.sleep(Duration.millis(FIRST_RESUME_MS));
    const deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(MAX_PRESSURE_WAIT);
    // A pressure retry can coincide with a later crash. Space admissions after the wait.
    return yield* gate.withPermit(
      Effect.gen(function* () {
        const delay = nextSlotMs - (yield* Clock.currentTimeMillis);
        if (delay > 0) yield* Effect.sleep(Duration.millis(delay));
        if (!(yield* hostHasRoom(readPressure, deadline))) return false;
        nextSlotMs = (yield* Clock.currentTimeMillis) + BETWEEN_RESUMES_MS;
        return true;
      }),
    );
  });
});

/** Waits while the machine is out of memory or swamped, which may be what killed the agent. */
export const hostHasRoom = Effect.fn("ForkCrashResumeReactor.hostHasRoom")(function* (
  readPressure: Effect.Effect<Pick<HostPressure, "memory" | "cpu">>,
  deadline?: number,
) {
  const giveUpAt =
    deadline ?? (yield* Clock.currentTimeMillis) + Duration.toMillis(MAX_PRESSURE_WAIT);
  let reported = false;
  while ((yield* Clock.currentTimeMillis) < giveUpAt) {
    const { memory, cpu } = yield* readPressure;
    if (memory !== "severe" && cpu !== "severe") return true;
    if (!reported) yield* Effect.logInfo("crash resume waiting", { reason: "busy", memory, cpu });
    reported = true;
    yield* Effect.sleep(PRESSURE_RETRY);
  }
  return false;
});

/**
 * Fork: a run whose agent process died carries on by itself, up to three times. Stop, Settle,
 * Snooze, Archive and an open question all keep it down, as they do after a server restart.
 */
export class ForkCrashResumeReactor extends Context.Service<
  ForkCrashResumeReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkCrashResumeReactor") {}

export const layer = Layer.effect(
  ForkCrashResumeReactor,
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const host = yield* HostResources.HostResources;
    const serverConfig = Option.getOrUndefined(
      yield* Effect.serviceOption(ServerConfig.ServerConfig),
    );

    /** The crashed run and its next attempt, or why it stays down. */
    const plan = Effect.fn("ForkCrashResumeReactor.plan")(function* (
      threadId: ThreadId,
      runId: RunId,
      when: "at-crash" | "at-resume",
    ) {
      const { thread, runs, providerThreads, providerSessions } =
        yield* projections.getThreadRecords(threadId, [
          "runs",
          "providerThreads",
          "providerSessions",
        ]);
      const run = runs.find((candidate) => candidate.id === runId);
      if (run === undefined || run.status !== "failed") return "not-failed";
      // Whoever delegated the work hears that it failed, and decides.
      if (thread.lineage.relationshipToParent === "subagent") return "delegated";
      if (thread.providerInstanceId !== run.providerInstanceId) return "provider-changed";
      if (runs.some((other) => other.ordinal > run.ordinal || isUnderWay(other)))
        return "newer-run";
      const { originRunId, resumes } = crashResumeSource(run, runs);
      if (resumes >= MAX_RESUMES) return "limit";

      // A resumed run that dies early may never have read what the runs before it left unfinished.
      const chain = runs.filter(
        (candidate) => crashResumeSource(candidate, runs).originRunId === originRunId,
      );
      const origin = chain.find((candidate) => candidate.id === originRunId);
      const { turnItems, runtimeRequests, providerTurns, messages } =
        yield* projections.getThreadRecords(
          threadId,
          ["turnItems", "runtimeRequests", "providerTurns", "messages"],
          {
            turnItemRunIds: chain.map((candidate) => candidate.id),
            turnItemTypes: [
              "error",
              "secret_request",
              "command_execution",
              "dynamic_tool",
              "file_change",
            ],
            messageIds: origin === undefined ? [] : [origin.userMessageId],
          },
        );
      const crash = agentCrash(turnItems, runId);
      if (crash === "no") return "not-a-crash";
      // Let ForkBotRetryReactor own ambiguous code-less bot failures with its backoff schedule.
      if (thread.botId != null && crash === "if-session-died") return "bot-retry";
      // Let upstream's continuation retry preserve restart background-work notes and linkage.
      if (continuationFailedBeforePrompt(run, providerTurns)) return "continuation-retry";
      // The session's end is recorded just after the run's, so it is only asked for at the end.
      if (crash === "if-session-died" && when === "at-resume") {
        const sessionId = providerThreads.find(
          (candidate) => candidate.id === run.providerThreadId,
        )?.providerSessionId;
        if (providerSessions.find((session) => session.id === sessionId)?.status !== "error")
          return "not-a-crash";
      }
      if (messages.some(isNativeMaintenanceCommand)) return "maintenance-command";
      const blocked = restartContinuationBlockReason(
        { thread, runtimeRequests, providerTurns, turnItems },
        run,
        yield* DateTime.now,
        true,
      );
      if (blocked !== undefined) return blocked;
      if (wasWaitingForUser(run, providerTurns, runtimeRequests)) return "runtime-request";
      if (yield* restartStopRequested(projections.getThreadRecords, thread, run))
        return "stop-requested";
      const current = yield* settings.getSettings;
      if (
        !resolveProjectSettings(current, thread.projectId).settings.continueThreadsAfterServerUpdate
      )
        return "disabled";
      return {
        run,
        originRunId,
        attempt: resumes + 1,
        actions: [
          ...new Set(chain.flatMap((candidate) => unfinishedActions(candidate, turnItems))),
        ],
      };
    });

    const logged = (threadId: ThreadId, runId: RunId) =>
      Effect.catchCause((cause: Cause.Cause<unknown>) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logWarning("crash resume failed", {
              threadId,
              runId,
              cause: Cause.pretty(cause),
            }),
      );

    const waitForSlot = yield* makeResumeGate();
    const resume = Effect.fn("ForkCrashResumeReactor.resume")(function* (
      threadId: ThreadId,
      runId: RunId,
    ) {
      if (!(yield* waitForSlot(host.readPressure)))
        return yield* Effect.logWarning("crash resume skipped", {
          threadId,
          runId,
          reason: "busy",
        });
      // The user may have stopped, settled or written to the thread while it waited its turn.
      const next = yield* plan(threadId, runId, "at-resume");
      if (typeof next === "string")
        return yield* Effect.logInfo("crash resume skipped", { threadId, runId, reason: next });
      const { run, originRunId, attempt, actions } = next;
      const messageId = resumeMessageId(originRunId, attempt);
      const text = resumePrompt(attempt, actions);
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`command:${messageId}`),
        threadId,
        messageId,
        text,
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: `The agent stopped unexpectedly, so T3 Code resumed it (${attempt} of ${MAX_RESUMES})`,
          detail: text,
        },
        attachments: [],
        modelSelection: run.modelSelection,
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    });

    let scope: Scope.Scope | undefined;
    /** One failed run is reported more than once, and must take only one place in the queue. */
    const queued = new Set<RunId>();
    const worker = yield* makeDrainableWorker(
      ({ threadId, runId }: { readonly threadId: ThreadId; readonly runId: RunId }) =>
        Effect.gen(function* () {
          if (scope === undefined || isRestartContinuationDisabled(serverConfig)) return;
          if (queued.has(runId)) return;
          if (typeof (yield* plan(threadId, runId, "at-crash")) === "string") return;
          queued.add(runId);
          yield* Effect.forkIn(
            withoutParentSpan(
              resume(threadId, runId).pipe(
                logged(threadId, runId),
                Effect.ensuring(Effect.sync(() => queued.delete(runId))),
              ),
            ),
            scope,
          );
        }).pipe(logged(threadId, runId)),
    );

    return ForkCrashResumeReactor.of({
      drain: worker.drain,
      start: Effect.fn("ForkCrashResumeReactor.start")(function* () {
        scope = yield* Effect.scope;
        yield* forkParked(
          Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
            event.type === "run.updated" && event.payload.status === "failed"
              ? worker.enqueue({ threadId: event.threadId, runId: event.payload.id })
              : Effect.void,
          ).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("crash resume event stream failed", { cause }),
            ),
          ),
        );
      }),
    });
  }),
);
