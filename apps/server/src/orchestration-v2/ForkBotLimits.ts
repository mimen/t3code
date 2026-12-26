import { activeForkBotLimit, type ForkBotLimit } from "@t3tools/contracts/forkBots";
import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts/settings";
import { RunId, ThreadId } from "@t3tools/contracts";
import type { ModelSelection } from "@t3tools/contracts";
import {
  idleCompactionOf,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import type { ProviderInstanceId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  latestExecutedRun,
  latestRootProviderFailure,
} from "@t3tools/shared/orchestrationV2ThreadError";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as ServerConfig from "../config.ts";
import { isRestartContinuationDisabled } from "../forkLiveTurnGuard.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { isActiveRun } from "./CommandPolicy.ts";
import { applyToProjection, type ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import type { ThreadCommandExecutor } from "./ThreadCommandExecutor.ts";
import { windowLimitsModel } from "../provider/claudeUsageLimits.ts";
import { forkPlanUsageWindows } from "../usage/forkUsageLimitSources.ts";

const MINUTE_MS = 60_000;
/** A limit reported without a reset is tried again after as long as it has lasted, within these. */
const MIN_COOLDOWN_MS = 3 * MINUTE_MS;
const MAX_COOLDOWN_MS = 20 * MINUTE_MS;
/** Failures further apart than this are separate limits. */
const SAME_LIMIT_GAP_MS = 30 * MINUTE_MS;
/** An undated limit nobody has run into for this long no longer counts. */
const FORGET_UNDATED_MS = 60 * MINUTE_MS;
/** A limit is refused within seconds, so a run that lasts this long was accepted. */
const ACCEPTED_AFTER_MS = MINUTE_MS;
/** After a limit clears, bots return this many a minute for this long. */
const RETURNING_BOTS = 3;
const RETURNING_FOR_MS = 10 * MINUTE_MS;
/** Weekly limits are the longest a provider reports. */
const LOOKBACK_MS = 8 * 24 * 60 * MINUTE_MS;
/** Startup picks up work a limit stopped within this long, as UsageLimitRecoveryWorker does. */
const UNMARKED_WORK_MS = 24 * 60 * MINUTE_MS;

const TAKEOVER_MESSAGE_ID = /^fork-bot-takeover:\d+:(.+)$/;
/** `attempt` counts takeovers of this run that a restart cancelled before they started. */
export const forkBotTakeoverMessageId = (runId: RunId, attempt: number) =>
  `fork-bot-takeover:${attempt}:${runId}`;
/** The limited run a takeover message continues. */
export function forkBotTakeoverSource(messageId: string): RunId | null {
  const match = TAKEOVER_MESSAGE_ID.exec(messageId);
  return match === null ? null : RunId.make(match[1]!);
}

const RETRY_MESSAGE_ID = /^fork-bot-retry:(.+):(\d+)$/;
export function forkBotRetrySource(
  messageId: string,
): { readonly originRunId: RunId; readonly attempt: number } | null {
  const match = RETRY_MESSAGE_ID.exec(messageId);
  if (!match) return null;
  const attempt = Number(match[2]);
  if (!Number.isSafeInteger(attempt) || attempt < 1) return null;
  return { originRunId: RunId.make(match[1]!), attempt };
}

const CRASH_RESUME_MESSAGE_ID = /^message:fork-crash-resume:\d+:(.+)$/;
export function forkCrashResumeOrigin(messageId: string): RunId | null {
  const match = CRASH_RESUME_MESSAGE_ID.exec(messageId);
  return match === null ? null : RunId.make(match[1]!);
}

/** The run whose message started this work, behind any retries, crash resumes, continuations, and takeovers of it. */
export function forkBotOriginRun(
  run: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run {
  let origin = run;
  for (const _ of runs) {
    const source =
      forkBotTakeoverSource(origin.userMessageId) ??
      forkBotRetrySource(origin.userMessageId)?.originRunId ??
      forkCrashResumeOrigin(origin.userMessageId) ??
      origin.restartContinuationOfRunId;
    const previous = runs.find((candidate) => candidate.id === source);
    if (previous === undefined) return origin;
    origin = previous;
  }
  return origin;
}

interface LimitFailure {
  readonly at: number;
  readonly resetAt: number | null;
  readonly model: string;
}

/** When a subscription takes bot runs: `blockedUntil` in the future refuses them all. */
interface SubscriptionGate {
  readonly blockedUntil: number | null;
  /** Bots that may start within a minute of each other; null for no cap. */
  readonly startsPerMinute: number | null;
  /** Set while the limit is only due another try; when it counts as over without one. */
  readonly unprovenUntil: number | null;
}

const OPEN: SubscriptionGate = { blockedUntil: null, startsPerMinute: null, unprovenUntil: null };

/** Reads a subscription's state from the runs it refused and the first one it took afterwards. */
function subscriptionGate(input: {
  readonly failures: ReadonlyArray<LimitFailure>;
  /** Start of the first run accepted after the latest failure. */
  readonly acceptedAt: number | null;
  /** Start of the latest run accepted before or at the latest failure. */
  readonly acceptedBeforeLatestAt?: number | null;
  readonly provider: ServerProvider | undefined;
  readonly model: string;
  readonly now: number;
}): SubscriptionGate {
  const { acceptedAt, acceptedBeforeLatestAt, provider, model, now } = input;
  // One model's own allowance leaves the subscription's other models usable.
  const matchingFailures = input.failures
    .filter(
      (failure) =>
        failure.model === model ||
        !exhaustedUsageWindow(provider, now, failure.model) ||
        exhaustedUsageWindow(provider, now, model) !== undefined,
    )
    .toSorted((left, right) => right.at - left.at);
  const latest = matchingFailures[0];
  if (latest === undefined) return OPEN;
  // Ignore historical failures from episodes that already healed before an intervening accepted run.
  const failures =
    acceptedBeforeLatestAt != null
      ? matchingFailures.filter((failure) => failure.at >= acceptedBeforeLatestAt)
      : matchingFailures;
  const returning = (since: number): SubscriptionGate =>
    now - since < RETURNING_FOR_MS ? { ...OPEN, startsPerMinute: RETURNING_BOTS } : OPEN;
  if (acceptedAt !== null) return returning(acceptedAt);

  const reset = Math.max(0, ...failures.map((failure) => failure.resetAt ?? 0));
  if (reset > latest.at) {
    // A reset credit or a raised plan refills the allowance before the reported time.
    const usage = provider?.usageLimits;
    const checkedAt = Date.parse(usage?.checkedAt ?? "");
    const planWindows =
      usage === undefined ? [] : forkPlanUsageWindows(provider?.driver, usage.windows);
    const hasClaudePlanWindows =
      provider?.driver === "claudeAgent" &&
      planWindows.some((window) => window.id === "five_hour" || window.id === "seven_day");
    const relevantWindows = planWindows.filter(
      (window) =>
        !(hasClaudePlanWindows && window.id === "monthly_spend") &&
        windowLimitsModel(window, model),
    );
    const refilled =
      usage !== undefined &&
      usage.unavailable === undefined &&
      checkedAt > latest.at &&
      relevantWindows.length > 0 &&
      relevantWindows.every((window) => (window.usedPercent ?? 100) < 90);
    if (refilled) return returning(checkedAt);
    return reset > now
      ? { blockedUntil: reset, startsPerMinute: 0, unprovenUntil: null }
      : returning(reset);
  }

  if (now - latest.at >= FORGET_UNDATED_MS) return OPEN;
  let firstAt = latest.at;
  for (const failure of failures) {
    if (firstAt - failure.at > SAME_LIMIT_GAP_MS) break;
    firstAt = failure.at;
  }
  const window = exhaustedUsageWindow(provider, now, model);
  const blockedUntil = Math.max(
    latest.at + Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, latest.at - firstAt)),
    Date.parse(window?.resetsAt ?? "") || 0,
  );
  return blockedUntil > now
    ? { blockedUntil, startsPerMinute: 0, unprovenUntil: null }
    : { blockedUntil: null, startsPerMinute: 1, unprovenUntil: latest.at + FORGET_UNDATED_MS };
}

/** Instances signed in to one account share its limits. */
function sharesSubscription(left: ServerProvider, right: ServerProvider): boolean {
  if (left.instanceId === right.instanceId) return true;
  const account = ({ auth }: ServerProvider) => auth.email ?? auth.profileId ?? auth.workspaceId;
  return (
    left.driver === right.driver &&
    left.auth.type !== "apiKey" &&
    right.auth.type !== "apiKey" &&
    account(left) !== undefined &&
    left.auth.email === right.auth.email &&
    left.auth.profileId === right.auth.profileId &&
    left.auth.workspaceId === right.auth.workspaceId &&
    left.auth.endpoint === right.auth.endpoint
  );
}

function instanceName(
  settings: ServerSettingsValue,
  provider: ServerProvider | undefined,
  instanceId: ProviderInstanceId,
): string {
  const config = settings.providerInstances[instanceId];
  const driver = config?.driver ?? provider?.driver;
  return (
    config?.displayName ||
    provider?.displayName ||
    (driver === undefined ? undefined : PROVIDER_DISPLAY_NAMES[driver]) ||
    instanceId
  );
}

const sameModel = (left: ModelSelection, right: ModelSelection) =>
  left.instanceId === right.instanceId && left.model === right.model;

type RoutedThread = Pick<
  OrchestrationV2AppThread,
  "botId" | "archivedAt" | "deletedAt" | "lineage"
>;

const isRoutedForkBot = (thread: RoutedThread): boolean =>
  thread.botId != null &&
  thread.archivedAt === null &&
  thread.deletedAt === null &&
  thread.lineage.relationshipToParent !== "subagent";

/** A borrowed subscription can refuse to open at all, such as when its sign-in lapsed. */
const neverStarted = (run: OrchestrationV2Run) => run.status === "failed" && run.startedAt === null;

/** The run whose work a limit stopped, or its cover never started, and nothing has continued yet. */
export function limitedForkBotRun(projection: {
  readonly thread: RoutedThread &
    Pick<OrchestrationV2AppThread, "settledOverride" | "botLimit" | "modelSelection">;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly messages?: ReadonlyArray<
    Pick<
      OrchestrationV2ConversationMessage,
      "id" | "role" | "idleCompaction" | "createdBy" | "creationSource" | "text"
    >
  >;
}): OrchestrationV2Run | null {
  if (!isRoutedForkBot(projection.thread) || projection.thread.settledOverride === "settled")
    return null;
  const run = latestExecutedRun(projection.runs);
  if (run !== null && projection.messages !== undefined) {
    const origin = forkBotOriginRun(run, projection.runs);
    const message = projection.messages.find((candidate) => candidate.id === origin.userMessageId);
    if (message !== undefined && idleCompactionOf(message) !== undefined) return null;
  }
  if (run !== null && neverStarted(run)) {
    const limit = activeForkBotLimit(projection.thread);
    const home = limit?.home ?? projection.thread.modelSelection;
    const borrowed = limit !== null || forkBotTakeoverSource(run.userMessageId) !== null;
    if (borrowed && run.providerInstanceId !== home.instanceId) return run;
  }
  return latestRootProviderFailure(run, projection.turnItems)?.class === "usage_limit" ? run : null;
}

/** Whether a takeover still continues the bot's latest work. Its marker may be gone by then. */
function forkBotTakeoverStands(
  projection: Parameters<typeof limitedForkBotRun>[0],
  source: RunId,
): boolean {
  const run = latestExecutedRun(projection.runs);
  if (run?.id !== source) return false;
  return (
    limitedForkBotRun(projection) !== null ||
    (neverStarted(run) &&
      isRoutedForkBot(projection.thread) &&
      projection.thread.settledOverride !== "settled")
  );
}

/** What a client sends back is the borrowed or own model, which is no new choice. */
function forkBotPick(
  thread: OrchestrationV2AppThread,
  selection: ModelSelection | undefined,
): ModelSelection | undefined {
  const limit = activeForkBotLimit(thread);
  if (selection === undefined || limit === null) return selection;
  return sameModel(selection, thread.modelSelection) || sameModel(selection, limit.home)
    ? undefined
    : selection;
}

type Message = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;

/** Where a bot's work goes, for the orchestrator. */
export const makeOrchestratorBotRouting = Effect.fnUntraced(function* <MappedErr>(
  projectionStore: Pick<ProjectionStoreV2Shape, "hasRunInterruptRequest">,
  mapDispatchError: (
    command: Message,
  ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, MappedErr, R>,
) {
  const forkBotLimits = Option.getOrUndefined(yield* Effect.serviceOption(ForkBotLimits));
  const placeForkBot = Effect.fnUntraced(function* (
    projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "turnItems" | "messages">,
    pick: ModelSelection | undefined,
    startsWork = true,
  ) {
    const limitedRun = limitedForkBotRun(projection);
    const owedRun =
      limitedRun === null ||
      (yield* projectionStore.hasRunInterruptRequest(projection.thread.id, limitedRun.id))
        ? null
        : limitedRun;
    const placed = yield* (
      forkBotLimits?.place(projection.thread, { pick, idle: !startsWork && owedRun === null }) ??
      Effect.succeed(null)
    );
    return placed === null
      ? null
      : { ...placed, owedRun, held: placed.waiting || owedRun !== null };
  });

  const routeBotTurn = Effect.fnUntraced(function* <EmitErr>(
    projection: OrchestrationV2ThreadProjection,
    command: Message,
    emit: (
      event: Omit<OrchestrationV2DomainEvent, "id">,
    ) => Effect.Effect<OrchestrationV2DomainEvent, EmitErr>,
  ) {
    let nextProjection = projection;
    let nextCommand = command;
    let held = false;
    const botTakeover = forkBotTakeoverSource(nextCommand.messageId);
    if (botTakeover !== null) {
      if (!forkBotTakeoverStands(nextProjection, botTakeover)) {
        yield* emit({
          type: "thread.metadata-updated",
          threadId: nextCommand.threadId,
          occurredAt: yield* DateTime.now,
          payload: nextProjection.thread,
        });
        return { aborted: true as const, projection: nextProjection, command: nextCommand, held };
      }
    } else if (nextProjection.runs.some(isActiveRun)) {
      const pick = forkBotPick(nextProjection.thread, nextCommand.modelSelection);
      if (pick !== nextCommand.modelSelection)
        nextCommand = { ...nextCommand, modelSelection: pick };
    } else if (
      nextCommand.idleCompaction === undefined &&
      nextCommand.manualContinuationOfRunId === undefined &&
      nextCommand.restartContinuationOfRunId === undefined &&
      nextCommand.usageLimitContinuationOfRunId === undefined &&
      nextCommand.steerFollowUpOfRunId === undefined
    ) {
      const bot = yield* mapDispatchError(nextCommand)(
        placeForkBot(nextProjection, nextCommand.modelSelection),
      );
      for (const placed of bot?.events ?? []) {
        nextProjection = applyToProjection(nextProjection, yield* emit(placed));
      }
      if (bot?.limited) nextCommand = { ...nextCommand, modelSelection: undefined };
      held = bot?.held === true;
    }
    return { aborted: false as const, projection: nextProjection, command: nextCommand, held };
  });

  return { placeForkBot, routeBotTurn };
});
type PlaceForkBot = Effect.Success<ReturnType<typeof makeOrchestratorBotRouting>>["placeForkBot"];

/** Outside a turn nothing else moves a waiting bot, so its reactor calls this. */
export const resumer = <E1, R1, E2, R2, E3, R3, Failure>(
  threads: Pick<ThreadCommandExecutor["Service"], "withLock">,
  tools: {
    readonly placeForkBot: PlaceForkBot;
    readonly readCommandProjection: (
      threadId: ThreadId,
      recent: { readonly omitOlderCompletedRuns: true; readonly keepRunIds: ReadonlyArray<RunId> },
    ) => Effect.Effect<OrchestrationV2ThreadProjection, E1, R1>;
    readonly writeSystemEvents: (events: ForkBotPlacement["events"]) => Effect.Effect<void, E2, R2>;
    readonly startNextQueuedRun: (threadId: ThreadId) => Effect.Effect<unknown, E3, R3>;
  },
  failure: (threadId: ThreadId, cause: unknown) => Failure,
) =>
  Effect.fn("Orchestrator.resumeForkBot")(
    function* (threadId: ThreadId) {
      const projection = yield* tools.readCommandProjection(threadId, {
        omitOlderCompletedRuns: true,
        keepRunIds: [],
      });
      const { handoff } = projection.thread;
      if (handoff !== undefined && handoff.state !== "failed") return null;
      if (projection.runs.some(isActiveRun)) return null;
      const queued = projection.runs.some(
        (run) => run.status === "queued" && run.queueHeld !== true,
      );
      const bot = yield* tools.placeForkBot(projection, undefined, queued);
      if (bot === null) return null;
      yield* tools.writeSystemEvents(bot.events);
      if (queued && !bot.held) yield* tools.startNextQueuedRun(threadId);
      return bot;
    },
    (effect, threadId) =>
      threads.withLock(threadId, effect).pipe(Effect.mapError((cause) => failure(threadId, cause))),
  );

export interface ForkBotPlacement {
  /** The thread as the next run needs it: its selection, and the marker that explains it. */
  readonly thread: OrchestrationV2AppThread;
  /** Records a changed `thread`; empty when nothing changed. */
  readonly events: ReadonlyArray<Omit<OrchestrationV2DomainEvent, "id">>;
  /** The bot is, or was until now, off its own model or waiting for it. */
  readonly limited: boolean;
  /** Nothing takes the work yet. */
  readonly waiting: boolean;
  /** When to look again, in epoch ms; null when nothing here changes with time. */
  readonly retryAt: number | null;
}

/**
 * Fork: decides where a bot's next run goes while subscriptions are limited. It keeps no state of
 * its own: limits are read from recorded runs, and each thread carries its own marker, so a restart
 * loses nothing and one bot's refusal informs every other.
 */
export class ForkBotLimits extends Context.Service<
  ForkBotLimits,
  {
    /** Null leaves the thread to T3's own rules. */
    readonly place: (
      thread: OrchestrationV2AppThread,
      options?: {
        readonly pick?: ModelSelection | undefined;
        /** Nothing is about to run: only a limit known to be over moves the bot home. */
        readonly idle?: boolean;
      },
    ) => Effect.Effect<ForkBotPlacement | null, SqlError.SqlError>;
    /** What people call these providers. */
    readonly names: (
      instanceIds: ReadonlyArray<ProviderInstanceId>,
    ) => Effect.Effect<ReadonlyArray<string>>;
    /** Bot threads that are marked, or whose work a limit stopped lately, longest waiting first. */
    readonly affectedThreads: Effect.Effect<ReadonlyArray<ThreadId>, SqlError.SqlError>;
    /** Bot runs that failed lately. Most have newer runs, so check before acting on one. */
    readonly recentFailures: Effect.Effect<
      ReadonlyArray<{ readonly threadId: ThreadId; readonly runId: RunId }>,
      SqlError.SqlError
    >;
  }
>()("t3/orchestration-v2/ForkBotLimits") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const registry = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry),
  );
  const serverConfig = Option.getOrUndefined(
    yield* Effect.serviceOption(ServerConfig.ServerConfig),
  );
  const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

  // Spelled as in 099_BackgroundRecoveryIndexes so its partial index serves these reads.
  const isLimitFailure = sql`item.type = 'error' AND item.status = 'failed'
    AND CASE WHEN json_valid(item.payload_json) THEN
      json_extract(item.payload_json, '$.failure.class') = 'usage_limit'
      ELSE 0 END`;

  const readGate = Effect.fn("ForkBotLimits.readGate")(function* (
    selection: ModelSelection,
    providers: ReadonlyArray<ServerProvider>,
    now: number,
  ) {
    const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId);
    const instances =
      provider === undefined
        ? [selection.instanceId]
        : providers
            .filter((other) => sharesSubscription(provider, other))
            .map(({ instanceId }) => instanceId);
    const lookbackAt = iso(now - LOOKBACK_MS);
    const rows = yield* sql<{
      readonly at: string;
      readonly resetAt: string | null;
      readonly model: string;
    }>`
      SELECT item.updated_at AS at,
        json_extract(item.payload_json, '$.failure.resetAt') AS "resetAt",
        json_extract(run.payload_json, '$.modelSelection.model') AS model
      FROM orchestration_v2_projection_turn_items item
      JOIN orchestration_v2_projection_runs run ON run.run_id = item.run_id
      WHERE ${isLimitFailure}
        AND item.updated_at > ${lookbackAt}
        AND run.status = 'failed'
        AND run.provider_instance_id IN ${sql.in(instances)}
    `.pipe(NodeSqliteClient.readOnly);
    if (rows.length === 0) return { gate: OPEN, provider, instances };
    const failures = rows
      .map((row) => ({
        at: Date.parse(row.at),
        resetAt: row.resetAt === null ? null : Date.parse(row.resetAt) || null,
        model: row.model,
      }))
      .filter(
        (failure) =>
          failure.model === selection.model ||
          !exhaustedUsageWindow(provider, now, failure.model) ||
          exhaustedUsageWindow(provider, now, selection.model) !== undefined,
      );
    if (failures.length === 0) return { gate: OPEN, provider, instances };
    const latestAt = iso(Math.max(...failures.map(({ at }) => at)));
    const acceptedCutoff = iso(now - ACCEPTED_AFTER_MS);
    const acceptedRows = yield* sql<{
      readonly model: string | null;
      readonly acceptedAfter: string | null;
      readonly acceptedBefore: string | null;
    }>`
      SELECT model,
        min(CASE WHEN started_at > ${latestAt} THEN started_at END) AS "acceptedAfter",
        max(CASE WHEN started_at <= ${latestAt} THEN started_at END) AS "acceptedBefore"
      FROM (
        SELECT json_extract(payload_json, '$.modelSelection.model') AS model,
          json_extract(payload_json, '$.startedAt') AS started_at
        FROM orchestration_v2_projection_runs
        WHERE provider_instance_id IN ${sql.in(instances)}
          AND status = 'completed'
          AND completed_at > ${lookbackAt}
          AND json_extract(payload_json, '$.startedAt') > ${lookbackAt}
        UNION ALL
        SELECT json_extract(payload_json, '$.modelSelection.model') AS model,
          json_extract(payload_json, '$.startedAt') AS started_at
        FROM orchestration_v2_projection_runs
        WHERE status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
          AND status IN ('running', 'waiting')
          AND provider_instance_id IN ${sql.in(instances)}
          AND json_extract(payload_json, '$.startedAt') > ${lookbackAt}
          AND json_extract(payload_json, '$.startedAt') <= ${acceptedCutoff}
      )
      GROUP BY model
    `.pipe(NodeSqliteClient.readOnly);
    const modelSpecificFailure = failures.some((failure) => failure.model === selection.model);
    const matchingRows = acceptedRows.filter((row) => {
      if (row.model === selection.model) return true;
      if (modelSpecificFailure) return false;
      return row.model !== null && exhaustedUsageWindow(provider, now, row.model) === undefined;
    });
    const matchingAfter = matchingRows
      .flatMap((row) => (row.acceptedAfter === null ? [] : [Date.parse(row.acceptedAfter)]))
      .filter(Number.isFinite);
    const matchingBefore = matchingRows
      .flatMap((row) => (row.acceptedBefore === null ? [] : [Date.parse(row.acceptedBefore)]))
      .filter(Number.isFinite);
    return {
      gate: subscriptionGate({
        failures,
        acceptedAt: matchingAfter.length === 0 ? null : Math.min(...matchingAfter),
        acceptedBeforeLatestAt: matchingBefore.length === 0 ? null : Math.max(...matchingBefore),
        provider,
        model: selection.model,
        now,
      }),
      provider,
      instances,
    };
  });

  /** When a borrowed subscription that could not start a bot's run is worth another try. */
  const refusedToStartUntil = Effect.fn("ForkBotLimits.refusedToStartUntil")(function* (
    instances: ReadonlyArray<ProviderInstanceId>,
    now: number,
  ) {
    const [row] = yield* sql<{ readonly at: string | null }>`
      SELECT max(run.completed_at) AS at
      FROM orchestration_v2_projection_threads thread
      CROSS JOIN orchestration_v2_projection_runs run
        ON run.thread_id = thread.thread_id AND run.provider_instance_id IN ${sql.in(instances)}
      WHERE thread.archived_at IS NULL
        AND thread.deleted_at IS NULL
        AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
        AND run.status = 'failed'
        AND run.completed_at > ${iso(now - MAX_COOLDOWN_MS)}
        AND json_extract(run.payload_json, '$.startedAt') IS NULL
    `.pipe(NodeSqliteClient.readOnly);
    return row?.at == null ? null : Date.parse(row.at) + MAX_COOLDOWN_MS;
  });

  /** Bots that started on these instances in the last minute, other than this one. */
  const recentStarts = Effect.fn("ForkBotLimits.recentStarts")(function* (
    threadId: ThreadId,
    instances: ReadonlyArray<ProviderInstanceId>,
    now: number,
  ) {
    const [row] = yield* sql<{ readonly starts: number }>`
      SELECT count(*) AS starts
      FROM orchestration_v2_projection_runs run
      JOIN orchestration_v2_projection_threads thread ON thread.thread_id = run.thread_id
      WHERE run.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
        AND run.status IN ('preparing', 'starting', 'running')
        AND run.provider_instance_id IN ${sql.in(instances)}
        AND run.thread_id <> ${threadId}
        AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
        AND coalesce(json_extract(run.payload_json, '$.startedAt') > ${iso(now - ACCEPTED_AFTER_MS)}, 1)
    `.pipe(NodeSqliteClient.readOnly);
    return row?.starts ?? 0;
  });

  const place: ForkBotLimits["Service"]["place"] = Effect.fn("ForkBotLimits.place")(
    function* (thread, options) {
      if (!isRoutedForkBot(thread) || isRestartContinuationDisabled(serverConfig)) return null;
      const settings = yield* serverSettings.getSettings.pipe(Effect.orDie);
      const providers = registry === undefined ? [] : yield* registry.getProviders;
      const at = yield* DateTime.now;
      const now = DateTime.toEpochMillis(at);
      const previous = activeForkBotLimit(thread);
      const home =
        forkBotPick(thread, options?.pick) ??
        (previous !== null && options?.pick && sameModel(options.pick, previous.home)
          ? options.pick
          : (previous?.home ?? thread.modelSelection));
      const enabled = (instanceId: ProviderInstanceId) =>
        resolveProjectProviderInstanceEnabled(settings, thread.projectId, instanceId);
      const snapshot = (instanceId: ProviderInstanceId) =>
        providers.find((provider) => provider.instanceId === instanceId);

      const result = (
        selection: ModelSelection,
        limit: Omit<ForkBotLimit, "since"> | null,
        retryAt: number | null,
      ): ForkBotPlacement => {
        const botLimit =
          limit === null ? null : { ...limit, since: previous?.since ?? DateTime.formatIso(at) };
        const markerChanged =
          (thread.botLimit ?? null) !== null || botLimit !== null
            ? thread.botLimit == null ||
              botLimit === null ||
              thread.botLimit.on?.instanceId !== botLimit.on?.instanceId ||
              !modelSelectionsEqual(thread.botLimit.home, botLimit.home)
            : false;
        const changed =
          markerChanged ||
          (botLimit !== null && !modelSelectionsEqual(thread.modelSelection, selection));
        const next = changed
          ? {
              ...thread,
              providerInstanceId: selection.instanceId,
              modelSelection: selection,
              botLimit,
            }
          : thread;
        return {
          thread: next,
          events: changed
            ? [
                {
                  type:
                    next.providerInstanceId === thread.providerInstanceId
                      ? "thread.bot-set"
                      : "thread.provider-switched",
                  threadId: thread.id,
                  providerInstanceId: next.providerInstanceId,
                  occurredAt: at,
                  payload: next,
                },
              ]
            : [],
          limited: previous !== null || botLimit !== null,
          waiting: botLimit !== null && botLimit.on === null,
          retryAt,
        };
      };

      // A provider switched off by hand is not a limit; T3 already holds its queue.
      if (!enabled(home.instanceId)) return result(home, null, null);

      const usable = (selection: ModelSelection) => {
        const provider = snapshot(selection.instanceId);
        if (selection.instanceId === home.instanceId || !enabled(selection.instanceId))
          return false;
        if (provider === undefined) return true;
        return (
          provider.installed &&
          provider.auth.status !== "unauthenticated" &&
          isProviderAvailable(provider) &&
          exhaustedUsageWindow(provider, now, selection.model) === undefined
        );
      };
      const fallbacks = settings.forkBotFallbacks.filter(usable);
      // Moving between two fallbacks costs a handoff, so a bot stays on the one it has.
      const staying = fallbacks.filter(
        (fallback) => fallback.instanceId === previous?.on?.instanceId,
      );

      let retryAt: number | null = null;
      const sooner = (time: number) => {
        retryAt = retryAt === null ? time : Math.min(retryAt, time);
      };
      const names = {
        home,
        homeName: instanceName(settings, snapshot(home.instanceId), home.instanceId),
      };
      for (const candidate of [
        home,
        ...staying,
        ...fallbacks.filter((fallback) => !staying.includes(fallback)),
      ]) {
        const { gate, instances } = yield* readGate(candidate, providers, now);
        if (gate.blockedUntil !== null) {
          sooner(gate.blockedUntil);
          continue;
        }
        const own = candidate === home;
        const refusedUntil = own ? null : yield* refusedToStartUntil(instances, now);
        if (refusedUntil !== null) {
          sooner(refusedUntil);
          continue;
        }
        const starts =
          gate.startsPerMinute === null ? 0 : yield* recentStarts(thread.id, instances, now);
        if (own && options?.idle === true && previous?.on != null && gate.unprovenUntil !== null) {
          // Another bot's try settles it within a minute.
          sooner(starts > 0 ? now + ACCEPTED_AFTER_MS : gate.unprovenUntil);
          continue;
        }
        if (
          gate.startsPerMinute !== null &&
          options?.idle !== true &&
          starts >= gate.startsPerMinute
        ) {
          sooner(now + ACCEPTED_AFTER_MS);
          continue;
        }
        return own
          ? result(home, null, null)
          : result(
              candidate,
              {
                ...names,
                on: {
                  instanceId: candidate.instanceId,
                  name: instanceName(
                    settings,
                    snapshot(candidate.instanceId),
                    candidate.instanceId,
                  ),
                },
              },
              retryAt,
            );
      }
      if (options?.idle === true) {
        return previous?.on != null
          ? result(thread.modelSelection, previous, retryAt ?? now + ACCEPTED_AFTER_MS)
          : result(home, null, null);
      }
      return result(home, { ...names, on: null }, retryAt ?? now + ACCEPTED_AFTER_MS);
    },
  );

  const affectedThreads = Effect.gen(function* () {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const rows = yield* sql<{ readonly threadId: string }>`
      SELECT thread.thread_id AS "threadId",
        coalesce(json_extract(thread.payload_json, '$.botLimit.since'), limited.at) AS since
      FROM orchestration_v2_projection_threads thread
      LEFT JOIN (
        SELECT item.thread_id, max(item.updated_at) AS at
        FROM orchestration_v2_projection_turn_items item
        WHERE ${isLimitFailure} AND item.updated_at > ${iso(now - UNMARKED_WORK_MS)}
        GROUP BY item.thread_id
      ) limited ON limited.thread_id = thread.thread_id
      WHERE thread.archived_at IS NULL AND thread.deleted_at IS NULL
        AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
        AND (json_extract(thread.payload_json, '$.botLimit.since') IS NOT NULL OR limited.at IS NOT NULL)
      ORDER BY since, thread.thread_id
    `.pipe(NodeSqliteClient.readOnly);
    return rows.map((row) => ThreadId.make(row.threadId));
  }).pipe(Effect.withSpan("ForkBotLimits.affectedThreads"));

  const recentFailures = Effect.gen(function* () {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const rows = yield* sql<{ readonly threadId: string; readonly runId: string }>`
      SELECT run.thread_id AS "threadId", run.run_id AS "runId"
      FROM orchestration_v2_projection_threads thread
      -- In this order, so the thread and status index finds each bot's failed runs.
      CROSS JOIN orchestration_v2_projection_runs run
        ON run.thread_id = thread.thread_id AND run.status = 'failed'
      WHERE thread.archived_at IS NULL AND thread.deleted_at IS NULL
        AND json_extract(thread.payload_json, '$.botId') IS NOT NULL
        AND run.completed_at > ${iso(now - UNMARKED_WORK_MS)}
      ORDER BY run.completed_at, run.run_id
    `.pipe(NodeSqliteClient.readOnly);
    return rows.map((row) => ({
      threadId: ThreadId.make(row.threadId),
      runId: RunId.make(row.runId),
    }));
  }).pipe(Effect.withSpan("ForkBotLimits.recentFailures"));

  const names: ForkBotLimits["Service"]["names"] = Effect.fn("ForkBotLimits.names")(
    function* (instanceIds) {
      const settings = yield* serverSettings.getSettings.pipe(Effect.orDie);
      const providers = registry === undefined ? [] : yield* registry.getProviders;
      return instanceIds.map((instanceId) =>
        instanceName(
          settings,
          providers.find((provider) => provider.instanceId === instanceId),
          instanceId,
        ),
      );
    },
  );

  return ForkBotLimits.of({ place, names, affectedThreads, recentFailures });
});

export const layer = Layer.effect(ForkBotLimits, make);
