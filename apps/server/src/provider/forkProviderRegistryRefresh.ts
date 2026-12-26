import type { ProviderInstanceId } from "@t3tools/contracts";
import type { ServerProvider } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

type RefreshAllCompletion = Deferred.Deferred<ReadonlyArray<ServerProvider>>;
type RefreshAllInFlight = Option.Option<{
  readonly completion: RefreshAllCompletion;
  readonly generation: number;
}>;

export function forkRunSharedRefreshAll<LiveInstance, R1, R2, R3, R4>(
  ops: readonly [
    refreshHostPath: Effect.Effect<void, never, R1>,
    syncLiveSourcesAndContinue: Effect.Effect<void, never, R2>,
    refreshOneSource: (instance: LiveInstance) => Effect.Effect<void, never, R3>,
  ],
  refs: readonly [
    cacheGenerationRef: Ref.Ref<number>,
    refreshAllInFlightRef: Ref.Ref<RefreshAllInFlight>,
    probedManifestUpdatedAt: Ref.Ref<string | undefined>,
  ],
  sources: readonly [
    manifestService: {
      readonly current: Effect.Effect<{ readonly updatedAt?: string | undefined }, never, R4>;
    },
    liveSubsRef: Ref.Ref<ReadonlyMap<ProviderInstanceId, LiveInstance>>,
    providersRef: Ref.Ref<ReadonlyArray<ServerProvider>>,
  ],
) {
  const [refreshHostPath, syncLiveSourcesAndContinue, refreshOneSource] = ops;
  const [cacheGenerationRef, refreshAllInFlightRef, probedManifestUpdatedAt] = refs;
  const [manifestService, liveSubsRef, providersRef] = sources;

  return Effect.gen(function* () {
    yield* refreshHostPath;
    const targetGeneration = yield* Ref.get(cacheGenerationRef);
    while (true) {
      // Claim and fork together: an interrupt between them would leave a completion nobody settles.
      const claimed = yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const currentGeneration = yield* Ref.get(cacheGenerationRef);
          const claim = yield* Ref.modify(
            refreshAllInFlightRef,
            (
              inFlight,
            ): readonly [
              {
                readonly kind: "owner" | "join" | "wait-stale";
                readonly completion: RefreshAllCompletion;
              },
              RefreshAllInFlight,
            ] => {
              if (Option.isSome(inFlight)) {
                return [
                  {
                    kind: inFlight.value.generation >= targetGeneration ? "join" : "wait-stale",
                    completion: inFlight.value.completion,
                  },
                  inFlight,
                ];
              }
              const completion = Deferred.makeUnsafe<ReadonlyArray<ServerProvider>>();
              return [
                { kind: "owner", completion },
                Option.some({ completion, generation: currentGeneration }),
              ];
            },
          );
          if (claim.kind === "owner") {
            yield* restore(
              manifestService.current.pipe(
                Effect.flatMap(({ updatedAt }) =>
                  syncLiveSourcesAndContinue.pipe(
                    Effect.andThen(Ref.get(liveSubsRef)),
                    Effect.flatMap((instances) =>
                      Effect.forEach(instances.values(), (instance) => refreshOneSource(instance), {
                        concurrency: "unbounded",
                        discard: true,
                      }),
                    ),
                    Effect.andThen(Ref.get(providersRef)),
                    Effect.tap(() => Ref.set(probedManifestUpdatedAt, updatedAt)),
                  ),
                ),
              ),
            ).pipe(
              Effect.onExit((exit) =>
                Ref.update(refreshAllInFlightRef, (current) =>
                  Option.isSome(current) && current.value.completion === claim.completion
                    ? Option.none()
                    : current,
                ).pipe(Effect.andThen(Deferred.done(claim.completion, exit))),
              ),
              Effect.forkDetach,
            );
          }
          return claim;
        }),
      );
      if (claimed.kind === "wait-stale") {
        yield* Deferred.await(claimed.completion).pipe(Effect.catchDefect(() => Effect.void));
        continue;
      }
      return yield* Deferred.await(claimed.completion);
    }
  });
}
