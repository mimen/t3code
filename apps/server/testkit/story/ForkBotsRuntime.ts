import { CALM_HOST_PRESSURE } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type * as SqlClient from "effect/sql/SqlClient";

import * as ForkBotLimits from "../../src/orchestration-v2/ForkBotLimits.ts";
import * as ForkBotRetryReactor from "../../src/orchestration-v2/ForkBotRetryReactor.ts";
import * as ForkCrashResumeReactor from "../../src/orchestration-v2/ForkCrashResumeReactor.ts";
import * as ForkInboxTalkReactor from "../../src/orchestration-v2/ForkInboxTalkReactor.ts";
import * as ForkOneShotSettleReactor from "../../src/orchestration-v2/ForkOneShotSettleReactor.ts";
import type * as Orchestrator from "../../src/orchestration-v2/Orchestrator.ts";
import type * as ProjectionStore from "../../src/orchestration-v2/ProjectionStore.ts";
import type * as ThreadManagementService from "../../src/orchestration-v2/ThreadManagementService.ts";
import * as HostResources from "../../src/resourceTelemetry/HostResources.ts";
import type * as ServerSettings from "../../src/serverSettings.ts";

type Services =
  | Orchestrator.OrchestratorV2
  | ProjectionStore.ProjectionStoreV2
  | ThreadManagementService.ThreadManagementService
  | ServerSettings.ServerSettingsService
  | SqlClient.SqlClient;

/** Runs the reactors that keep bots, their Inbox items, crashed runs and one-shot threads going, rebuilt from nothing when a story restarts the server. */
export const make = Effect.fn("Story.ForkBotsRuntime.make")(function* (
  runtime: Context.Context<Services>,
) {
  const storyScope = yield* Effect.scope;
  let current:
    | {
        readonly scope: Scope.Closeable;
        readonly drain: Effect.Effect<void>;
      }
    | undefined;
  const stop = Effect.suspend(() => {
    const running = current;
    current = undefined;
    return running === undefined ? Effect.void : Scope.close(running.scope, Exit.void);
  });
  const start = Effect.gen(function* () {
    const scope = yield* Scope.fork(storyScope);
    yield* Effect.gen(function* () {
      const reactor = yield* ForkBotRetryReactor.ForkBotRetryReactor;
      const talk = yield* ForkInboxTalkReactor.ForkInboxTalkReactor;
      const crashes = yield* ForkCrashResumeReactor.ForkCrashResumeReactor;
      yield* reactor.start();
      yield* talk.start();
      const oneShots = yield* ForkOneShotSettleReactor.ForkOneShotSettleReactor;
      yield* crashes.start();
      yield* oneShots.start();
      current = {
        scope,
        drain: Effect.all([reactor.drain, talk.drain, crashes.drain, oneShots.drain], {
          discard: true,
        }),
      };
    }).pipe(
      Effect.provide(
        yield* Layer.buildWithScope(
          Layer.mergeAll(
            ForkBotRetryReactor.makeLayer().pipe(Layer.provide(ForkBotLimits.layer)),
            ForkInboxTalkReactor.layer,
            ForkOneShotSettleReactor.layer,
            ForkCrashResumeReactor.layer.pipe(
              Layer.provide(
                // The machine running the stories must not decide how long one waits.
                Layer.succeed(
                  HostResources.HostResources,
                  HostResources.HostResources.of({
                    read: Effect.die("stories read no host resources"),
                    pressure: Stream.make(CALM_HOST_PRESSURE),
                    readPressure: Effect.succeed(CALM_HOST_PRESSURE),
                  }),
                ),
              ),
            ),
          ),
          scope,
        ).pipe(Effect.provide(runtime)),
      ),
      Scope.provide(scope),
    );
  });
  yield* start;
  return {
    stop,
    start,
    drain: Effect.suspend(() => current?.drain ?? Effect.void),
  };
});
