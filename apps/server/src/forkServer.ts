import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";

import * as CommaDrafts from "./forkCommaDrafts/CommaDrafts.ts";
import * as ForkWatchRevive from "./forkWatchRevive.ts";
import * as ForkThreadOwners from "./mcp/forkThreadOwners.ts";
import * as ForkUpdateRatings from "./mcp/forkUpdateRatings.ts";
import * as ForkBotHubReporter from "./orchestration-v2/ForkBotHubReporter.ts";
import * as ForkBotInboxReactor from "./orchestration-v2/ForkBotInboxReactor.ts";
import * as ForkBotLimits from "./orchestration-v2/ForkBotLimits.ts";
import * as ForkBotReplyReactor from "./orchestration-v2/ForkBotReplyReactor.ts";
import * as ForkBotRetryReactor from "./orchestration-v2/ForkBotRetryReactor.ts";
import * as ForkBots from "./orchestration-v2/ForkBots.ts";
import * as ForkCollabReactor from "./orchestration-v2/ForkCollabReactor.ts";
import * as ForkCrashResumeReactor from "./orchestration-v2/ForkCrashResumeReactor.ts";
import * as ForkInboxExpiryReactor from "./orchestration-v2/ForkInboxExpiryReactor.ts";
import * as ForkInboxPullRequestReactor from "./orchestration-v2/ForkInboxPullRequestReactor.ts";
import * as ForkInboxTalkReactor from "./orchestration-v2/ForkInboxTalkReactor.ts";
import * as ForkInboxWakeReactor from "./orchestration-v2/ForkInboxWakeReactor.ts";
import * as ForkNewThreadReactor from "./orchestration-v2/ForkNewThreadReactor.ts";
import * as ForkOneShotSettleReactor from "./orchestration-v2/ForkOneShotSettleReactor.ts";
import * as ForkStalePickerReactor from "./orchestration-v2/ForkStalePickerReactor.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as ProcessRunner from "./processRunner.ts";

// Before anything opens a watch.
ForkWatchRevive.trackWatches();

const running: Array<string> = [];
const runs = (job: string) => Effect.sync(() => void running.push(job));
const started = <I, S extends { readonly start: () => Effect.Effect<void, never, Scope.Scope> }>(
  service: Context.Key<I, S>,
) =>
  Layer.effectDiscard(
    Effect.flatMap(service, (reactor) => reactor.start()).pipe(
      Effect.andThen(runs(service.key.split("/").at(-1)!)),
    ),
  );

const jobs = Layer.mergeAll(
  started(ForkOneShotSettleReactor.ForkOneShotSettleReactor).pipe(
    Layer.provide(ForkOneShotSettleReactor.layer),
  ),
  started(ForkBotInboxReactor.ForkBotInboxReactor).pipe(Layer.provide(ForkBotInboxReactor.layer)),
  started(ForkBotReplyReactor.ForkBotReplyReactor).pipe(Layer.provide(ForkBotReplyReactor.layer)),
  started(ForkBotRetryReactor.ForkBotRetryReactor).pipe(
    Layer.provide(ForkBotRetryReactor.layer),
    Layer.provide(ForkBotLimits.layer),
  ),
  started(ForkBotHubReporter.ForkBotHubReporter).pipe(
    Layer.provide(ForkBotHubReporter.layer),
    Layer.provide(ProcessRunner.layer),
  ),
  started(ForkCollabReactor.ForkCollabReactor).pipe(Layer.provide(ForkCollabReactor.layer)),
  started(ForkCrashResumeReactor.ForkCrashResumeReactor).pipe(
    Layer.provide(ForkCrashResumeReactor.layer),
  ),
  started(ForkStalePickerReactor.ForkStalePickerReactor).pipe(
    Layer.provide(ForkStalePickerReactor.layer),
  ),
  started(ForkInboxWakeReactor.ForkInboxWakeReactor).pipe(
    Layer.provide(ForkInboxWakeReactor.layer),
  ),
  started(ForkInboxExpiryReactor.ForkInboxExpiryReactor).pipe(
    Layer.provide(ForkInboxExpiryReactor.layer),
  ),
  started(ForkInboxTalkReactor.ForkInboxTalkReactor).pipe(
    Layer.provide(ForkInboxTalkReactor.layer),
  ),
  started(ForkInboxPullRequestReactor.ForkInboxPullRequestReactor).pipe(
    Layer.provide(ForkInboxPullRequestReactor.layer),
  ),
  started(ForkNewThreadReactor.ForkNewThreadReactor).pipe(
    Layer.provide(ForkNewThreadReactor.layer),
  ),
  started(CommaDrafts.CommaDrafts),
  ForkWatchRevive.layer.pipe(Layer.tap(() => runs("ForkWatchRevive"))),
).pipe(Layer.provide(ProjectionStore.layer));

/** Everything the fork keeps running beside upstream's own reactors. */
export const reactors = Layer.effectDiscard(
  Effect.suspend(() => Effect.logInfo(`fork jobs running: ${running.join(" ")}`)),
).pipe(Layer.provide(jobs));

/** What the fork's tools and commands need wherever upstream's handlers run. */
export const services = Layer.mergeAll(
  ForkBots.layer,
  ForkThreadOwners.layer,
  ForkUpdateRatings.layer,
);
