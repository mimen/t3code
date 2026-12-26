import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scheduler from "effect/Scheduler";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { forkRunSharedRefreshAll } from "./forkProviderRegistryRefresh.ts";
import * as ModelManifest from "./ModelManifest.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as ProviderInstanceRegistryMutator from "./ProviderInstanceRegistryMutator.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";

const layerMutator = Layer.effect(
  ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator,
  ProviderInstanceRegistry.makeProviderInstanceRegistry<never>({ drivers: [], configMap: {} }).pipe(
    Effect.map(({ mutator }) => mutator),
  ),
).pipe(Layer.provide(SecretResolver.layer({ drivers: [], secretProviders: Effect.succeed({}) })));

const layerRegistry = ProviderRegistry.layer.pipe(
  Layer.provide([layerMutator, ProviderInstanceRegistry.layerEmpty, ProviderLatestVersions.layer]),
  Layer.provide([
    ModelManifest.layerTest,
    ServerSettings.layerTest(),
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-fork-registry-refresh-" }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("This test uses no network.")),
    ),
    // A login shell that prints nothing, so no PATH comes from the developer's profile.
    Layer.succeed(HostProcess.Environment, { SHELL: "/usr/bin/true" }),
  ]),
  Layer.provide([NodeServices.layer, NodeCrypto.layer]),
);

it.live("a refresh cut off at any moment leaves the next one able to finish", () =>
  Effect.gen(function* () {
    const registry = yield* ProviderRegistry.ProviderRegistry;
    // The first one looks up the machine's PATH, which the next ones reuse.
    yield* registry.refresh();
    // Cut after one more step each time, up to a refresh that got to finish.
    let finished = false;
    // oxlint-disable-next-line t3code/no-polling-loop-in-tests -- Not a wait: each pass cuts the refresh at a different step.
    for (let steps = 0; !finished && steps < 1_000; steps += 1) {
      const refresh = yield* Effect.forkChild(
        registry.refresh().pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)),
      );
      for (let step = 0; step < steps; step += 1) yield* Effect.yieldNow;
      finished = refresh.pollUnsafe() !== undefined;
      yield* Fiber.interrupt(refresh);
    }
    const next = yield* registry.refresh().pipe(Effect.timeoutOption("5 seconds"));
    expect(Option.isSome(next)).toBe(true);
  }).pipe(Effect.provide(layerRegistry)),
);

it.effect(
  "cannot strand refreshAllInFlightRef when an owner fiber is interrupted during claim-and-fork",
  () =>
    Effect.gen(function* () {
      const cacheGenerationRef = yield* Ref.make(0);
      const refreshAllInFlightRef = yield* Ref.make<
        Option.Option<{
          readonly completion: Deferred.Deferred<ReadonlyArray<ServerProvider>>;
          readonly generation: number;
        }>
      >(Option.none());
      const probedManifestUpdatedAt = yield* Ref.make<string | undefined>(
        "2026-01-01T00:00:00.000Z",
      );
      const liveSubsRef = yield* Ref.make<ReadonlyMap<ProviderInstanceId, string>>(new Map());
      const providersRef = yield* Ref.make<ReadonlyArray<ServerProvider>>([]);

      let probes = 0;
      const runRefresh = () =>
        forkRunSharedRefreshAll(
          [Effect.void, Effect.void, () => Effect.void],
          [cacheGenerationRef, refreshAllInFlightRef, probedManifestUpdatedAt],
          [
            {
              current: Effect.sync(() => {
                probes += 1;
                return { updatedAt: `2026-01-01T00:00:0${probes}.000Z` };
              }),
            },
            liveSubsRef,
            providersRef,
          ],
        );

      // Force frequent scheduler yields while interrupting repeated refresh owners.
      for (let i = 0; i < 20; i += 1) {
        const fiber = yield* Effect.forkChild(
          runRefresh().pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)),
        );
        yield* Effect.yieldNow;
        yield* Fiber.interrupt(fiber);
      }

      // A subsequent refresh must complete cleanly instead of hanging on an unsettled Deferred.
      const providers = yield* runRefresh();
      expect(providers).toEqual([]);
      expect(Option.isNone(yield* Ref.get(refreshAllInFlightRef))).toBe(true);
    }),
);
