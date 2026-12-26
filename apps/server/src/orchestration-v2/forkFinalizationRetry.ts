// fork: live-turn-guard
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";

export const forkRetryFinalRunWrite = <A, E, R>(
  write: Effect.Effect<A, E, R>,
  options: {
    readonly scope: Scope.Scope;
    readonly runId: string;
    readonly attemptId: string;
    readonly isPermanent?: (cause: Cause.Cause<E>) => boolean;
  },
): Effect.Effect<void, never, R> =>
  write.pipe(
    Effect.asVoid,
    Effect.catchCause((firstCause) => {
      if (Cause.hasInterruptsOnly(firstCause)) return Effect.interrupt;
      if (options.isPermanent?.(firstCause)) {
        return Effect.logError("orchestration V2 start failure finalization failed permanently", {
          runId: options.runId,
          attemptId: options.attemptId,
          cause: firstCause,
        });
      }
      return Effect.gen(function* () {
        let nextRetryWarningAt = yield* DateTime.now;
        yield* Effect.logWarning("orchestration V2 start failure finalization retry", {
          runId: options.runId,
          attemptId: options.attemptId,
          cause: firstCause,
        });
        nextRetryWarningAt = DateTime.add(nextRetryWarningAt, { minutes: 10 });
        const retryLoop = Effect.sleep(Duration.seconds(1)).pipe(
          Effect.andThen(
            write.pipe(
              Effect.asVoid,
              Effect.catchCause((writeCause) =>
                Effect.gen(function* () {
                  if (Cause.hasInterruptsOnly(writeCause)) {
                    return yield* Effect.interrupt;
                  }
                  const now = yield* DateTime.now;
                  if (DateTime.isGreaterThanOrEqualTo(now, nextRetryWarningAt)) {
                    yield* Effect.logWarning("orchestration V2 start failure finalization retry", {
                      runId: options.runId,
                      attemptId: options.attemptId,
                      cause: writeCause,
                    });
                    nextRetryWarningAt = DateTime.add(now, { minutes: 10 });
                  }
                  return yield* Effect.fail(writeCause);
                }),
              ),
              // oxlint-disable-next-line t3code/no-unbounded-retry -- a failed start must settle its running row; forked in the service scope without joining, so only shutdown or atomic settlement ends it
              Effect.retry({
                schedule: Schedule.exponential("1 second").pipe(
                  Schedule.modifyDelay(({ duration }) =>
                    Effect.succeed(Duration.min(duration, Duration.seconds(30))),
                  ),
                ),
                while: (failure) => !(Cause.isCause(failure) && options.isPermanent?.(failure)),
              }),
              Effect.ignoreCause,
            ),
          ),
        );
        yield* Effect.forkIn(retryLoop, options.scope);
      });
    }),
  );

export const withForkFinalRunRetry =
  <E>(options: {
    readonly scope: Scope.Scope;
    readonly runId: string;
    readonly attemptId: string;
    readonly isPermanent?: (cause: Cause.Cause<E>) => boolean;
  }) =>
  <A, R>(write: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> =>
    forkRetryFinalRunWrite(write, options);
