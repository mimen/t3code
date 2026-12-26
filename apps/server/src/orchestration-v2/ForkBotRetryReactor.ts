import { activeForkBotLimit } from "@t3tools/contracts/forkBots";
import { CommandId, MessageId, RunId, type ThreadId } from "@t3tools/contracts";
import {
  idleCompactionOf,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { isRestartContinuationDisabled } from "../forkLiveTurnGuard.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ForkBotLimits from "./ForkBotLimits.ts";
import { isUserStartedRun } from "./ForkBotReplyReactor.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/** Backoff (ms) for transient retries on bot threads: 30s, 90s, 3m, then 10m, 30m, 1h for an outage. */
const FORK_BOT_TRANSIENT_RETRY_DELAYS_MS = [
  30_000, 90_000, 180_000, 600_000, 1_800_000, 3_600_000,
] as const;

/** Work that could not be handed over is tried again after this. */
const HANDOVER_RETRY_MS = 60_000;

/** A reset further out than this is not worth a short backoff. */
const MAX_TRANSIENT_RESET_WAIT_MS = 5 * 60_000;
const STREAK_WINDOW_MS = 15 * 60_000;
const RESET_BUFFER_MS = 5_000;
const ORIGINAL_TEXT_MAX_CHARS = 12_000;

const BUSY_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting", "queued"]);

const TRANSIENT_ERROR_CODES = new Set([
  "api_error_429",
  "api_error_503",
  "api_error_529",
  "429",
  "503",
  "529",
  "rate_limit",
  "serverOverloaded",
  "overloaded",
  "auth_unavailable",
]);

/** What the local gateway answers while it has no account to serve a model with. */
const NO_ACCOUNT_RE = /\bunknown provider for model\b|^Claude could not authenticate\b/i;

const TRANSIENT_MESSAGE_RE =
  /\b(?:HTTP(?: status)?[: ]*(?:429|503|529)|API Error:\s*(?:429|503|529)|Request rejected \((?:429|503|529)\)|429 Too Many Requests|503\s+auth_unavailable|503 Service Unavailable|auth_unavailable|rate limit(?:ed| exceeded| reached)?)\b/i;

const MID_TURN_WORK_TYPES = new Set([
  "command_execution",
  "file_change",
  "dynamic_tool",
  "subagent",
  "user_input_request",
  "approval_request",
]);

export interface TransientBotFailure {
  readonly code: string;
  readonly label: string;
  readonly resetWaitMs?: number | undefined;
}

export function classifyTransientBotFailure(
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  runId: RunId,
  failedAtMs: number,
): TransientBotFailure | null {
  let latestError: Extract<OrchestrationV2TurnItem, { type: "error" }> | undefined;
  for (const item of turnItems) {
    if (item.runId !== runId || item.type !== "error") continue;
    if (!latestError || item.ordinal >= latestError.ordinal) {
      latestError = item;
    }
  }
  if (!latestError) return null;
  const { failure } = latestError;
  // A limited subscription refuses every retry; that work moves or waits instead.
  if (failure.retryable === false || failure.class === "usage_limit") return null;

  let resetWaitMs: number | undefined;
  if (failure.resetAt != null) {
    const resetMs = Date.parse(failure.resetAt);
    if (Number.isFinite(resetMs)) {
      if (resetMs > failedAtMs + MAX_TRANSIENT_RESET_WAIT_MS) return null;
      if (resetMs > failedAtMs) {
        resetWaitMs = Math.min(MAX_TRANSIENT_RESET_WAIT_MS, resetMs - failedAtMs + RESET_BUFFER_MS);
      }
    }
  }

  const code = failure.code ?? "";
  const matched =
    TRANSIENT_ERROR_CODES.has(code) ||
    (failure.class === "provider_error" &&
      (TRANSIENT_MESSAGE_RE.test(failure.message) || NO_ACCOUNT_RE.test(failure.message)));
  if (!matched) return null;

  const lower = `${code} ${failure.message}`.toLowerCase();
  const label = NO_ACCOUNT_RE.test(failure.message)
    ? "sign-in outage"
    : lower.includes("503") || lower.includes("auth_unavailable")
      ? "503 service unavailable"
      : lower.includes("529") || lower.includes("overloaded")
        ? "529 overloaded"
        : lower.includes("429") || lower.includes("rate limit")
          ? "429 rate limit"
          : code || failure.class;

  return {
    code: code || failure.class,
    label,
    ...(resetWaitMs === undefined ? {} : { resetWaitMs }),
  };
}

function hasMidTurnSideEffects(
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  runId: RunId,
): boolean {
  return turnItems.some((item) => item.runId === runId && MID_TURN_WORK_TYPES.has(item.type));
}

function buildRetryPrompt(input: {
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly label: string;
  readonly midTurn: boolean;
  readonly originalText?: string | undefined;
}): string {
  const header = `[T3 Code: automatic retry ${input.attempt}/${input.maxAttempts} after transient ${input.label} on the previous run.`;
  if (input.midTurn || !input.originalText?.trim()) {
    return `${header} Continue where you left off. Check whether any earlier command or action already took effect before repeating it.]`;
  }
  const text =
    input.originalText.length > ORIGINAL_TEXT_MAX_CHARS
      ? `${input.originalText.slice(0, ORIGINAL_TEXT_MAX_CHARS)}…`
      : input.originalText;
  return `${header} Process the message below if not already handled.]\n\n${text}`;
}

/** Told to the run that takes over work a usage limit cut short, on this or another provider. */
function buildTakeoverPrompt(input: {
  readonly from: string;
  readonly to: string;
  /** False when `from` could not even open. */
  readonly started: boolean;
  readonly original:
    | Pick<
        OrchestrationV2ConversationMessage,
        "text" | "createdBy" | "scheduledTaskId" | "senderThreadId" | "linkedSender"
      >
    | undefined;
}): string {
  const text = input.original?.text.trim() ?? "";
  const cause = !input.started
    ? `${input.from} could not start the previous run. You are ${input.to}, taking on its work in the same thread.`
    : input.from === input.to
      ? `The previous run stopped when ${input.from} reached its usage limit. ${input.to} is available again, and you are continuing that run's work.`
      : `The previous run stopped when ${input.from} reached its usage limit. You are ${input.to}, continuing that run's work in the same thread.`;
  const header = `[T3 Code: ${cause} It may already have done part of it. Before you send, post, buy, change or delete anything, check whether it already took effect. Anything the user approved happens once: if you cannot tell whether it went through, ask instead of repeating it. Handle messages that reached the previous run too. Newer messages follow after this one.]`;
  if (text === "") return header;
  const label =
    input.original !== undefined && isUserStartedRun(input.original)
      ? "The user's message it was working on:"
      : "The message it was working on:";
  return `${header}\n\n${label}\n\n${
    text.length > ORIGINAL_TEXT_MAX_CHARS ? `${text.slice(0, ORIGINAL_TEXT_MAX_CHARS)}…` : text
  }`;
}

/** The run the thread got to last. Messages still queued behind it have not run. */
function latestRunOf(runs: ReadonlyArray<OrchestrationV2Run>): OrchestrationV2Run | undefined {
  let latest: OrchestrationV2Run | undefined;
  for (const run of runs) {
    if (run.status !== "queued" && (!latest || run.ordinal > latest.ordinal)) latest = run;
  }
  return latest;
}

/** A held message waits for the thread to get going again, which is what a retry does. */
const isBusyRun = (run: OrchestrationV2Run) =>
  BUSY_RUN_STATUSES.has(run.status) && !(run.status === "queued" && run.queueHeld === true);

/**
 * Counts prior retry attempts across the contiguous failed-run streak so intervening
 * provider notifications (e.g. background_task wakes) cannot reset the retry counter to 1/N.
 */
function resolveRetryStreak(
  runs: ReadonlyArray<OrchestrationV2Run>,
  failedRun: OrchestrationV2Run,
  delaysMs: ReadonlyArray<number>,
): { readonly originRunId: RunId; readonly nextAttempt: number } | null {
  const maxAttempts = delaysMs.length;
  const windowMs = STREAK_WINDOW_MS + Math.max(0, ...delaysMs);
  const ordered = runs
    .filter((run) => run.ordinal <= failedRun.ordinal && run.status !== "queued")
    .toSorted((left, right) => right.ordinal - left.ordinal);
  const streak: Array<OrchestrationV2Run> = [];
  let prevTimeMs = DateTime.toEpochMillis(failedRun.completedAt ?? failedRun.requestedAt);
  for (const run of ordered) {
    if (run.status !== "failed") break;
    const runTimeMs = DateTime.toEpochMillis(run.completedAt ?? run.requestedAt);
    if (streak.length > 0 && prevTimeMs - runTimeMs > windowMs) break;
    streak.push(run);
    prevTimeMs = runTimeMs;
  }
  if (streak.length === 0 || streak.length >= maxAttempts * 3) return null;
  const chronological = streak.toReversed();
  const priorRetries = chronological.filter(
    (run) => ForkBotLimits.forkBotRetrySource(run.userMessageId) !== null,
  ).length;
  const parsedLatest = ForkBotLimits.forkBotRetrySource(failedRun.userMessageId);
  const attemptsUsed = Math.max(priorRetries, parsedLatest?.attempt ?? 0);
  const nextAttempt = attemptsUsed + 1;
  if (nextAttempt > maxAttempts) return null;
  const originRunId =
    parsedLatest?.originRunId ??
    chronological.find((run) => ForkBotLimits.forkBotRetrySource(run.userMessageId) === null)?.id ??
    failedRun.id;
  return { originRunId, nextAttempt };
}

/**
 * Fork: keeps a bot's work going when its run fails. A transient failure is retried with bounded
 * backoff, cancelled if a newer run starts or the thread is archived or settled first. Startup picks
 * up the retries a restart cut short. A usage limit hands the work to the provider `ForkBotLimits`
 * picks, or holds it until one takes it.
 */
export class ForkBotRetryReactor extends Context.Service<
  ForkBotRetryReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkBotRetryReactor") {}

export const makeLayer = (options?: { readonly delaysMs?: ReadonlyArray<number> }) =>
  Layer.effect(
    ForkBotRetryReactor,
    Effect.gen(function* () {
      const delaysMs = options?.delaysMs ?? FORK_BOT_TRANSIENT_RETRY_DELAYS_MS;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const limits = yield* ForkBotLimits.ForkBotLimits;
      const settings = yield* ServerSettings.ServerSettingsService;
      const registry = Option.getOrUndefined(
        yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry),
      );
      const serverConfig = Option.getOrUndefined(
        yield* Effect.serviceOption(ServerConfig.ServerConfig),
      );

      let reactorScope: Scope.Scope | undefined;
      const pending = new Map<
        ThreadId,
        { readonly runId: RunId; readonly fiber: Fiber.Fiber<void, never> }
      >();
      const scheduledRuns = new Set<string>();

      const firstScheduled = (runId: string) => {
        if (scheduledRuns.has(runId)) return false;
        scheduledRuns.add(runId);
        if (scheduledRuns.size > 1_000) {
          scheduledRuns.delete(scheduledRuns.values().next().value!);
        }
        return true;
      };

      const cancelPending = (threadId: ThreadId) => {
        const entry = pending.get(threadId);
        if (!entry) return Effect.void;
        pending.delete(threadId);
        return Fiber.interrupt(entry.fiber);
      };

      const dispatchRetry = Effect.fn("ForkBotRetryReactor.dispatchRetry")(
        function* (input: {
          readonly threadId: ThreadId;
          readonly failedRunId: RunId;
          readonly originRunId: RunId;
          readonly attempt: number;
          readonly label: string;
        }) {
          const { thread, runs, turnItems, runtimeRequests } = yield* projections.getThreadRecords(
            input.threadId,
            ["runs", "turnItems", "runtimeRequests"],
            { turnItemRunIds: [input.failedRunId] },
          );
          if (
            !thread.botId ||
            thread.archivedAt !== null ||
            thread.settledOverride === "settled" ||
            thread.lineage.relationshipToParent === "subagent"
          ) {
            return;
          }
          if (runs.some(isBusyRun)) return;
          const latest = latestRunOf(runs);
          if (!latest || latest.id !== input.failedRunId || latest.status !== "failed") return;
          if (
            runtimeRequests.some(
              (req) => req.status === "pending" && req.responseCapability.type === "live",
            )
          ) {
            return;
          }

          const midTurn = hasMidTurnSideEffects(turnItems, input.failedRunId);
          let originalText: string | undefined;
          if (!midTurn) {
            const originRun = runs.find((run) => run.id === input.originRunId) ?? latest;
            const { messages } = yield* projections.getThreadRecords(input.threadId, ["messages"], {
              messageIds: [originRun.userMessageId],
            });
            originalText = messages.find((m) => m.id === originRun.userMessageId)?.text;
          }

          yield* threads.sendToThread({
            projectId: thread.projectId,
            commandId: CommandId.make(
              `server:fork-bot-retry:${input.originRunId}:${input.attempt}`,
            ),
            threadId: input.threadId,
            messageId: MessageId.make(`fork-bot-retry:${input.originRunId}:${input.attempt}`),
            text: buildRetryPrompt({
              attempt: input.attempt,
              maxAttempts: delaysMs.length,
              label: input.label,
              midTurn,
              originalText,
            }),
            attachments: [],
            mode: "queue",
            createdBy: "agent",
            creationSource: "server",
          });
        },
        (effect, input) =>
          effect.pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : Effect.logWarning("bots: transient retry dispatch failed", {
                    threadId: input.threadId,
                    failedRunId: input.failedRunId,
                    attempt: input.attempt,
                    cause: Cause.pretty(cause),
                  }),
            ),
          ),
      );

      const evaluate = Effect.fn("ForkBotRetryReactor.evaluate")(
        function* (input: { readonly threadId: ThreadId; readonly runId: RunId }) {
          if (isRestartContinuationDisabled(serverConfig)) return;
          const scope = reactorScope;
          if (!scope) return;

          const { thread, runs, turnItems, runtimeRequests, messages } =
            yield* projections.getThreadRecords(
              input.threadId,
              ["runs", "turnItems", "runtimeRequests", "messages"],
              { turnItemRunIds: [input.runId] },
            );
          if (
            !thread.botId ||
            thread.archivedAt !== null ||
            thread.settledOverride === "settled" ||
            thread.lineage.relationshipToParent === "subagent"
          ) {
            return;
          }
          // Queued messages wait behind limited work, so they must not stop it from moving.
          if (ForkBotLimits.limitedForkBotRun({ thread, runs, turnItems, messages }) !== null) {
            return yield* requestSweep;
          }
          // What is queued behind the failure is about to start or be held; the retry looks again.
          const latest = latestRunOf(runs);
          if (!latest || latest.id !== input.runId || latest.status !== "failed") return;
          const latestMessage = messages.find((message) => message.id === latest.userMessageId);
          if (latestMessage !== undefined && idleCompactionOf(latestMessage) !== undefined) return;
          if (
            runtimeRequests.some(
              (req) => req.status === "pending" && req.responseCapability.type === "live",
            )
          ) {
            return;
          }

          const failedAtMs = DateTime.toEpochMillis(latest.completedAt ?? latest.requestedAt);
          const classified = classifyTransientBotFailure(turnItems, latest.id, failedAtMs);
          if (!classified) return;

          const streak = resolveRetryStreak(runs, latest, delaysMs);
          if (!streak) return;
          const { originRunId, nextAttempt } = streak;

          const baseDelayMs = delaysMs[nextAttempt - 1]!;
          const waitMs = Math.max(baseDelayMs, classified.resetWaitMs ?? 0);
          const waitedMs = DateTime.toEpochMillis(yield* DateTime.now) - failedAtMs;
          const delayMs = waitMs - Math.min(waitMs, Math.max(0, waitedMs));

          yield* cancelPending(input.threadId);
          const fiber = yield* Effect.forkIn(
            withoutParentSpan(
              Effect.sleep(Duration.millis(delayMs)).pipe(
                Effect.andThen(
                  Effect.suspend(() => {
                    if (pending.get(input.threadId)?.runId === latest.id) {
                      pending.delete(input.threadId);
                    }
                    return dispatchRetry({
                      threadId: input.threadId,
                      failedRunId: latest.id,
                      originRunId,
                      attempt: nextAttempt,
                      label: classified.label,
                    });
                  }),
                ),
              ),
            ),
            scope,
          );
          pending.set(input.threadId, { runId: latest.id, fiber });
        },
        (effect, input) =>
          effect.pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                Effect.logWarning("bots: transient retry evaluation failed", {
                  threadId: input.threadId,
                  runId: input.runId,
                  cause: Cause.pretty(cause),
                }),
            ),
          ),
      );

      // One failure explains every later one on that subscription, so work is handed over at once.
      const takeOver = Effect.fn("ForkBotRetryReactor.takeOver")(function* (
        threadId: ThreadId,
        limitedRun: OrchestrationV2Run,
      ) {
        const { thread, runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
        const origin = ForkBotLimits.forkBotOriginRun(limitedRun, runs);
        const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
          messageIds: [origin.userMessageId],
        });
        const original = messages.find((message) => message.id === origin.userMessageId);
        const attempt = runs.filter(
          (run) => ForkBotLimits.forkBotTakeoverSource(run.userMessageId) === limitedRun.id,
        ).length;
        const id = ForkBotLimits.forkBotTakeoverMessageId(limitedRun.id, attempt);
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        const [from, to] = yield* limits.names([
          limitedRun.providerInstanceId,
          thread.providerInstanceId,
        ]);
        yield* threads.sendToThread({
          projectId: thread.projectId,
          // A refused command id stays refused; the thread lock already admits one takeover per run.
          commandId: CommandId.make(`server:${id}:${now}`),
          threadId,
          messageId: MessageId.make(id),
          text: buildTakeoverPrompt({
            from: from!,
            to: to!,
            started: limitedRun.startedAt !== null,
            original,
          }),
          attachments: original?.attachments ?? [],
          mode: "queue",
          createdBy: "agent",
          creationSource: "server",
        });
      });

      let sweepQueued = false;
      let affected = 0;
      let timer: Fiber.Fiber<void, never> | undefined;

      /** Looks at every affected bot again, longest waiting first, then sleeps until it matters. */
      const sweep = Effect.fn("ForkBotRetryReactor.sweep")(function* () {
        sweepQueued = false;
        const scope = reactorScope;
        if (!scope || isRestartContinuationDisabled(serverConfig)) return;
        const threadIds = yield* limits.affectedThreads;
        let wakeAt: number | null = null;
        const wakeBy = (at: number) => {
          wakeAt = wakeAt === null ? at : Math.min(wakeAt, at);
        };
        affected = 0;
        for (const threadId of threadIds) {
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          yield* Effect.gen(function* () {
            const state = yield* orchestrator.resumeForkBot(threadId);
            if (state === null) {
              // A busy bot is looked at again when its run ends.
              affected += 1;
              return;
            }
            if (state.limited) affected += 1;
            if (state.retryAt !== null) wakeBy(state.retryAt);
            if (state.owedRun !== null && !state.waiting) yield* takeOver(threadId, state.owedRun);
          }).pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) => {
                affected += 1;
                wakeBy(now + HANDOVER_RETRY_MS);
                return Effect.logWarning("bots: limited work could not move yet", {
                  threadId,
                  cause: Cause.pretty(cause),
                });
              },
            ),
          );
        }
        if (timer !== undefined) yield* Fiber.interrupt(timer);
        timer = undefined;
        if (wakeAt === null) return;
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        timer = yield* Effect.forkIn(
          withoutParentSpan(
            Effect.sleep(Duration.millis(Math.max(1_000, wakeAt - now))).pipe(
              Effect.andThen(
                Effect.suspend(() => {
                  timer = undefined;
                  return requestSweep;
                }),
              ),
            ),
          ),
          scope,
        );
      });

      const worker = yield* makeDrainableWorker(
        (
          task:
            | { readonly type: "sweep" }
            | {
                readonly type: "failed";
                readonly threadId: ThreadId;
                readonly runId: RunId;
              },
        ) =>
          task.type === "failed"
            ? evaluate(task).pipe(Effect.andThen(sweepIfAffected))
            : sweep().pipe(
                Effect.catchCauseIf(
                  (cause) => !Cause.hasInterruptsOnly(cause),
                  (cause) =>
                    Effect.logWarning("bots: limit sweep failed", { cause: Cause.pretty(cause) }),
                ),
              ),
      );
      const requestSweep: Effect.Effect<void> = Effect.suspend(() => {
        if (sweepQueued) return Effect.void;
        sweepQueued = true;
        return worker.enqueue({ type: "sweep" });
      });
      const sweepIfAffected = Effect.suspend(() => (affected > 0 ? requestSweep : Effect.void));

      /** A bot was sent off its model, made to wait, or given another model by the user meanwhile. */
      const limitMarkerMoved = (event: OrchestrationV2DomainEvent) =>
        (event.type === "thread.bot-set" ||
          event.type === "thread.provider-switched" ||
          event.type === "thread.model-selection-updated") &&
        event.payload.botLimit != null &&
        activeForkBotLimit(event.payload)?.on == null;

      const start: ForkBotRetryReactor["Service"]["start"] = Effect.fn("ForkBotRetryReactor.start")(
        function* () {
          reactorScope = yield* Effect.scope;
          yield* forkParked(requestSweep);
          yield* forkParked(
            limits.recentFailures.pipe(
              Effect.flatMap(
                Effect.forEach(
                  (failed) =>
                    firstScheduled(failed.runId)
                      ? worker.enqueue({ type: "failed", ...failed })
                      : Effect.void,
                  { discard: true },
                ),
              ),
              Effect.catchCause((cause) =>
                Effect.logWarning("bots: could not read the retries a restart cut short", {
                  cause: Cause.pretty(cause),
                }),
              ),
            ),
          );
          yield* forkParked(Stream.runForEach(settings.streamChanges, () => sweepIfAffected));
          if (registry !== undefined) {
            yield* forkParked(Stream.runForEach(registry.streamChanges, () => sweepIfAffected));
          }
          yield* forkParked(
            Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
              if (event.type === "run.created") {
                // A failure requeues what its run never read, which starts nothing.
                return event.payload.status === "queued"
                  ? Effect.void
                  : cancelPending(event.threadId);
              }
              if (limitMarkerMoved(event)) return requestSweep;
              if (event.type !== "run.updated" || BUSY_RUN_STATUSES.has(event.payload.status)) {
                return Effect.void;
              }
              if (event.payload.status === "failed" && firstScheduled(event.payload.id)) {
                return worker.enqueue({
                  type: "failed",
                  threadId: event.threadId,
                  runId: event.payload.id,
                });
              }
              return sweepIfAffected;
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("bots: retry event stream failed", { cause }),
              ),
            ),
          );
        },
      );

      return ForkBotRetryReactor.of({ start, drain: worker.drain });
    }),
  );

export const layer = makeLayer();
