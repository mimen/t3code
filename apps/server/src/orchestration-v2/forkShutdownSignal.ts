import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

export interface ShutdownSignal {
  readonly received: boolean;
}

/** Tracks SIGINT/SIGTERM within a scope so turn-start lanes stop claiming new runs immediately. */
export const watchShutdownSignal: Effect.Effect<ShutdownSignal, never, Scope.Scope> = Effect.gen(
  function* () {
    const signal = { received: false };
    const onSignal = () => {
      signal.received = true;
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        process.on("SIGINT", onSignal);
        process.on("SIGTERM", onSignal);
      }),
      () =>
        Effect.sync(() => {
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
        }),
    );
    return signal;
  },
);

/** Delivery receipts that must still reach subscribers after SIGINT/SIGTERM so recovery does not resend. */
export const isShutdownDeliveryReceipt = (event: {
  readonly type: string;
  readonly providerTurn?: { readonly status: string };
  readonly status?: string;
}): boolean =>
  (event.type === "provider_turn.updated" && event.providerTurn?.status === "running") ||
  (event.type === "steer.updated" && event.status === "completed");
