// fork: inbox — keep PR summaries and detail fresh within STALE_DETAIL_WINDOW and publish runAction state changes.
import type { PullRequestSummary } from "@t3tools/contracts";
import type { ThreadPullRequestKey } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";

export interface ForkHeldSnapshot<A> {
  readonly at: number;
  readonly value: A;
}

const forkServeHeldWithinWindow = <A, E, R>(
  snapshot: ForkHeldSnapshot<A> | undefined,
  windowMs: number,
  freshRead: () => Effect.Effect<A, E, R>,
  revalidate: (effect: Effect.Effect<A, E, R>) => Effect.Effect<void>,
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) => {
    if (snapshot === undefined || now - snapshot.at > windowMs) return freshRead();
    return revalidate(freshRead()).pipe(Effect.as(snapshot.value));
  });

export const forkMakeServeHeld =
  <A, E, R>(
    held: ReadonlyMap<string, ForkHeldSnapshot<A>>,
    read: (key: string, effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
    revalidate: (effect: Effect.Effect<A, E, R>) => Effect.Effect<void>,
    windowMs = 600_000,
  ) =>
  (key: string, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    forkServeHeldWithinWindow(held.get(key), windowMs, () => read(key, effect), revalidate);

const SUMMARY_FRESH_TTL_MS = 60_000;

export const forkMakeSummaryReader =
  (
    isProviderError: (cause: unknown) => cause is { readonly reason: string },
    windowMs: number,
    shouldReplace: (key: string, value: PullRequestSummary) => boolean,
    record: (key: string, value: PullRequestSummary) => Effect.Effect<void>,
  ) =>
  <E extends { readonly _tag: string; readonly cause?: unknown }, R>(
    key: string,
    snapshot: ForkHeldSnapshot<PullRequestSummary> | undefined,
    options: {
      readonly bypassCache?: boolean | undefined;
      readonly allowStale?: boolean | undefined;
      readonly recoverTransientFailure?: boolean | undefined;
    },
    read: Effect.Effect<PullRequestSummary, E, R>,
  ): Effect.Effect<PullRequestSummary, E, R> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) => {
      if (
        options.bypassCache !== true &&
        options.allowStale !== false &&
        snapshot !== undefined &&
        (snapshot.value.state === "merged" ||
          (options.recoverTransientFailure !== false && now - snapshot.at < SUMMARY_FRESH_TTL_MS))
      ) {
        return Effect.succeed(snapshot.value);
      }
      const canRecover = (error: E) =>
        options.bypassCache !== true &&
        options.allowStale !== false &&
        options.recoverTransientFailure !== false &&
        snapshot !== undefined &&
        error._tag === "PullRequestOperationError" &&
        isProviderError(error.cause) &&
        (error.cause.reason === "failed" || error.cause.reason === "rate-limited");
      return read.pipe(
        Effect.tap((value) => (shouldReplace(key, value) ? record(key, value) : Effect.void)),
        Effect.catchIf(canRecover, (error) =>
          Effect.flatMap(Clock.currentTimeMillis, (failNow) =>
            snapshot === undefined || failNow - snapshot.at > windowMs
              ? Effect.fail(error)
              : Effect.logWarning("using recent pull request summary after a failed refresh", {
                  error,
                }).pipe(Effect.as(snapshot.value)),
          ),
        ),
      );
    });

export const forkPublishActionStateChange = (
  stateChanges: PubSub.PubSub<ThreadPullRequestKey>,
  ref: { readonly host?: string; readonly repository: string; readonly number: number },
): Effect.Effect<void> =>
  ref.host === undefined
    ? Effect.void
    : PubSub.publish(stateChanges, {
        host: ref.host,
        repository: ref.repository,
        number: ref.number,
      }).pipe(Effect.asVoid);
