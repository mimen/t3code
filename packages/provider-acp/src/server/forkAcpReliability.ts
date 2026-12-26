// fork: live-turn-guard
import type { MessageId } from "@t3tools/contracts";
import type {
  OrchestrationV2ProviderFailure,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type * as EffectAcpSchema from "effect-acp/compat";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

export interface ForkAcpOutcomeFailure {
  readonly failure: OrchestrationV2ProviderFailure;
  readonly threadDisposition: "reusable" | "broken";
  readonly resumeWith?: string;
}

export type ForkAcpOutcomeCheck = (
  result: EffectAcpSchema.PromptResponse,
  options?: { readonly retired?: boolean },
) => Effect.Effect<ForkAcpOutcomeFailure | "completed" | undefined>;

/** Emits background_work.lost for idle threads whose pending background work dies with the process. */
export const emitLostWork = Effect.fnUntraced(function* <
  TTurn extends { readonly finalized: boolean },
>(
  flavor: { readonly backgroundTasksEndWithProcess?: boolean },
  quarantinedRef: Ref.Ref<boolean>,
  activeTurnRef: Ref.Ref<TTurn | null>,
  threadsRef: Ref.Ref<Map<string, OrchestrationV2ProviderThread>>,
  emit: (event: ProviderAdapter.ProviderAdapterEvent) => Effect.Effect<void>,
) {
  if (flavor.backgroundTasksEndWithProcess !== true || (yield* Ref.get(quarantinedRef))) return;
  const active = yield* Ref.get(activeTurnRef);
  if (active !== null && !active.finalized) return;
  for (const thread of (yield* Ref.get(threadsRef)).values()) {
    const tasks = thread.pendingBackgroundTasks;
    if (thread.appThreadId === null || tasks === undefined || tasks.length === 0) continue;
    yield* emit({
      type: "background_work.lost",
      driver: thread.driver,
      threadId: thread.appThreadId,
      providerThreadId: thread.id,
      tasks,
    });
  }
});

/** Completes dispatched non-deferred prompt steers once post-dispatch output arrives. */
export const forkCompleteImmediateSteers = Effect.fnUntraced(function* <
  TSteer extends {
    readonly messageId: MessageId;
    readonly attemptDispatched: Deferred.Deferred<void, never> | null;
    readonly deferred?: boolean;
    pendingEmitted: boolean;
    released: boolean;
  },
  TContext extends { readonly pendingPromptSteers: Array<TSteer> },
>(
  context: TContext,
  emitPending: (context: TContext, steer: TSteer) => Effect.Effect<void>,
  emitStatus: (
    context: TContext,
    messageId: MessageId,
    status: "pending" | "completed" | "cancelled",
    atPromptStart?: boolean,
  ) => Effect.Effect<void>,
) {
  if (!context.pendingPromptSteers.some((steer) => steer.deferred === false)) return;
  const ready: Array<TSteer> = [];
  const remaining: Array<TSteer> = [];
  for (const steer of context.pendingPromptSteers) {
    if (
      steer.deferred === false &&
      steer.attemptDispatched !== null &&
      (yield* Deferred.isDone(steer.attemptDispatched))
    ) {
      ready.push(steer);
    } else {
      remaining.push(steer);
    }
  }
  if (ready.length === 0) return;
  context.pendingPromptSteers.splice(0, context.pendingPromptSteers.length, ...remaining);
  for (const steer of ready) {
    yield* emitPending(context, steer);
    steer.released = true;
    yield* emitStatus(context, steer.messageId, "completed", false);
  }
});

/** Runs the prompt outcome check before deferred finalization so post-settle API errors fail the turn. */
const forkCheckDeferredOutcome = (
  check: ForkAcpOutcomeCheck | undefined,
  timeout: Duration.Input,
): Effect.Effect<ForkAcpOutcomeFailure | undefined> =>
  check === undefined
    ? Effect.undefined
    : check({ stopReason: "end_turn" }).pipe(
        Effect.timeout(timeout),
        Effect.orElseSucceed(() => undefined),
        Effect.map((outcome) =>
          outcome === undefined || outcome === "completed" ? undefined : outcome,
        ),
      );

/** Captures an idle outcome baseline before buffered wakes so post-settle continuations detect API errors. */
export const forkIdleOutcomeStore = () => {
  const bySession = new Map<string, ForkAcpOutcomeCheck>();
  return {
    capture: (
      sessionId: string,
      watch: ((sessionId: string) => Effect.Effect<ForkAcpOutcomeCheck>) | undefined,
    ): Effect.Effect<void> =>
      watch === undefined
        ? Effect.void
        : watch(sessionId).pipe(
            Effect.tap((check) => Effect.sync(() => bySession.set(sessionId, check))),
            Effect.asVoid,
          ),
    take: (
      sessionId: string,
      watch: ((sessionId: string) => Effect.Effect<ForkAcpOutcomeCheck>) | undefined,
    ): Effect.Effect<ForkAcpOutcomeCheck | undefined> => {
      const stored = bySession.get(sessionId);
      if (stored !== undefined) {
        bySession.delete(sessionId);
        return Effect.succeed(stored);
      }
      return watch === undefined ? Effect.undefined : watch(sessionId);
    },
  };
};

export const finishDeferredTurn = Effect.fnUntraced(function* <
  TContext extends { readonly turnOutcomeCheck?: ForkAcpOutcomeCheck | undefined },
>(
  context: TContext,
  status: "completed" | "interrupted" | "failed" | "cancelled",
  timeout: Duration.Input,
  finalize: (
    context: TContext,
    status: "completed" | "interrupted" | "failed" | "cancelled",
    failure?: OrchestrationV2ProviderFailure,
    options?: { readonly threadDisposition?: "reusable" | "broken" },
  ) => Effect.Effect<void>,
) {
  const outcome = yield* forkCheckDeferredOutcome(context.turnOutcomeCheck, timeout);
  if (outcome !== undefined) {
    yield* finalize(context, "failed", outcome.failure, {
      threadDisposition: outcome.threadDisposition,
    });
    return;
  }
  yield* finalize(context, status);
});

export const pushPromptSteer = <
  TSteer extends {
    readonly messageId: MessageId;
    readonly dispatched: Deferred.Deferred<void, never>;
    attemptDispatched: Deferred.Deferred<void, never> | null;
    pendingEmitted: boolean;
    released: boolean;
    readonly deferred?: boolean;
  },
>(
  list: Array<TSteer>,
  messageId: MessageId,
  dispatched: Deferred.Deferred<void, never>,
  deferred: boolean,
): TSteer => {
  const steer = {
    messageId,
    dispatched,
    attemptDispatched: null,
    pendingEmitted: false,
    released: false,
    deferred,
  } as TSteer;
  list.push(steer);
  return steer;
};
