// fork: live-turn-guard
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { forkRetryFinalRunWrite } from "./forkFinalizationRetry.ts";

describe("forkRetryFinalRunWrite (F3)", () => {
  it.effect(
    "returns without blocking caller and retries transient write failures in service scope until settled",
    () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const attempts = yield* Ref.make(0);
        const settled = yield* Deferred.make<void>();
        const write = Effect.gen(function* () {
          const n = yield* Ref.updateAndGet(attempts, (count) => count + 1);
          if (n < 3) return yield* Effect.fail("SQLITE_BUSY");
          yield* Deferred.succeed(settled, undefined);
        });

        yield* forkRetryFinalRunWrite(write, {
          scope,
          runId: "run:f3",
          attemptId: "attempt:f3",
        });

        // Returned immediately after the first failed attempt without blocking the caller.
        assert.equal(yield* Ref.get(attempts), 1);

        yield* TestClock.adjust(Duration.seconds(1));
        assert.equal(yield* Ref.get(attempts), 2);

        yield* TestClock.adjust(Duration.seconds(1));
        yield* Deferred.await(settled);
        assert.equal(yield* Ref.get(attempts), 3);

        yield* Scope.close(scope, { _tag: "Success", value: undefined } as never);
      }),
  );

  it.effect("stops retrying permanent errors and interrupts cleanly on scope close", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const permanentAttempts = yield* Ref.make(0);
      yield* forkRetryFinalRunWrite(
        Ref.update(permanentAttempts, (n) => n + 1).pipe(
          Effect.andThen(Effect.fail("UNIQUE_VIOLATION")),
        ),
        {
          scope,
          runId: "run:f3-perm",
          attemptId: "attempt:f3-perm",
          isPermanent: () => true,
        },
      );
      yield* TestClock.adjust(Duration.seconds(10));
      assert.equal(yield* Ref.get(permanentAttempts), 1);

      const closedAttempts = yield* Ref.make(0);
      yield* forkRetryFinalRunWrite(
        Ref.update(closedAttempts, (n) => n + 1).pipe(Effect.andThen(Effect.fail("SQLITE_BUSY"))),
        {
          scope,
          runId: "run:f3-close",
          attemptId: "attempt:f3-close",
        },
      );
      assert.equal(yield* Ref.get(closedAttempts), 1);
      yield* Scope.close(scope, { _tag: "Success", value: undefined } as never);
      yield* TestClock.adjust(Duration.seconds(10));
      assert.equal(yield* Ref.get(closedAttempts), 1);
    }),
  );
});
